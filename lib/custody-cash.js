'use strict';
// Staged v3 cash writes reuse the validated v2 event rules, but verify the v3
// replay and keep the original cash accounts distinct from custody positions.
const {createHash}=require('node:crypto');
const {context,at}=require('./custody-accounting');
const {stageWrite,stageEvents}=require('./liquidity');
const {date}=require('./market-store');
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
 for(const sql of ['SELECT * FROM account_balances ORDER BY id',"SELECT * FROM audit_log WHERE entity IN ('cash_event','account','custody_account','cash_batch_row') ORDER BY id"]){
  for(const r of db.prepare(sql).iterate()){h.update(JSON.stringify(r));h.update('\n');}
 }
 return h.digest('hex');
}
function list(db,{now=new Date().toISOString()}={}){
 db.exec('BEGIN');try{const c=context(db),r=at(db,c,today(now)),revision=fingerprint(db),events=stageEvents(db,today(now));db.exec('COMMIT');return {status:'staging',revision,liquidity:r.liquidity,events,certified:false,productionReady:false};}catch(e){db.exec('ROLLBACK');throw e;}
}
// A closing statement observation is not an opening balance or a cash flow.
function stageObservation(db,v,source,now){
 obj(v,['action','accountId','asOf','balance']);
 key(v.accountId);
 const account=db.prepare('SELECT * FROM accounts WHERE id=?').get(v.accountId);
 if(!account||account.currency!=='EUR')fail('Conto EUR non disponibile.',409);
 try{date(v.asOf);}catch{fail('Data saldo non valida.');}
 if(v.asOf>today(now))fail('Data futura non consentita.');
 if(typeof v.balance!=='string'||! /^-?\d{1,15}(?:\.\d{1,18})?$/.test(v.balance))fail('Saldo decimale non valido.');
 const balance=v.balance.replace(/^(-?)0+(?=\d)/,'$1').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'').replace(/^-0$/,'0');
 const previous=db.prepare('SELECT * FROM account_balances WHERE account_id=? AND as_of_date=? ORDER BY id DESC LIMIT 1').get(v.accountId,v.asOf)??null;
 if(previous&&previous.import_batch_id==null&&previous.balance===balance&&previous.source===source)fail('Osservazione già registrata.',409);
 const id=Number(db.prepare('INSERT INTO account_balances(account_id,as_of_date,balance,source) VALUES(?,?,?,?)').run(v.accountId,v.asOf,balance,source).lastInsertRowid);
 return {id,previous,observation:db.prepare('SELECT * FROM account_balances WHERE id=?').get(id)};
}
function run(db,b,approval,now,write){
 if(db.prepare('PRAGMA user_version').get().user_version!==3||db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Copia v3 con vincoli attivi richiesta.',409);
 obj(b,['revision','actor','source','reason','request','intermediaryId','fiscalRelationshipId']);
 const actor=str(b.actor,'Operatore',160),source=str(b.source,'Fonte documentale'),reason=str(b.reason,'Motivazione');
 db.exec('BEGIN IMMEDIATE');
 try{
  const revision=fingerprint(db);if(revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.',409);
  const c=context(db),v=b.request;
  if(!v||typeof v!=='object'||Array.isArray(v)||!['account','event','observation'].includes(v.action))fail('Azione non valida.');
  if(v.action==='observation'){
   if(b.intermediaryId!=null||b.fiscalRelationshipId!=null)fail('Relazione non pertinente.');
   key(v.accountId);if(!c.accountLinks.some(a=>a.account_id===v.accountId))fail('Associare prima il conto monetario.',409);
  }else if(v.action==='event'){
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
  const before=at(db,c,today(now)),out=v.action==='observation'?stageObservation(db,v,source,now):stageWrite(db,input,now,actor);
  if(v.action==='account'&&v.id==null){
   db.prepare('INSERT INTO cash_account_relationships(account_id,intermediary_id,fiscal_relationship_id,source) VALUES(?,?,?,?)').run(out.id,b.intermediaryId,b.fiscalRelationshipId??null,source);
  }
  const after=at(db,context(db),today(now));
  if(hash(before.positions)!==hash(after.positions)||hash(before.aggregate)!==hash(after.aggregate))fail('Una modifica monetaria non deve alterare le posizioni titoli.',409);
  if(db.prepare('PRAGMA foreign_key_check').get())fail('Relazioni SQLite incoerenti.',409);
  const digest=hash([revision,b,actor,source,reason,out,after.liquidity,after.accountFlows]);
  if(write&&approval!==digest)fail('Conferma non corrispondente all’anteprima.',409);
  if(write){
   db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(now,actor,'custody_cash',String(out.id),v.action,JSON.stringify({source,reason,approval:digest,request:input,...(v.action==='observation'?{observation:out.observation,previous:out.previous}:{}),accountLink:v.action==='account'?db.prepare('SELECT * FROM cash_account_relationships WHERE account_id=?').get(out.id):null}));
   db.exec('COMMIT');
  }else db.exec('ROLLBACK');
  return {status:write?'staged':'ready',ok:write,approval:digest,id:out.id,...(v.action==='observation'?{observation:out.observation,previousObservation:out.previous}:{}),before:before.liquidity,after:after.liquidity,certified:false,productionReady:false};
 }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
}
// Preview intentionally executes in a rollback-only transaction on a writable
// staging copy. It is not a query_only connection and never commits.
function preview(db,b,now=new Date().toISOString()){return run(db,b,null,now,false);}
function commit(db,b,approval,now=new Date().toISOString()){if(typeof approval!=='string'||!/^[a-f0-9]{64}$/.test(approval))fail('Conferma obbligatoria.');return run(db,b,approval,now,true);}
// Local-only caller. Never exposed as an HTTP batch-write endpoint.
// Input rows are obtained by the strict broker parser, not by guessing
// amounts from Excel. A plan selects exact statement rows and explicitly
// documents the account and external funding scope.
function batch(db,plan,document,approval,now,write){
 if(db.prepare('PRAGMA user_version').get().user_version!==3||db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Copia v3 con vincoli attivi richiesta.',409);
 obj(plan,['revision','statementSha256','statementAccount','accountId','rows','actor','mappingEvidence','reason','confirmExternalFunding','confirmDistinctProtocols']);
 obj(document,['sha256','account','sheet','rows']);
 const actor=str(plan.actor,'Operatore',160),source=str(plan.mappingEvidence,'Associazione documentale'),reason=str(plan.reason,'Motivazione');
 const accountId=key(plan.accountId);
 if(!/^[a-f0-9]{64}$/.test(document.sha256??'')||plan.statementSha256!==document.sha256||plan.statementAccount!==document.account)fail('Estratto non corrispondente al piano.',409);
 if(!Array.isArray(document.rows)||document.rows.length>3000||!Array.isArray(plan.rows)||!plan.rows.length||plan.rows.length>200||new Set(plan.rows).size!==plan.rows.length)fail('Righe del lotto non valide.');
 const account=str(document.account,'Conto estratto',160);
 const statementAccountIdentity=hash(['cash-statement-account-v1',account]);
 const protocols=new Set();
 for(const r of document.rows){const protocol=str(r.protocol,'Protocollo estratto',200);if(protocols.has(protocol))fail('Protocollo duplicato nell’estratto.',409);protocols.add(protocol);}
 const byRow=new Map(document.rows.map(r=>[r.line,r]));
 if(byRow.size!==document.rows.length)fail('Righe documento duplicate.');
 const selected=plan.rows.map(n=>{
  key(n);const r=byRow.get(n);
  if(!r||!['Versamento','Imposta di bollo'].includes(r.operation))fail('Riga monetaria non supportata.');
  return r;
 }).sort((a,b)=>a.date.localeCompare(b.date)||a.line-b.line);
 if(selected.some(r=>r.operation==='Versamento')&&plan.confirmExternalFunding!==true)fail('Confermare che i bonifici provengano da fuori del perimetro patrimoniale, oppure registrare i giroconti separatamente.');
 db.exec('BEGIN IMMEDIATE');
 try{
  if(db.prepare("SELECT 1 FROM audit_log WHERE entity='production_release' LIMIT 1").get()||db.prepare('SELECT 1 FROM devices LIMIT 1').get())fail('Lotto consentito solo prima del rilascio e della registrazione dispositivi.',409);
  const revision=fingerprint(db);
  if(plan.revision!==revision)fail('Archivio cambiato: rigenerare anteprima.',409);
  const c=context(db);
  if(!c.accountLinks.some(a=>a.account_id===accountId))fail('Associare prima il conto monetario.',409);
  if(db.prepare('SELECT count(*) n FROM movements').get().n+selected.length>2000)fail('Limite registro raggiunto.',409);
  const used=new Set(),usedProtocols=new Set();
  for(const a of db.prepare("SELECT after_json FROM audit_log WHERE entity='cash_batch_row' ORDER BY id").iterate()){
   const x=JSON.parse(a.after_json);
   // Bind a documented statement account to the same ledger account across
   // files, not just across rows in one export. Older audit entries cannot
   // establish the identity for a different file; fail closed for review.
   if(!x.statementAccountIdentity&&x.statementSha256!==document.sha256)fail('Lotto storico senza identità del conto: verificare la precedente importazione.',409);
   if((x.statementAccountIdentity===statementAccountIdentity||x.statementSha256===document.sha256)&&x.accountId!==accountId)fail('Conto estratto già associato a un altro conto del registro.',409);
   used.add(x.statementSha256+':'+x.line);
   if(x.protocolIdentity)usedProtocols.add(x.protocolIdentity);
  }
  // Exact decimal canonicalization (never compare cash with binary floats).
  const normalized=v=>String(v).replace(/^(-?)0+(?=\d)/,'$1').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
  const same=(e,r)=>e.operation===r.operation&&e.date===r.date&&normalized(e.amount)===normalized(r.amount);
  const existing=stageEvents(db,today(now)).filter(e=>e.accountId===accountId);
  const before=at(db,c,today(now)),inserted=[],accepted=[];
  for(const r of selected){
   const ref=document.sha256+':'+r.line;
   const protocolIdentity=hash([account,r.protocol.trim()]);
   if(used.has(ref)||usedProtocols.has(protocolIdentity))fail('Riga dell’estratto già registrata (anche in altro estratto).',409);
   // Never override a duplicate that pre-dated this batch; an unrelated
   // manual or legacy record may represent the same operation.
   if(existing.some(e=>same(e,r)))fail('Possibile duplicato preesistente: verificare separatamente.',409);
   const repeated=accepted.some(e=>same(e,r));
   if(repeated&&plan.confirmDistinctProtocols!==true)fail('Importi uguali nello stesso giorno: confermare i protocolli distinti.',409);
   const request={action:'event',operation:r.operation,date:r.date,settlementDate:r.settlementDate,accountId,amount:r.amount,reason,notes:'Estratto SHA-256 '+ref,confirmDuplicate:repeated};
   const result=stageWrite(db,request,now,actor);
   const evidence={statementSha256:document.sha256,line:r.line,sheet:document.sheet??null,statementAccountIdentity,protocolIdentity,accountId,source,reason,request};
   db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(now,actor,'cash_batch_row',String(result.id),'create',JSON.stringify(evidence));
   inserted.push({id:result.id,line:r.line,operation:r.operation});
   used.add(ref);usedProtocols.add(protocolIdentity);accepted.push({operation:r.operation,date:r.date,amount:r.amount});
  }
  const after=at(db,context(db),today(now));
  if(hash(before.positions)!==hash(after.positions)||hash(before.aggregate)!==hash(after.aggregate))fail('Il lotto non deve alterare le posizioni titoli.',409);
  if(db.prepare('PRAGMA foreign_key_check').get())fail('Relazioni SQLite incoerenti.',409);
  const digest=hash([revision,plan,document.sha256,selected,inserted,after.liquidity,after.accountFlows]);
  if(write&&approval!==digest)fail('Conferma non corrispondente all’anteprima.',409);
  if(write)db.exec('COMMIT');else db.exec('ROLLBACK');
  return {status:write?'staged':'review_required',ok:write,approval:digest,inserted,before:before.liquidity,after:after.liquidity,productionReady:false,certified:false};
 }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
}
function batchPreview(db,p,d,now=new Date().toISOString()){return batch(db,p,d,null,now,false);}
function batchCommit(db,p,d,a,now=new Date().toISOString()){if(!/^[a-f0-9]{64}$/.test(a??''))fail('Conferma obbligatoria.');return batch(db,p,d,a,now,true);}
module.exports={list,preview,commit,batchPreview,batchCommit};
