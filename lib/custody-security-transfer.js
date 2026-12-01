'use strict';
// Completed same-day, same-holder, same administered fiscal relationship only.
// Transfer two quantity/basis legs in one transaction, without cash or disposal.
const {createHash}=require('node:crypto'),{date}=require('./market-store');
const custody=require('./custody-ledger'),{context}=require('./custody-accounting');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const S=10n**18n,today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function fail(s,status=400){const e=Error(s);e.status=status;throw e;}
function id(v){if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function text(v,k,max=500){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(k+' non valido.');return v.trim();}
function dec(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Quantità o costo decimale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){const f=(v%S).toString().padStart(18,'0').replace(/0+$/,'');return (v/S).toString()+(f?'.'+f:'');}
const sort=(a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no;
function read(db){
 const c=context(db),r=custody.replayCustody(c.instruments,c.entries,c);
 return {status:'staging',schema:3,revision:c.revision,positions:r.positions,transfers:c.entries.filter(e=>e.transfer?.out.id===e.movement.id).map(e=>e.transfer),deposits:c.deposits,instruments:c.instruments.map(i=>({id:i.id,ticker:i.ticker,name:i.name})),certified:false,productionReady:false};
}
function list(db){db.exec('BEGIN');try{const r=read(db);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
function plan(db,b,now){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['revision','instrumentId','from','to','date','quantity','cost','sourceRef','receiptRef','source','reason','actor','sameHolders','confirmNoDisposal'].includes(k)))fail('Richiesta non valida.');
 const c=context(db);if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.',409);
 if(b.sameHolders!==true||b.confirmNoDisposal!==true)fail('Intestatari e continuità del costo devono essere confermati documentalmente.');
 const instrumentId=id(b.instrumentId),from=id(b.from),to=id(b.to),source=text(b.source,'Fonte documentale'),reason=text(b.reason,'Motivazione'),actor=text(b.actor,'Operatore',160),sourceRef=text(b.sourceRef,'Riferimento uscita'),receiptRef=text(b.receiptRef,'Riferimento ricezione');
 let day;try{day=date(b.date);}catch{fail('Data non valida.');}if(day>today(now))fail('Trasferimento non ancora completato.');
 const quantity=fmt(dec(b.quantity)),cost=fmt(dec(b.cost));if(quantity==='0')fail('Quantità positiva obbligatoria.');
 const a=c.deposits.find(x=>x.id===from),z=c.deposits.find(x=>x.id===to),rel=c.relationships.find(x=>x.id===a?.fiscal_relationship_id);
 if(!a||!z||from===to||!rel||rel.regime!=='amministrato'||z.fiscal_relationship_id!==rel.id||a.intermediary_id!==rel.intermediary_id||z.intermediary_id!==rel.intermediary_id)fail('Sono supportati solo depositi distinti dello stesso rapporto fiscale amministrato.',409);
 if(!c.instruments.some(i=>i.id===instrumentId))fail('Strumento non trovato.',404);
 if(c.entries.length>1998)fail('Limite registro raggiunto.',409);
 if(c.entries.some(e=>e.transfer?.instrumentId===instrumentId&&(e.transfer.sourceRef===sourceRef||e.transfer.receiptRef===receiptRef)))fail('Documento di trasferimento già utilizzato per lo strumento.',409);
 if(c.entries.some(e=>e.movement.instrument_id===instrumentId&&!e.mapping))fail('Associare l’intero storico del titolo.',409);
 const prefix=c.entries.filter(e=>e.movement.operation_date<=day);
 if(prefix.some(e=>e.movement.instrument_id===instrumentId&&['Acquisto','Vendita','Rimborso'].includes(e.movement.operation)&&(!e.movement.settlement_date||e.movement.settlement_date>day)))fail('Regolamenti titoli mancanti o pendenti alla data del trasferimento.',409);
 const before=custody.replayCustody(c.instruments,prefix,c),pos=before.positions.find(p=>p.instrumentId===instrumentId&&p.depositId===from);
 if(!pos||dec(quantity)>dec(pos.qty))fail('Quantità superiore alla posizione disponibile.',409);
 const q=dec(quantity),held=dec(pos.qty),basis=dec(pos.cost),carried=q===held?basis:(basis*q+held/2n)/held;
 if(dec(cost)!==carried)fail('Costo documentato non corrispondente al costo medio del registro: riconciliare prima.',409);
 const last=db.prepare('SELECT coalesce(max(id),0) n FROM movements').get().n,seq=db.prepare('SELECT coalesce(max(sequence_no),0) n FROM movements WHERE operation_date=?').get(day).n;
 id(last+2);id(seq+2);
 const fields=db.prepare('PRAGMA table_info(movements)').all().map(x=>x.name);
 const mk=(offset,operation,deposit)=>{
  const raw={id:last+offset,operation_date:day,sequence_no:seq+offset,settlement_date:day,instrument_id:instrumentId,operation,quantity};
  const movement=Object.fromEntries(fields.map(k=>[k,raw[k]??null])),revision=custody.revision(movement);
  return {movement,revision,mapping:{movement_id:movement.id,deposit_id:deposit,movement_revision:revision,source,recorded_at:new Date(now).toISOString()}};
 };
 const out=mk(1,'Trasferimento titoli uscita',from),incoming=mk(2,'Trasferimento titoli entrata',to);
 const payload={instrumentId,from,to,relationshipId:rel.id,date:day,quantity,cost,sourceRef,receiptRef,source,reason,actor,sameHolders:true,confirmNoDisposal:true,out:{id:out.movement.id,revision:out.revision},in:{id:incoming.movement.id,revision:incoming.revision}};
 const legs=[out,incoming].map(e=>({...e,transfer:payload})),entries=[...c.entries,...legs].sort(sort);
 let after;try{after=custody.replayCustody(c.instruments,entries,c);}catch(e){fail(e.message==='CUSTODY_TRANSFER_BASIS'?'Un trasferimento successivo richiede riconciliazione del costo.':'Trasferimento incompatibile con lo storico successivo.',409);}
 const old=custody.replayCustody(c.instruments,c.entries,c);
 // Aggregate totals must remain invariant unless a later sale changes its
 // deposit cost basis; require such cases to be reconciled separately.
 if(hash(old.aggregate)!==hash(after.aggregate)||hash(old.accountFlows)!==hash(after.accountFlows))fail('Operazioni successive modificano la parità contabile: riconciliazione obbligatoria.',409);
 return {status:'ready',approval:hash([c.revision,payload]),payload,legs,before:old.positions,after:after.positions,aggregate:after.aggregate,accountFlows:after.accountFlows,certified:false,productionReady:false};
}
function preview(db,b,now=new Date().toISOString()){db.exec('BEGIN');try{const p=plan(db,b,now);db.exec('COMMIT');return p;}catch(e){db.exec('ROLLBACK');throw e;}}
function commit(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.',409);
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,b,now);if(p.approval!==approval)fail('Conferma non corrispondente all’anteprima.',409);
  const fields=Object.keys(p.legs[0].movement),insert=db.prepare('INSERT INTO movements('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')'),map=db.prepare('INSERT INTO movement_custody VALUES(?,?,?,?,?)');
  for(const leg of p.legs){
   insert.run(...fields.map(k=>leg.movement[k]));if(custody.revision(db.prepare('SELECT * FROM movements WHERE id=?').get(leg.movement.id))!==leg.revision)fail('Revisione non coerente.',409);
   const m=leg.mapping;map.run(m.movement_id,m.deposit_id,m.movement_revision,m.source,m.recorded_at);
  }
  const payload={...p.payload,recordedAt:new Date(now).toISOString()},digest=hash(payload);
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(payload.recordedAt,payload.actor,custody.SECURITY_TRANSFER,String(payload.out.id),'create',JSON.stringify({payload,digest}));
  const r=custody.inspect(db);
  if(hash([r.positions,r.aggregate,r.accountFlows])!==hash([p.after,p.aggregate,p.accountFlows])||db.prepare('PRAGMA foreign_key_check').get())fail('Replay dopo scrittura non coerente.',409);
  db.exec('COMMIT');return {ok:true,status:'staged',id:payload.out.id,transfer:payload,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={list,preview,commit};
