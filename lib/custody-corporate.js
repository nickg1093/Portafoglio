'use strict';
// A documented split/reverse split with no fractional cash settlement.
// All open deposits of the same unit-quoted instrument are affected atomically.
const {createHash}=require('node:crypto'),{date}=require('./market-store');
const custody=require('./custody-ledger'),{context}=require('./custody-accounting');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const S=10n**18n,today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function fail(s,status=400){const e=Error(s);e.status=status;throw e;}
function id(v,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(v)||v<1||v>max)fail('Identificativo o rapporto non valido.');return v;}
function text(v,k,max=500){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(k+' non valido.');return v.trim();}
function dec(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Quantità non valida.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){const a=v<0n?-v:v,f=(a%S).toString().padStart(18,'0').replace(/0+$/,'');return (v<0n?'-':'')+(a/S).toString()+(f?'.'+f:'');}
const sort=(a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no;
function read(db){
 const c=context(db),r=custody.replayCustody(c.instruments,c.entries,c);
 return {status:'staging',schema:3,revision:c.revision,events:c.entries.filter(e=>e.corporate?.legs[0].id===e.movement.id).map(e=>e.corporate),instruments:c.instruments.filter(i=>i.quotation==='Unità').map(i=>({id:i.id,ticker:i.ticker,name:i.name})),positions:r.positions,certified:false,productionReady:false};
}
function list(db){db.exec('BEGIN');try{const r=read(db);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
function plan(db,b,now){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['revision','instrumentId','date','numerator','denominator','source','reference','reason','actor','confirmNoCash','confirmSameIdentity'].includes(k)))fail('Richiesta non valida.');
 const c=context(db);if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.',409);
 if(b.confirmNoCash!==true||b.confirmSameIdentity!==true)fail('Confermare identità, assenza di conguaglio monetario e neutralità documentata.');
 const instrumentId=id(b.instrumentId),numerator=id(b.numerator,1000000000),denominator=id(b.denominator,1000000000);
 if(numerator===denominator)fail('Rapporto unitario non valido.');
 const source=text(b.source,'Fonte documentale'),reference=text(b.reference,'Riferimento evento'),reason=text(b.reason,'Motivazione'),actor=text(b.actor,'Operatore',160);
 let day;try{day=date(b.date);}catch{fail('Data non valida.');}if(day>today(now))fail('Evento futuro non registrabile.');
 const i=c.instruments.find(i=>i.id===instrumentId);if(!i||i.quotation!=='Unità')fail('Solo strumenti quotati per unità.',409);
 if(c.entries.some(e=>e.movement.instrument_id===instrumentId&&(e.corporate?.reference===reference||e.movement.operation_date===day&&e.movement.operation==='Frazionamento')))fail('Evento o frazionamento già registrato per lo strumento.',409);
 if(c.entries.some(e=>e.movement.instrument_id===instrumentId&&!e.mapping))fail('Associare l’intero storico del titolo.',409);
 const prefix=c.entries.filter(e=>e.movement.operation_date<=day);
 if(prefix.some(e=>e.movement.instrument_id===instrumentId&&['Acquisto','Vendita','Rimborso'].includes(e.movement.operation)&&(!e.movement.settlement_date||e.movement.settlement_date>day)))fail('Regolamenti pendenti o ignoti alla data dell’evento.',409);
 const before=custody.replayCustody(c.instruments,prefix,c);
 if(before.transit.some(t=>t.instrumentId===instrumentId))fail('Titoli in transito: evento non attribuibile.',409);
 const positions=before.positions.filter(p=>p.instrumentId===instrumentId&&dec(p.qty)>0n).sort((a,b)=>a.depositId-b.depositId);
 if(!positions.length)fail('Nessuna posizione aperta alla data.',409);
 if(c.entries.length+positions.length>2000)fail('Limite registro raggiunto.',409);
 const last=db.prepare('SELECT coalesce(max(id),0) n FROM movements').get().n,seq=db.prepare('SELECT coalesce(max(sequence_no),0) n FROM movements WHERE operation_date=?').get(day).n;
 id(last+positions.length);id(seq+positions.length);
 const fields=db.prepare('PRAGMA table_info(movements)').all().map(x=>x.name),legs=[],items=[];
 for(const [j,p] of positions.entries()){
  const d=c.deposits.find(x=>x.id===p.depositId),rel=c.relationships.find(x=>x.id===d?.fiscal_relationship_id);
  if(!d||!rel||rel.regime!=='amministrato')fail('Rapporto amministrato documentato obbligatorio per ogni deposito.',409);
  const old=dec(p.qty),scaled=old*BigInt(numerator);
  if(scaled%BigInt(denominator))fail('Conversione oltre 18 decimali: conguaglio o frazione non supportati.',409);
  const after=scaled/BigInt(denominator),delta=fmt(after-old);
  const raw={id:last+j+1,operation_date:day,sequence_no:seq+j+1,settlement_date:day,instrument_id:instrumentId,operation:'Frazionamento',quantity:delta,notes:custody.CORPORATE_MARKER};
  const movement=Object.fromEntries(fields.map(k=>[k,raw[k]??null])),revision=custody.revision(movement);
  legs.push({id:movement.id,depositId:d.id,revision,before:p.qty,after:fmt(after),delta,cost:p.cost});
  items.push({movement,revision,mapping:{movement_id:movement.id,deposit_id:d.id,movement_revision:revision,source,recorded_at:new Date(now).toISOString()}});
 }
 const payload={instrumentId,date:day,numerator,denominator,source,reference,reason,actor,confirmNoCash:true,confirmSameIdentity:true,legs};
 const entries=[...c.entries,...items.map(e=>({...e,corporate:payload}))].sort(sort);
 let after;try{after=custody.replayCustody(c.instruments,entries,c);}catch{fail('Evento incompatibile con lo storico successivo: riconciliazione obbligatoria.',409);}
 const old=custody.replayCustody(c.instruments,c.entries,c);
 // Preserve actual flows and realized economics; a historical split may change
 // a later sale's quantity basis, so those cases are not silently accepted.
 const normalized=r=>r.aggregate.map(({qty,...p})=>p);
 if(hash(normalized(old))!==hash(normalized(after))||hash(old.accountFlows)!==hash(after.accountFlows))fail('Evento retrodatato altera costi o realizzi successivi: riconciliazione obbligatoria.',409);
 return {status:'ready',approval:hash([c.revision,payload]),payload,items,after:after.positions,aggregate:after.aggregate,accountFlows:after.accountFlows,certified:false,productionReady:false};
}
function preview(db,b,now=new Date().toISOString()){db.exec('BEGIN');try{const r=plan(db,b,now);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
function commit(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.',409);
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,b,now);if(p.approval!==approval)fail('Conferma non corrispondente all’anteprima.',409);
  const fields=Object.keys(p.items[0].movement),insert=db.prepare('INSERT INTO movements('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')'),map=db.prepare('INSERT INTO movement_custody VALUES(?,?,?,?,?)');
  for(const e of p.items){
   insert.run(...fields.map(k=>e.movement[k]));if(custody.revision(db.prepare('SELECT * FROM movements WHERE id=?').get(e.movement.id))!==e.revision)fail('Revisione non coerente.',409);
   const m=e.mapping;map.run(m.movement_id,m.deposit_id,m.movement_revision,m.source,m.recorded_at);
  }
  const payload={...p.payload,recordedAt:new Date(now).toISOString()},digest=hash(payload);
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(payload.recordedAt,payload.actor,custody.CORPORATE_SPLIT,String(payload.legs[0].id),'create',JSON.stringify({payload,digest}));
  const r=custody.inspect(db);
  if(hash([r.positions,r.aggregate,r.accountFlows])!==hash([p.after,p.aggregate,p.accountFlows])||db.prepare('PRAGMA foreign_key_check').get())fail('Replay dopo scrittura non coerente.',409);
  db.exec('COMMIT');return {ok:true,status:'staged',id:payload.legs[0].id,event:payload,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={list,preview,commit};
