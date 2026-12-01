'use strict';
// 9.R.3d.2a: read-only merger/exchange preflight. Never writes ledger or fiscal records.
const {context}=require('./custody-accounting');
const {replayCustody,revision,MERGER}=require('./custody-ledger');
const {date}=require('./market-store');
const fiscal=require('./custody-merger-fiscal');
const mergerPerformance=require('./merger-performance');
const S=10n**18n;
function fail(message){const e=Error(message);e.status=409;throw e;}
function amount(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Decimale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){const f=(v%S).toString().padStart(18,'0').replace(/0+$/,'');return (v/S).toString()+(f?'.'+f:'');}
function key(v,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(v)||v<1||v>max)fail('Identificativo o rapporto non valido.');return v;}
function text(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Evidenza documentale non valida.');return v.trim();}
function shape(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function plan(db,b,now){
 shape(b,['revision','fromInstrumentId','toInstrumentId','date','numerator','denominator','source','reference','confirmNoCash','confirmCostContinuity','deposits','fiscalEvidence','actor','reason','eventKind','identityDocument','confirmSameEconomicInstrument']);
 const identity=b.eventKind==='identity_successor';
 if(b.eventKind!=null&&!identity||!identity&&(b.identityDocument!=null||b.confirmSameEconomicInstrument!=null))fail('Tipo di evento non valido.');
 const c=context(db);if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.');
 const from=key(b.fromInstrumentId),to=key(b.toInstrumentId),n=key(b.numerator,1000000000),d=key(b.denominator,1000000000);
 if(from===to)fail('Strumenti distinti obbligatori.');
 const source=text(b.source),reference=text(b.reference);
 if(b.confirmNoCash!==true||b.confirmCostContinuity!==true)fail('Conferme documentali di assenza conguaglio e continuità del costo obbligatorie.');
 let day;try{day=date(b.date);}catch{fail('Data non valida.');}
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 if(day>today)fail('Evento futuro non supportato.');
 const a=c.instruments.find(i=>i.id===from),z=c.instruments.find(i=>i.id===to);
 if(!a||!z||a.quotation!=='Unità'||z.quotation!=='Unità'||!a.currency||a.currency!==z.currency||!a.isin_held||!z.isin_held||a.isin_held===z.isin_held)fail('Strumenti unitari con ISIN distinti e stessa valuta obbligatori.');
 if(identity){
  if(n!==1||d!==1||a.instrument_type!=='Azione'||z.instrument_type!=='Azione'||a.currency!=='EUR'||b.confirmSameEconomicInstrument!==true)fail('Successione ISIN 1:1 di azioni EUR e continuità economica documentata obbligatorie.');
  if(c.entries.some(e=>e.movement.instrument_id===to))fail('Anagrafica ricevente già utilizzata: riconciliazione separata obbligatoria.');
  if(db.prepare('SELECT 1 FROM calendar_events WHERE instrument_id IN (?,?) AND payment_date>=? LIMIT 1').get(from,to,day))fail('Eventi di calendario successivi da riconciliare separatamente.');
  if(db.prepare("SELECT 1 FROM audit_log WHERE entity='instrument_version_v1' AND entity_id IN (?,?) LIMIT 1").get(String(from),String(to)))fail('Condizioni contrattuali versionate da riconciliare separatamente.');
  text(b.identityDocument);
 }
 if(c.entries.some(e=>e.merger?.fromInstrumentId===from&&e.merger.reference===reference))fail('Evento già registrato.');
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
 for(const x of b.deposits){shape(x,['depositId','receivedQuantity','documentedCost','documentRef']);const id=key(x.depositId);if(evidence.has(id))fail('Deposito duplicato.');evidence.set(id,x);}
 const legs=positions.map(p=>{
  const dep=c.deposits.find(x=>x.id===p.depositId),rel=c.relationships.find(x=>x.id===dep?.fiscal_relationship_id);
  if(!dep||rel?.regime!=='amministrato')fail('Rapporto amministrato documentato obbligatorio.');
  const ev=evidence.get(dep.id);if(!ev)fail('Deposito senza evidenza.');
  const qty=amount(p.qty),cost=amount(p.cost),scaled=qty*BigInt(n);
  if(scaled%BigInt(d))fail('Rapporto non rappresentabile esattamente entro 18 decimali.');
  const received=scaled/BigInt(d);
  if(received<=0n||amount(ev.receivedQuantity)!==received||amount(ev.documentedCost)!==cost)fail('Quantità ricevuta o costo documentato divergente.');
  const previous=r.positions.find(x=>x.instrumentId===to&&x.depositId===dep.id);
  return {depositId:dep.id,documentRef:text(ev.documentRef),sourceQuantity:fmt(qty),sourceCost:fmt(cost),receivedQuantity:fmt(received),transferredCost:fmt(cost),targetQuantityBefore:fmt(amount(previous?.qty??'0')),targetCostBefore:fmt(amount(previous?.cost??'0')),targetQuantityAfter:fmt(amount(previous?.qty??'0')+received),targetCostAfter:fmt(amount(previous?.cost??'0')+cost)};
 });
 if(c.entries.length+legs.length*2>2000)fail('Limite registro raggiunto.');
 const last=db.prepare('SELECT coalesce(max(id),0) n FROM movements').get().n,seq=db.prepare('SELECT coalesce(max(sequence_no),0) n FROM movements WHERE operation_date=?').get(day).n;
 key(last+legs.length*2);key(seq+legs.length*2);
 const event={...(identity?{eventKind:'identity_successor',identityDocument:text(b.identityDocument),confirmSameEconomicInstrument:true}:{}),fromInstrumentId:from,toInstrumentId:to,fromIsin:a.isin_held,toIsin:z.isin_held,currency:a.currency,historyDigest:revision(involved),date:day,numerator:n,denominator:d,source,reference,confirmNoCash:true,confirmCostContinuity:true,legs:legs.map((l,j)=>({...l,outId:last+2*j+1,inId:last+2*j+2}))};
 const fields=db.prepare('PRAGMA table_info(movements)').all().map(x=>x.name);
 const staged=event.legs.flatMap((leg,j)=>[true,false].map((out,k)=>{
  const raw={id:out?leg.outId:leg.inId,operation_date:day,sequence_no:seq+j*2+k+1,settlement_date:day,instrument_id:out?from:to,operation:out?'Concambio titoli uscita':'Concambio titoli entrata',quantity:out?leg.sourceQuantity:leg.receivedQuantity};
  const movement=Object.fromEntries(fields.map(x=>[x,raw[x]??null])),rev=revision(movement);
  return {movement,revision:rev,mapping:{movement_id:movement.id,deposit_id:leg.depositId,movement_revision:rev,source},merger:event};
 }));
 const ordered=[...c.entries,...staged].sort((a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no);
 const after=replayCustody(c.instruments,ordered,{...c,allowMergerPreview:true});
 if(JSON.stringify(r.accountFlows)!==JSON.stringify(after.accountFlows)||r.unassigned!==after.unassigned||JSON.stringify(r.issues)!==JSON.stringify(after.issues))fail('Flussi o copertura incoerenti.');
 const totalCost=x=>x.aggregate.reduce((sum,p)=>sum+amount(p.cost),0n);
 if(totalCost(r)!==totalCost(after))fail('Costo complessivo incoerente.');
 for(const leg of legs){
  const origin=after.positions.find(x=>x.instrumentId===from&&x.depositId===leg.depositId),dest=after.positions.find(x=>x.instrumentId===to&&x.depositId===leg.depositId);
  if(origin?.qty!=='0'||origin?.cost!=='0'||dest?.qty!==leg.targetQuantityAfter||dest?.cost!==leg.targetCostAfter)fail('Replay per deposito incoerente.');
 }
 const tax=fiscal.review(event,c,b.fiscalEvidence,staged,after);
 const master=new Map(c.instruments.map(i=>[i.id,i]));
 const performanceRows=staged.map(e=>{const m=e.movement,l=event.legs.find(x=>x.depositId===e.mapping.deposit_id);return {instrumentId:m.instrument_id,sourceDate:m.operation_date,sourceSequence:m.sequence_no,cashDate:m.settlement_date,cashDateConfirmed:true,operation:m.operation,gross:'0',netEffective:'0',merger:{pairId:l.outId,depositId:l.depositId,documented:tax.ready===true}};});
 const performance=mergerPerformance.review(performanceRows,master);
 const performanceReview={status:tax.ready?'scope_reviewed':'not_determined',nonMonetary:true,marketValuationRequired:true,blockedScopes:[...performance.blocked].map(([scope,reason])=>({scope,reason})),internalLegs:performance.internal.size,depositScopes:tax.ready?legs.map(l=>({depositId:l.depositId,internal:true,positionReturns:'unavailable_without_market_value'})):[],certified:false};
 const payload=tax.ready&&b.actor&&b.reason?{...event,actor:text(b.actor),reason:text(b.reason),fiscalEvidence:tax.rows,legs:event.legs.map(l=>({...l,outRevision:staged.find(e=>e.movement.id===l.outId).revision,inRevision:staged.find(e=>e.movement.id===l.inId).revision}))}:null;
 const approval=payload?revision([c.revision,payload]):null;
 const response={status:'preview_only',schema:3,approval,revision:c.revision,...(identity?{eventKind:'identity_successor',identityDocument:event.identityDocument,retiredInstrumentId:from,successorInstrumentId:to}:{}),fromInstrumentId:from,toInstrumentId:to,date:day,numerator:n,denominator:d,source,reference,legs,expectedCashDelta:'0',replayVerified:true,positionsAfter:after.positions.filter(x=>[from,to].includes(x.instrumentId)),taxStatus:tax.status,fiscal:tax,performanceReview,writeSupported:!!payload,certified:false,productionReady:false};
 return {response,payload,staged,after};
}
function preview(db,b,now=new Date().toISOString()){
 db.exec('BEGIN');try{const result=plan(db,b,now);db.exec('COMMIT');return result.response;}catch(e){db.exec('ROLLBACK');throw e;}
}
function commit(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,b,now);if(!p.payload||typeof approval!=='string'||approval!==p.response.approval)fail('Evidenza e conferma corrispondente all’anteprima obbligatorie.');
  const recordedAt=new Date(now).toISOString(),payload={...p.payload,recordedAt};
  const fields=Object.keys(p.staged[0].movement),insert=db.prepare('INSERT INTO movements('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')'),map=db.prepare('INSERT INTO movement_custody VALUES(?,?,?,?,?)');
  for(const e of p.staged){insert.run(...fields.map(k=>e.movement[k]));if(revision(db.prepare('SELECT * FROM movements WHERE id=?').get(e.movement.id))!==e.revision)fail('Revisione incoerente.');map.run(e.movement.id,e.mapping.deposit_id,e.revision,payload.source,recordedAt);}
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(recordedAt,payload.actor,MERGER,String(payload.legs[0].outId),'create',JSON.stringify({payload,digest:revision(payload)}));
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
