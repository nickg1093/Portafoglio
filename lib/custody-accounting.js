'use strict';
// 9.R.2c.1 — staged v3 accounting. No legacy consumer is enabled by this module.
const {createHash}=require('node:crypto');
const custody=require('./custody-ledger');
const {context:registerContext}=require('./custody-register');
const {validate}=require('./movement-register');
const {balances}=require('./liquidity');
const {date}=require('./market-store');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
const cmp=(a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no;
const ops=new Set(['Acquisto','Vendita','Rimborso','Cedola','Dividendo','Premio fedeltà','Altro provento','Commissione/Spesa','Imposta di bollo','Frazionamento']);
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function key(v,optional=false){if(v==null&&optional)return null;if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function str(v,name,max=500){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(name+' non valido.');return v.trim();}
function replay(c,entries=c.entries){
 try{return custody.replayCustody(c.instruments,entries,c);}
 catch(e){const codes={CUSTODY_PARTIAL_INSTRUMENT_MAPPING:'Associare l’intero storico dello strumento prima di registrare nuove operazioni.',CUSTODY_STALE_MAPPING:'Associazione storica da riconfermare.',CUSTODY_CASH_INTERMEDIARY_MISMATCH:'Conto e deposito appartengono a intermediari differenti.'};fail(codes[e.message]??(/Quantità superiore alla posizione/.test(e.message)?'Vendita oltre disponibilità del deposito.':'Replay contabile non coerente.'),409);}
}
function context(db){
 return registerContext(db);
}
function at(db,c,asOf){
 const entries=c.entries.filter(e=>e.movement.operation_date<=asOf),r=replay(c,entries);
 const all=entries.map(e=>e.movement),calc=r.calculations;
 // Never call the legacy v2 calculation path: use the per-movement v3 flows
 // in exact chronological order, once per original cash account.
 if(calc.length!==all.length||calc.some((a,j)=>a.movementId!==all[j].id))fail('Disallineamento dei flussi monetari.',409);
 const liquidity=balances(db,asOf,all,calc);
 // A missing account on a nonzero cash flow cannot be ignored even when
 // the archive contains only dated observations rather than opening balances.
 const unidentified=all.filter((m,j)=>m.account_id==null&&(calc[j].gross!=='0'||calc[j].net!==null&&calc[j].net!=='0')&&(m.settlement_date==null||m.settlement_date<=asOf));
 if(unidentified.length){liquidity.value=null;liquidity.status='missing';liquidity.unidentified=unidentified.map(m=>m.id);}
 const pending=all.filter(m=>m.settlement_date!=null&&m.settlement_date>asOf&&['Acquisto','Vendita','Rimborso','Rimborso parziale capitale','Frazionamento con liquidazione frazione','Concambio con conguaglio uscita','Esercizio azioni entrata','Vendita diritti'].includes(m.operation)).map(m=>m.id);
 const unknownSettlement=all.filter(m=>m.settlement_date==null&&['Acquisto','Vendita','Rimborso','Rimborso parziale capitale'].includes(m.operation)).map(m=>m.id);
 return {asOf,positions:r.positions,aggregate:r.aggregate,transit:r.transit,accountFlows:r.accountFlows,calculations:r.calculations,liquidity,pendingSettlement:pending,unknownSettlement,issues:r.issues,complete:r.complete,certified:false,productionReady:false};
}
function list(db,{now=new Date().toISOString(),asOf=today(now)}={}){
 try{date(asOf);}catch{fail('Data non valida.');}if(asOf>today(now))fail('Data futura non consentita.');
 db.exec('BEGIN');try{
 const c=context(db),{calculations,...r}=at(db,c,asOf);
 const items=c.entries.filter(e=>e.movement.operation_date<=asOf).map((e,j)=>({movement:e.movement,movementRevision:e.revision,mapping:e.mapping,calculation:calculations[j],corporateId:e.corporate?.legs[0].id??null,mergerId:e.merger?.legs[0].outId??null,spinoffId:e.spinoff?.legs[0].outId??null,capitalId:e.capital?.legs[0].id??null,rightsId:e.rights?.eventId??null,fractionId:e.fraction?.legs[0].id??null,bootId:e.boot?.legs[0].outId??null,transferId:e.transfer?.out.id??null})).reverse();
 db.exec('COMMIT');return {status:'staging',schema:3,revision:c.revision,...r,items};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
const equivalent=(a,b)=>{
 if(a==null||b==null)return a==null&&b==null;
 const norm=v=>String(v).replace(/^(-?)0+(?=\d)/,'$1').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
 return norm(a)===norm(b);
};
function plan(db,b,now=new Date().toISOString()){
 obj(b,['revision','id','movementRevision','depositId','fields','sequence','source','reason','actor','confirmDuplicate']);
 const c=context(db);if(b.revision!==c.revision)fail('Archivio cambiato: rigenerare anteprima.',409);
 const actor=str(b.actor,'Operatore',160),source=str(b.source,'Fonte documentale'),reason=str(b.reason,'Motivazione');
 const id=key(b.id,true),depositId=key(b.depositId);
 const old=id==null?null:db.prepare('SELECT * FROM movements WHERE id=?').get(id);
 const oldEntry=id==null?null:c.entries.find(e=>e.movement.id===id);
 if(id!=null&&(!old||!oldEntry))fail('Movimento non trovato.',404);
 if(old&&b.movementRevision!==oldEntry.revision)fail('Revisione del movimento non aggiornata.',409);
 if(!old&&b.movementRevision!=null)fail('Revisione non pertinente.');
 if(old?.import_batch_id!=null)fail('Storico Excel protetto: usare la procedura di riconciliazione documentata.',409);
 if(oldEntry?.boot)fail('Concambio con conguaglio protetto: riconciliazione congiunta obbligatoria.',409);
 if(oldEntry?.fraction)fail('Liquidazione frazioni protetta: riconciliazione congiunta obbligatoria.',409);
 if(oldEntry?.rights)fail('Diritti protetti: riconciliazione congiunta obbligatoria.',409);
 if(oldEntry?.capital)fail('Rimborso di capitale protetto: riconciliazione congiunta obbligatoria.',409);
 if(oldEntry?.spinoff)fail('Scissione protetta: riconciliazione congiunta obbligatoria.',409);
 if(oldEntry?.merger)fail('Concambio protetto: riconciliazione congiunta obbligatoria.',409);
 if(oldEntry?.corporate)fail('Evento societario protetto: riconciliazione congiunta obbligatoria.',409);
 if(oldEntry?.transfer)fail('Trasferimento titoli protetto: riconciliazione congiunta obbligatoria.',409);
 if(old&&(!ops.has(old.operation)||old.instrument_id==null))fail('Movimento di sola cassa: usare il registro dedicato.');
 if(!old&&c.entries.length>=2000)fail('Limite registro raggiunto.',409);
 if(b.confirmDuplicate!=null&&typeof b.confirmDuplicate!=='boolean')fail('Conferma duplicato non valida.');
 const v=validate(db,b.fields,now);
 if(v.operation==='Frazionamento'&&old?.operation!=='Frazionamento')fail('Usare il registro dedicato degli eventi societari.');
 if(v.instrument_id==null)fail('Strumento obbligatorio per il registro multi-deposito.');
 if(v.operation!=='Frazionamento'&&v.account_id==null)fail('Conto monetario documentato obbligatorio.');
 const d=c.deposits.find(x=>x.id===depositId);if(!d)fail('Deposito inesistente.');
 if(v.account_id!=null){
  const link=c.accountLinks.find(x=>x.account_id===v.account_id);
  if(!link)fail('Associare prima il conto monetario all’intermediario.',409);
  if(link.intermediary_id!==d.intermediary_id)fail('Conto e deposito appartengono a intermediari differenti.',409);
 }
 const max=db.prepare('SELECT max(sequence_no) n FROM movements WHERE operation_date=?').get(v.operation_date).n;
 const sequence=b.sequence??(old?.operation_date===v.operation_date?old.sequence_no:(max??0)+1);
 if(!Number.isSafeInteger(sequence)||sequence<0)fail('Sequenza non valida.');
 if(c.entries.some(e=>e.movement.id!==id&&e.movement.operation_date===v.operation_date&&e.movement.sequence_no===sequence))fail('Sequenza giornaliera già utilizzata.',409);
 const duplicateKeys=['operation_date','operation','instrument_id','account_id','quantity','price','amount_eur'];
 if(c.entries.some(e=>e.movement.id!==id&&e.mapping?.deposit_id===depositId&&duplicateKeys.every(k=>equivalent(e.movement[k],v[k])))&&b.confirmDuplicate!==true)fail('Possibile duplicato nel deposito: confermare con motivazione.',409);
 const newId=id??(db.prepare('SELECT max(id) n FROM movements').get().n??0)+1;key(newId);
 // Use SQLite column order for the same revision as SELECT * after writing.
 const values={...v,id:newId,sequence_no:sequence,import_batch_id:null,source_row:null};
 const raw=Object.fromEntries(db.prepare('PRAGMA table_info(movements)').all().map(x=>[x.name,values[x.name]??null]));
 const revision=custody.revision(raw),mapping={movement_id:newId,deposit_id:depositId,movement_revision:revision,source,recorded_at:new Date(now).toISOString()};
 const entries=[...c.entries.filter(e=>e.movement.id!==id),{movement:raw,revision,mapping}].sort(cmp);
 const result=replay(c,entries);
 const approval=hash([c.revision,raw,depositId,source,actor,reason,b.confirmDuplicate===true]);
 return {status:'ready',approval,revision:c.revision,id:newId,before:old,beforeMapping:oldEntry?.mapping??null,after:raw,mapping,actor,reason,duplicateConfirmed:b.confirmDuplicate===true,calculation:result.calculations.find(x=>x.movementId===newId),positions:result.positions,aggregate:result.aggregate,accountFlows:result.accountFlows,issues:result.issues,certified:false,productionReady:false};
}
function preview(db,b,now){db.exec('BEGIN');try{const p=plan(db,b,now);db.exec('COMMIT');return p;}catch(e){db.exec('ROLLBACK');throw e;}}
function commit(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.',409);
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,b,now);if(typeof approval!=='string'||approval!==p.approval)fail('Conferma non corrispondente all’anteprima.',409);
  const fields=Object.keys(p.after).filter(k=>k!=='id');
  if(p.before)db.prepare('UPDATE movements SET '+fields.map(k=>k+'=?').join(',')+' WHERE id=?').run(...fields.map(k=>p.after[k]),p.id);
  else db.prepare('INSERT INTO movements(id,'+fields.join(',')+') VALUES('+Array(fields.length+1).fill('?').join(',')+')').run(p.id,...fields.map(k=>p.after[k]));
  const actual=db.prepare('SELECT * FROM movements WHERE id=?').get(p.id);
  if(custody.revision(actual)!==p.mapping.movement_revision)fail('Revisione dopo scrittura non coerente.',409);
  const m=p.mapping;
  db.prepare('INSERT INTO movement_custody(movement_id,deposit_id,movement_revision,source,recorded_at) VALUES(?,?,?,?,?) ON CONFLICT(movement_id) DO UPDATE SET deposit_id=excluded.deposit_id,movement_revision=excluded.movement_revision,source=excluded.source,recorded_at=excluded.recorded_at').run(m.movement_id,m.deposit_id,m.movement_revision,m.source,m.recorded_at);
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?,?)').run(now,p.actor,'custody_movement',String(p.id),p.before?'correct':'create',p.before?JSON.stringify({movement:p.before,mapping:p.beforeMapping}):null,JSON.stringify({movement:actual,mapping:m,reason:p.reason,approval,duplicateConfirmed:p.duplicateConfirmed}));
  if(db.prepare('PRAGMA foreign_key_check').get())fail('Relazioni SQLite incoerenti.',409);
  const r=custody.inspect(db);
  if(hash([r.positions,r.aggregate,r.accountFlows,r.issues])!==hash([p.positions,p.aggregate,p.accountFlows,p.issues]))fail('Replay dopo scrittura non coerente.',409);
  db.exec('COMMIT');return {ok:true,status:'staged',id:p.id,movementRevision:m.movement_revision,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={list,preview,commit,context,at};
