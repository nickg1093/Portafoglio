'use strict';
// 9.R.3d.3a: document-based spin-off allocation preflight, read-only.
const {context}=require('./custody-accounting');
const {replayCustody,revision,SPINOFF}=require('./custody-ledger');
const {date}=require('./market-store');
const fiscal=require('./custody-merger-fiscal'),performance=require('./merger-performance');
const S=10n**18n;
function fail(message){const e=Error(message);e.status=409;throw e;}
function amount(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Decimale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){const f=(v%S).toString().padStart(18,'0').replace(/0+$/,'');return (v/S).toString()+(f?'.'+f:'');}
function key(v,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(v)||v<1||v>max)fail('Identificativo o rapporto non valido.');return v;}
function text(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Evidenza documentale non valida.');return v.trim();}
function shape(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function plan(db,b,now){
 shape(b,['revision','fromInstrumentId','toInstrumentId','date','numerator','denominator','source','reference','confirmNoCash','confirmCostContinuity','confirmSourceQuantityUnchanged','deposits','fiscalEvidence','actor','reason']);
 const c=context(db);if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.');
 const from=key(b.fromInstrumentId),to=key(b.toInstrumentId),n=key(b.numerator,1000000000),d=key(b.denominator,1000000000);
 if(from===to)fail('Strumenti distinti obbligatori.');
 const source=text(b.source),reference=text(b.reference);
 if(b.confirmNoCash!==true||b.confirmCostContinuity!==true||b.confirmSourceQuantityUnchanged!==true)fail('Conferme documentali di assenza conguaglio e continuità del costo obbligatorie.');
 let day;try{day=date(b.date);}catch{fail('Data non valida.');}
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 if(day>today)fail('Evento futuro non supportato.');
 const a=c.instruments.find(i=>i.id===from),z=c.instruments.find(i=>i.id===to);
 if(!a||!z||a.quotation!=='Unità'||z.quotation!=='Unità'||!a.currency||a.currency!==z.currency||!a.isin_held||!z.isin_held||a.isin_held===z.isin_held)fail('Strumenti unitari con ISIN distinti e stessa valuta obbligatori.');
 if(c.entries.some(e=>e.spinoff?.fromInstrumentId===from&&e.spinoff.reference===reference))fail('Evento già registrato.');
 const involved=c.entries.filter(e=>[from,to].includes(e.movement.instrument_id));
 if(involved.some(e=>!e.mapping))fail('Storico di custodia incompleto.');
 // Date-only evidence cannot disambiguate intraday sequence or subsequent trades.
 if(involved.some(e=>e.movement.operation_date>=day))fail('Movimenti contestuali o successivi: riconciliazione separata obbligatoria.');
 if(involved.some(e=>['Acquisto','Vendita','Rimborso'].includes(e.movement.operation)&&(!e.movement.settlement_date||e.movement.settlement_date>day)))fail('Regolamenti pendenti o ignoti.');
 const r=replayCustody(c.instruments,c.entries,c);
 if(r.transit.some(t=>[from,to].includes(t.instrumentId)))fail('Titoli in transito.');
 const positions=r.positions.filter(p=>p.instrumentId===from&&amount(p.qty)>0n).sort((a,b)=>a.depositId-b.depositId);
 if(!positions.length)fail('Nessuna posizione aperta.');
 if(!Array.isArray(b.deposits)||b.deposits.length!==positions.length)fail('Documentare tutti i depositi aperti.');
 const evidence=new Map();
 for(const x of b.deposits){shape(x,['depositId','receivedQuantity','sourceCostAfter','allocatedCost','documentRef']);const id=key(x.depositId);if(evidence.has(id))fail('Deposito duplicato.');evidence.set(id,x);}
 const legs=positions.map(p=>{
  const dep=c.deposits.find(x=>x.id===p.depositId),rel=c.relationships.find(x=>x.id===dep?.fiscal_relationship_id);
  if(!dep||rel?.regime!=='amministrato')fail('Rapporto amministrato documentato obbligatorio.');
  const ev=evidence.get(dep.id);if(!ev)fail('Deposito senza evidenza.');
  const qty=amount(p.qty),cost=amount(p.cost),scaled=qty*BigInt(n);
  if(scaled%BigInt(d))fail('Rapporto non rappresentabile esattamente entro 18 decimali.');
  const received=scaled/BigInt(d);
  const retained=amount(ev.sourceCostAfter),allocated=amount(ev.allocatedCost);
  if(received<=0n||amount(ev.receivedQuantity)!==received)fail('Quantità ricevuta divergente.');
  if(retained+allocated!==cost)fail('Ripartizione del costo non quadrata.');
  const previous=r.positions.find(x=>x.instrumentId===to&&x.depositId===dep.id);
  return {depositId:dep.id,documentRef:text(ev.documentRef),sourceQuantity:fmt(qty),sourceCost:fmt(cost),sourceQuantityAfter:fmt(qty),sourceCostAfter:fmt(retained),receivedQuantity:fmt(received),allocatedCost:fmt(allocated),targetQuantityBefore:fmt(amount(previous?.qty??'0')),targetCostBefore:fmt(amount(previous?.cost??'0')),targetQuantityAfter:fmt(amount(previous?.qty??'0')+received),targetCostAfter:fmt(amount(previous?.cost??'0')+allocated)};
 });
 const total=legs.reduce((a,l)=>({before:a.before+amount(l.sourceCost)+amount(l.targetCostBefore),after:a.after+amount(l.sourceCostAfter)+amount(l.targetCostAfter),allocated:a.allocated+amount(l.allocatedCost)}),{before:0n,after:0n,allocated:0n});
 if(total.before!==total.after)fail('Costo complessivo incoerente.');
 if(c.entries.length+2*legs.length>2000)fail('Limite registro raggiunto.');
 const last=db.prepare('SELECT coalesce(max(id),0) n FROM movements').get().n,seq=db.prepare('SELECT coalesce(max(sequence_no),0) n FROM movements WHERE operation_date=?').get(day).n;
 key(last+legs.length*2);key(seq+legs.length*2);
 const event={fromInstrumentId:from,toInstrumentId:to,fromIsin:a.isin_held,toIsin:z.isin_held,currency:a.currency,historyDigest:revision(involved),date:day,numerator:n,denominator:d,source,reference,confirmNoCash:true,confirmCostContinuity:true,confirmSourceQuantityUnchanged:true,legs:legs.map((l,j)=>({...l,outId:last+2*j+1,inId:last+2*j+2}))};
 const fields=db.prepare('PRAGMA table_info(movements)').all().map(x=>x.name);
 const staged=event.legs.flatMap((leg,j)=>[true,false].map((out,k)=>{const raw={id:out?leg.outId:leg.inId,operation_date:day,sequence_no:seq+j*2+k+1,settlement_date:day,instrument_id:out?from:to,operation:out?'Scissione costo uscita':'Scissione titoli entrata',quantity:out?leg.sourceQuantity:leg.receivedQuantity};const movement=Object.fromEntries(fields.map(x=>[x,raw[x]??null])),rev=revision(movement);return {movement,revision:rev,mapping:{movement_id:movement.id,deposit_id:leg.depositId,movement_revision:rev,source},spinoff:event};}));
 const ordered=[...c.entries,...staged].sort((a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no);
 const after=replayCustody(c.instruments,ordered,{...c,allowSpinoffPreview:true});
 if(revision(r.accountFlows)!==revision(after.accountFlows)||r.unassigned!==after.unassigned||revision(r.issues)!==revision(after.issues)||r.aggregate.reduce((sum,p)=>sum+amount(p.cost),0n)!==after.aggregate.reduce((sum,p)=>sum+amount(p.cost),0n))fail('Replay patrimoniale incoerente.');
 for(const leg of legs){const a=after.positions.find(p=>p.instrumentId===from&&p.depositId===leg.depositId),z=after.positions.find(p=>p.instrumentId===to&&p.depositId===leg.depositId);if(a?.qty!==leg.sourceQuantityAfter||a?.cost!==leg.sourceCostAfter||z?.qty!==leg.targetQuantityAfter||z?.cost!==leg.targetCostAfter)fail('Replay del deposito incoerente.');}
 const tax=fiscal.review(event,c,b.fiscalEvidence,staged,after,{spinoff:true});
 const master=new Map(c.instruments.map(i=>[i.id,i]));
 const rows=staged.map(e=>{const m=e.movement,l=event.legs.find(x=>x.depositId===e.mapping.deposit_id);return {instrumentId:m.instrument_id,sourceDate:m.operation_date,sourceSequence:m.sequence_no,cashDate:m.settlement_date,cashDateConfirmed:true,operation:m.operation,gross:'0',netEffective:'0',merger:{pairId:l.outId,depositId:l.depositId,documented:tax.ready===true}};});
 const pr=performance.review(rows,master),performanceReview={status:tax.ready?'scope_reviewed':'not_determined',nonMonetary:true,marketValuationRequired:true,blockedScopes:[...pr.blocked].map(([scope,reason])=>({scope,reason})),internalLegs:pr.internal.size,depositScopes:tax.ready?legs.map(l=>({depositId:l.depositId,internal:true,positionReturns:'unavailable_without_market_value'})):[],certified:false};
 const payload=tax.ready&&b.actor&&b.reason?{...event,actor:text(b.actor),reason:text(b.reason),fiscalEvidence:tax.rows,legs:event.legs.map(l=>({...l,outRevision:staged.find(e=>e.movement.id===l.outId).revision,inRevision:staged.find(e=>e.movement.id===l.inId).revision}))}:null;
 const approval=payload?revision([c.revision,payload]):null;
 const response={status:'preview_only',schema:3,approval,revision:c.revision,fromInstrumentId:from,toInstrumentId:to,date:day,numerator:n,denominator:d,source,reference,legs,historyDigest:revision(involved),costBefore:fmt(total.before),costAfter:fmt(total.after),costAllocated:fmt(total.allocated),expectedCashDelta:'0',taxStatus:tax.status,fiscal:tax,performanceStatus:performanceReview.status,performanceReview,replayVerified:true,positionsAfter:after.positions.filter(x=>[from,to].includes(x.instrumentId)),writeSupported:!!payload,certified:false,productionReady:false};
 return {response,payload,staged,after};
}
function preview(db,b,now=new Date().toISOString()){
 db.exec('BEGIN');try{const p=plan(db,b,now);db.exec('COMMIT');return p.response;}catch(e){db.exec('ROLLBACK');throw e;}
}
function commit(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,b,now);if(!p.payload||typeof approval!=='string'||approval!==p.response.approval)fail('Evidenza e conferma corrispondente all’anteprima obbligatorie.');
  const recordedAt=new Date(now).toISOString(),payload={...p.payload,recordedAt};
  const fields=Object.keys(p.staged[0].movement),insert=db.prepare('INSERT INTO movements('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')'),map=db.prepare('INSERT INTO movement_custody VALUES(?,?,?,?,?)');
  for(const e of p.staged){insert.run(...fields.map(k=>e.movement[k]));if(revision(db.prepare('SELECT * FROM movements WHERE id=?').get(e.movement.id))!==e.revision)fail('Revisione incoerente.');map.run(e.movement.id,e.mapping.deposit_id,e.revision,payload.source,recordedAt);}
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(recordedAt,payload.actor,SPINOFF,String(payload.legs[0].outId),'create',JSON.stringify({payload,digest:revision(payload)}));
  const c=context(db),after=replayCustody(c.instruments,c.entries,c);
  if(revision(after)!==revision(p.after)||db.prepare('PRAGMA foreign_key_check').get())fail('Replay dopo scrittura incoerente.');
  // Check downstream fiscal projection before acknowledging the transaction.
  const projected=require('./custody-fiscal').project(db,payload.date),ids=new Set(payload.legs.flatMap(l=>[l.outId,l.inId]));
  const rows=projected.rows.filter(x=>ids.has(x.movementId));
  if(rows.length!==ids.size||rows.some(x=>x.netEffective!=='0'||x.effective!=='0'||x.status==='pending'||x.status==='reconcile'))fail('Proiezione fiscale dopo scrittura incoerente.');
  db.exec('COMMIT');return {ok:true,status:'staged',id:payload.legs[0].outId,event:payload,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={preview,commit};

