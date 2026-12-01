'use strict';
// Staged v3 cash writes reuse the validated v2 event rules, but verify the v3
// replay and keep the original cash accounts distinct from custody positions.
const {createHash}=require('node:crypto');
const {context,at}=require('./custody-accounting');
const {stageWrite,stageEvents}=require('./liquidity');
const custody=require('./custody-ledger');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function fail(s,status=400){const e=Error(s);e.status=status;throw e;}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function str(v,k,max=500){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(k+' non valido.');return v.trim();}
function key(v){if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function fingerprint(db){
 const c=context(db),h=createHash('sha256');h.update(c.revision);
 // Observations and transfer audit affect cash reconstruction. Bind their
 // complete ordered content without materializing another large archive.
 for(const sql of ['SELECT * FROM account_balances ORDER BY id',"SELECT * FROM audit_log WHERE entity IN ('cash_event','account','custody_account') ORDER BY id"]){
  for(const r of db.prepare(sql).iterate()){h.update(JSON.stringify(r));h.update('\n');}
 }
 return h.digest('hex');
}
function list(db,{now=new Date().toISOString()}={}){
 db.exec('BEGIN');try{const c=context(db),r=at(db,c,today(now)),revision=fingerprint(db),events=stageEvents(db,today(now));db.exec('COMMIT');return {status:'staging',revision,liquidity:r.liquidity,events,certified:false,productionReady:false};}catch(e){db.exec('ROLLBACK');throw e;}
}
function run(db,b,approval,now,write){
 if(db.prepare('PRAGMA user_version').get().user_version!==3||db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Copia v3 con vincoli attivi richiesta.',409);
 obj(b,['revision','actor','source','reason','request','intermediaryId','fiscalRelationshipId']);
 const actor=str(b.actor,'Operatore',160),source=str(b.source,'Fonte documentale'),reason=str(b.reason,'Motivazione');
 db.exec('BEGIN IMMEDIATE');
 try{
  const revision=fingerprint(db);if(revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.',409);
  const c=context(db),v=b.request;
  if(!v||typeof v!=='object'||Array.isArray(v)||!['account','event'].includes(v.action))fail('Azione non valida.');
  if(v.action==='event'){
   if(b.intermediaryId!=null||b.fiscalRelationshipId!=null)fail('Relazione non pertinente.');
   const ids=[v.accountId,...(v.operation==='Trasferimento interno'?[v.destinationId]:[])];
   for(const id of ids){key(id);if(!c.accountLinks.some(a=>a.account_id===id))fail('Associare prima tutti i conti monetari.',409);}
  }else if(v.id!=null){
   if(b.intermediaryId!=null||b.fiscalRelationshipId!=null||Object.hasOwn(v,'intermediary'))fail('Non modificare la relazione storica del conto da questa funzione.');
   if(!c.accountLinks.some(a=>a.account_id===v.id))fail('Associare prima il conto monetario.',409);
  }else{
   key(b.intermediaryId);
   if(Object.hasOwn(v,'intermediary'))fail('Usare l’identificativo dell’intermediario.');
   if(!db.prepare('SELECT 1 FROM financial_intermediaries WHERE id=?').get(b.intermediaryId))fail('Intermediario inesistente.');
   if(b.fiscalRelationshipId!=null){key(b.fiscalRelationshipId);if(!c.relationships.some(r=>r.id===b.fiscalRelationshipId&&r.intermediary_id===b.intermediaryId))fail('Rapporto fiscale incoerente.');}
  }
  const input={...v,reason};
  if(v.action==='account')input.intermediary=v.id!=null?db.prepare('SELECT intermediary FROM accounts WHERE id=?').get(v.id)?.intermediary??null:db.prepare('SELECT name FROM financial_intermediaries WHERE id=?').get(b.intermediaryId).name;
  const before=at(db,c,today(now)),out=stageWrite(db,input,now,actor);
  if(v.action==='account'&&v.id==null){
   db.prepare('INSERT INTO cash_account_relationships(account_id,intermediary_id,fiscal_relationship_id,source) VALUES(?,?,?,?)').run(out.id,b.intermediaryId,b.fiscalRelationshipId??null,source);
  }
  const after=at(db,context(db),today(now));
  if(hash(before.positions)!==hash(after.positions)||hash(before.aggregate)!==hash(after.aggregate))fail('Una modifica monetaria non deve alterare le posizioni titoli.',409);
  if(db.prepare('PRAGMA foreign_key_check').get())fail('Relazioni SQLite incoerenti.',409);
  const digest=hash([revision,b,actor,source,reason,out,after.liquidity,after.accountFlows]);
  if(write&&approval!==digest)fail('Conferma non corrispondente all’anteprima.',409);
  if(write){
   db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(now,actor,'custody_cash',String(out.id),v.action,JSON.stringify({source,reason,approval:digest,request:input,accountLink:v.action==='account'?db.prepare('SELECT * FROM cash_account_relationships WHERE account_id=?').get(out.id):null}));
   db.exec('COMMIT');
  }else db.exec('ROLLBACK');
  return {status:write?'staged':'ready',ok:write,approval:digest,id:out.id,before:before.liquidity,after:after.liquidity,certified:false,productionReady:false};
 }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
}
// Preview intentionally executes in a rollback-only transaction on a writable
// staging copy. It is not a query_only connection and never commits.
function preview(db,b,now=new Date().toISOString()){return run(db,b,null,now,false);}
function commit(db,b,approval,now=new Date().toISOString()){if(typeof approval!=='string'||!/^[a-f0-9]{64}$/.test(approval))fail('Conferma obbligatoria.');return run(db,b,approval,now,true);}
module.exports={list,preview,commit};
