'use strict';
// 9.R.3d.2a: read-only merger/exchange preflight. Never writes ledger or fiscal records.
const {context}=require('./custody-accounting');
const {replayCustody,revision}=require('./custody-ledger');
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
 shape(b,['revision','fromInstrumentId','toInstrumentId','date','numerator','denominator','source','reference','confirmNoCash','confirmCostContinuity','deposits','fiscalEvidence']);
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
 const event={fromInstrumentId:from,toInstrumentId:to,date:day,numerator:n,denominator:d,source,reference,confirmNoCash:true,confirmCostContinuity:true,legs:legs.map((l,j)=>({...l,outId:last+2*j+1,inId:last+2*j+2}))};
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
 return {status:'preview_only',schema:3,revision:c.revision,fromInstrumentId:from,toInstrumentId:to,date:day,numerator:n,denominator:d,source,reference,legs,expectedCashDelta:'0',replayVerified:true,positionsAfter:after.positions.filter(x=>[from,to].includes(x.instrumentId)),taxStatus:tax.status,fiscal:tax,performanceReview,writeSupported:false,certified:false,productionReady:false};
}
function preview(db,b,now=new Date().toISOString()){
 db.exec('BEGIN');try{const result=plan(db,b,now);db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={preview};
