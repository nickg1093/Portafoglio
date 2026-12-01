'use strict';
// Same-relationship securities transfers with actual, independently recorded
// departure and receipt. Divergent fiscal bases are reviewed, never booked.
const {createHash}=require('node:crypto'),{date}=require('./market-store'),custody=require('./custody-ledger'),{context}=require('./custody-accounting');
const S=10n**18n,hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
const sort=(a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no;
function fail(s){const e=Error(s);e.status=409;throw e;}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function key(v){if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function txt(v,max=500){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail('Evidenza documentale non valida.');return v.trim();}
function dec(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Importo decimale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){if(v<0n)return '-'+fmt(-v);const f=(v%S).toString().padStart(18,'0').replace(/0+$/,'');return v/S+(f?'.'+f:'');}
function civil(v,now){let d;try{d=date(v);}catch{fail('Data non valida.');}if(d>today(now))fail('Evento futuro non supportato.');return d;}
function mk(db,t,day,deposit,op,source,now){
 const id=key(db.prepare('SELECT coalesce(max(id),0)+1 n FROM movements').get().n),seq=key(db.prepare('SELECT coalesce(max(sequence_no),0)+1 n FROM movements WHERE operation_date=?').get(day).n);
 const raw={id,operation_date:day,sequence_no:seq,settlement_date:day,instrument_id:t.instrumentId,operation:op,quantity:t.quantity},movement=Object.fromEntries(db.prepare('PRAGMA table_info(movements)').all().map(x=>[x.name,raw[x.name]??null])),revision=hash(movement);
 return {movement,revision,mapping:{movement_id:id,deposit_id:deposit,movement_revision:revision,source,recorded_at:new Date(now).toISOString()}};
}
function prepare(db,b,now){
 const c=context(db);if(c.revision!==b?.revision)fail('Archivio cambiato: rigenerare anteprima.');
 if(c.entries.length>=2000)fail('Limite registro raggiunto.');
 const actor=txt(b.actor,160),source=txt(b.source),reason=txt(b.reason),day=civil(b.date,now),recordedAt=new Date(now).toISOString();
 const old=custody.replayCustody(c.instruments,c.entries,c);
 let payload,leg,entries,ids=new Set(c.knownTransferIds),action,existing=null;
 if(b.kind==='open'){
  obj(b,['revision','kind','instrumentId','from','to','date','quantity','cost','sourceRef','source','reason','actor','sameHolders','confirmNoDisposal']);
  if(b.sameHolders!==true||b.confirmNoDisposal!==true)fail('Intestatari e continuità documentati obbligatori.');
  const instrumentId=key(b.instrumentId),from=key(b.from),to=key(b.to),quantity=fmt(dec(b.quantity)),cost=fmt(dec(b.cost)),sourceRef=txt(b.sourceRef),a=c.deposits.find(x=>x.id===from),z=c.deposits.find(x=>x.id===to),rel=c.relationships.find(x=>x.id===a?.fiscal_relationship_id);
  if(!a||!z||from===to||!rel||rel.regime!=='amministrato'||z.fiscal_relationship_id!==rel.id||a.intermediary_id!==rel.intermediary_id||z.intermediary_id!==rel.intermediary_id)fail('Trasferimento in transito limitato a depositi distinti dello stesso rapporto amministrato.');
  if(!c.instruments.some(x=>x.id===instrumentId)||quantity==='0')fail('Strumento e quantità positiva obbligatori.');
  const involved=c.entries.filter(e=>e.movement.instrument_id===instrumentId);
  if(involved.some(e=>!e.mapping||e.movement.operation_date>day||e.transfer?.status==='pending'||e.transfer?.sourceRef===sourceRef))fail('Storico incompleto, successivo, documento duplicato o trasferimento già aperto.');
  if(involved.some(e=>['Acquisto','Vendita','Rimborso'].includes(e.movement.operation)&&(!e.movement.settlement_date||e.movement.settlement_date>day)))fail('Regolamenti titoli pendenti o ignoti.');
  const pos=old.positions.find(x=>x.instrumentId===instrumentId&&x.depositId===from),q=dec(quantity);
  if(!pos||q>dec(pos.qty))fail('Quantità superiore alla posizione disponibile.');
  const held=dec(pos.qty),basis=dec(pos.cost),carried=q===held?basis:(basis*q+held/2n)/held;
  if(dec(cost)!==carried)fail('Costo documentato divergente dal registro.');
  payload={lifecycle:1,status:'pending',instrumentId,from,to,relationshipId:rel.id,date:day,receivedOn:null,quantity,cost,sourceRef,receiptRef:null,source,reason,actor,sameHolders:true,confirmNoDisposal:true,out:null,in:null,recordedAt};
  leg=mk(db,payload,day,from,'Trasferimento titoli uscita',source,now);payload.out={id:leg.movement.id,revision:leg.revision};
  ids.add(leg.movement.id);entries=[...c.entries,{...leg,transfer:payload}];action='open';
 }else if(b.kind==='receive'){
  obj(b,['revision','kind','transferId','date','receiptRef','quantity','cost','source','reason','actor','confirmReceipt']);
  existing=c.entries.find(e=>e.transfer?.out.id===key(b.transferId)&&e.movement.id===b.transferId)?.transfer;
  if(existing?.lifecycle!==1||existing.status!=='pending'||day<=existing.date||recordedAt<existing.recordedAt||b.confirmReceipt!==true)fail('Uscita aperta e ricezione successiva documentata obbligatorie.');
  const receiptRef=txt(b.receiptRef);
  if(fmt(dec(b.quantity))!==existing.quantity||fmt(dec(b.cost))!==existing.cost)fail('Quantità o costo ricevuto divergente: riconciliazione separata obbligatoria.');
  if(c.entries.some(e=>e.transfer?.instrumentId===existing.instrumentId&&e.transfer.receiptRef===receiptRef))fail('Riferimento ricezione già utilizzato.');
  leg=mk(db,existing,day,existing.to,'Trasferimento titoli entrata',source,now);
  payload={...existing,status:'received',receivedOn:day,receiptRef,in:{id:leg.movement.id,revision:leg.revision},receiptSource:source,receiptReason:reason,receiptActor:actor,receiptRecordedAt:recordedAt,openingDigest:hash(existing)};
  entries=[...c.entries.map(e=>e.transfer?.out.id===existing.out.id?{...e,transfer:payload}:e),{...leg,transfer:payload}];action='receive';
 }else fail('Azione di trasferimento non valida.');
 entries.sort(sort);
 let after;try{after=custody.replayCustody(c.instruments,entries,{...c,knownTransferIds:ids});}catch{fail('Replay del trasferimento non coerente.');}
 if(hash(old.aggregate)!==hash(after.aggregate)||hash(old.accountFlows)!==hash(after.accountFlows)||old.unassigned!==after.unassigned||hash(old.issues)!==hash(after.issues))fail('Parità contabile o monetaria non confermata.');
 const expected=action==='open'?old.transit.length+1:old.transit.length-1,active=after.transit.find(x=>x.id===payload.out.id);
 if(after.transit.length!==expected||action==='open'&&(!active||active.qty!==payload.quantity||active.cost!==payload.cost)||action==='receive'&&active)fail('Stato del transito incoerente.');
 // Recording clock belongs to the commit. The approved data excludes it;
 // outgoing/incoming revisions and every other input remain bound.
 const stable={...payload,recordedAt:action==='open'?null:payload.recordedAt,...(action==='receive'?{receiptRecordedAt:null}:{})};
 return {status:'ready',approval:hash([c.revision,stable]),payload,leg,action,after:after.positions,aggregate:after.aggregate,accountFlows:after.accountFlows,transit:after.transit,certified:false,productionReady:false};
}
function preview(db,b,now=new Date().toISOString()){db.exec('BEGIN');try{const p=prepare(db,b,now);db.exec('COMMIT');return p;}catch(e){db.exec('ROLLBACK');throw e;}}
function commit(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=prepare(db,b,now);if(typeof approval!=='string'||approval!==p.approval)fail('Conferma non corrispondente all’anteprima.');
  const e=p.leg,fields=Object.keys(e.movement);db.prepare('INSERT INTO movements('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')').run(...fields.map(k=>e.movement[k]));
  if(hash(db.prepare('SELECT * FROM movements WHERE id=?').get(e.movement.id))!==e.revision)fail('Revisione non coerente.');
  const m=e.mapping,t=p.payload;db.prepare('INSERT INTO movement_custody VALUES(?,?,?,?,?)').run(m.movement_id,m.deposit_id,m.movement_revision,m.source,m.recorded_at);
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(p.action==='open'?t.recordedAt:t.receiptRecordedAt,b.actor.trim(),custody.SECURITY_TRANSFER,String(t.out.id),p.action,JSON.stringify({payload:t,digest:hash(t)}));
  const r=custody.inspect(db);if(hash([r.positions,r.aggregate,r.accountFlows,r.transit])!==hash([p.after,p.aggregate,p.accountFlows,p.transit])||db.prepare('PRAGMA foreign_key_check').get())fail('Replay dopo scrittura incoerente.');
  db.exec('COMMIT');return {ok:true,status:'staged',id:t.out.id,transfer:t,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
function reviewDivergence(db,b,now=new Date().toISOString()){
 obj(b,['revision','instrumentId','from','to','date','receivedOn','quantity','cost','sourceFiscalCost','receivedFiscalCost','sourceRef','receiptRef','sourceBasisRef','receivedBasisRef','source','reason','actor','sameHolders','confirmNoDisposal']);
 const sourceFiscal=dec(b.sourceFiscalCost),receivedFiscal=dec(b.receivedFiscalCost),economic=dec(b.cost);
 if(sourceFiscal===receivedFiscal&&receivedFiscal===economic)fail('Nessuna divergenza da esaminare.');
 const {sourceFiscalCost,receivedFiscalCost,sourceBasisRef,receivedBasisRef,...ordinary}=b;
 const docs={source:txt(sourceBasisRef),received:txt(receivedBasisRef)};
 // Hypothetical economic-only replay, not an attestation of fiscal continuity.
 // Do not return or retain the underlying ordinary transfer approval.
 const p=require('./custody-security-transfer').preview(db,{...ordinary,receivedCost:fmt(economic),fiscalBasisRef:'SIMULAZIONE ECONOMICA — NON ATTESTAZIONE FISCALE',confirmFiscalContinuity:true},now);
 if(!p.payload.destinationRelationshipId)fail('Revisione riservata a rapporti fiscali distinti.');
 return {status:'preview_only',revision:b.revision,replayVerified:true,writeSupported:false,approval:null,instrumentId:p.payload.instrumentId,from:p.payload.from,to:p.payload.to,date:p.payload.date,receivedOn:p.payload.receivedOn??p.payload.date,quantity:p.payload.quantity,economicCost:fmt(economic),sourceFiscalCost:fmt(sourceFiscal),receivedFiscalCost:fmt(receivedFiscal),fiscalDifference:fmt(receivedFiscal-sourceFiscal),differenceFromEconomic:fmt(receivedFiscal-economic),documents:docs,positionsAfter:p.after,accountFlows:p.accountFlows,taxStatus:'not_determined',blockers:['Base fiscale divergente: riconciliare titolarità, natura fiscale, costo residuo e imponibili successivi. Nessun salvataggio.'],certified:false,productionReady:false};
}
module.exports={preview,commit,reviewDivergence};
