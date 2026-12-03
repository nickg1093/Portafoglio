'use strict';
// Deliberately limited to the initial, independent v3 migration candidate.
// Keep the Excel source and cached formula cells immutable. Never correct a
// mapped, enrolled, released, or subsequently extended financial archive.
const crypto=require('node:crypto'),custody=require('./custody-ledger'),{context}=require('./custody-accounting'),{historicalMovement}=require('./ledger'),{date,timestamp}=require('./market-store');
const {tableDigests}=require('../tools/stage-custody');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const SHA=/^[a-f0-9]{64}$/,trade=new Set(['Acquisto','Vendita','Rimborso']);
const fail=s=>{throw Error(s);};
const same=(a,b)=>hash(a)===hash(b);
function exact(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('CORRECTION_FIELDS');}
function str(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('CORRECTION_DOCUMENT_REQUIRED');return v.trim();}
function numeric(v,positive){if(typeof v!=='string'||!/^\d{1,15}(?:\.\d{1,18})?$/.test(v)||positive&&!/[1-9]/.test(v))fail('CORRECTION_NUMBER');const [a,b='']=v.split('.'),q=b.replace(/0+$/,'');return a.replace(/^0+(?=\d)/,'')+(q?'.'+q:'');}
function guard(db){
 if(db.prepare('PRAGMA user_version').get().user_version!==3||db.prepare('PRAGMA integrity_check(1)').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())fail('CORRECTION_INTEGRITY');
 if(db.prepare('SELECT count(*) n FROM devices').get().n||db.prepare('SELECT count(*) n FROM movement_custody').get().n||
 db.prepare("SELECT 1 FROM audit_log WHERE entity IN ('production_release','import_evidence') OR entity LIKE '%fiscal%' LIMIT 1").get())fail('CORRECTION_INITIAL_UNMAPPED_ONLY');
 const c=context(db),raw=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row ORDER BY m.operation_date,m.sequence_no").all();
 if(!raw.length||raw.length>2000||raw.length!==c.entries.length||c.identityEvents.length||raw.some(m=>m.import_batch_id==null||m.source_row==null||m.instrument_id==null||typeof m.cached_json!=='string'||m.account_id!=null||m.settlement_date!=null))fail('CORRECTION_INITIAL_UNMAPPED_ONLY');
 return {c,raw};
}
function template(db){
 const {c,raw}=guard(db);
 return {revision:c.revision,rows:raw.filter(r=>trade.has(r.operation)).map(r=>({movementId:r.id,revision:c.entries.find(e=>e.movement.id===r.id).revision,sourceRow:r.source_row,operationDate:r.operation_date,sequence:r.sequence_no,price:r.price,commission:historicalMovement(r,JSON.parse(r.cached_json)).commission_eur})),productionReady:false};
}
function resultShape(r){return {aggregate:r.aggregate,positions:r.positions,calculations:r.calculations,accountFlows:r.accountFlows,issues:r.issues};}
function plan(db,input,now){
 timestamp(now);exact(input,['revision','actor','reason','changes']);
 const {c,raw}=guard(db);
 if(input.revision!==c.revision)fail('CORRECTION_STALE');
 const actor=str(input.actor),reason=str(input.reason),day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 if(!Array.isArray(input.changes)||!input.changes.length||input.changes.length>raw.length)fail('CORRECTION_CHANGES');
 const byId=new Map(raw.map((r,j)=>[r.id,{r,e:c.entries[j]}])),changes=[],ids=new Set(),affected=new Set();
 for(const x of input.changes){
  exact(x,['movementId','revision','fields','source','documentSha256','confirmDuplicate']);
  if(!Number.isSafeInteger(x.movementId)||x.movementId<1||ids.has(x.movementId))fail('CORRECTION_DUPLICATE_ID');
  ids.add(x.movementId);
  const old=byId.get(x.movementId);if(!old||old.e.revision!==x.revision)fail('CORRECTION_STALE_MOVEMENT');
  const {cached_json,...before}=old.r;
  if(!trade.has(before.operation))fail('CORRECTION_TRADE_REQUIRED');
  if(!SHA.test(x.documentSha256??''))fail('CORRECTION_DOCUMENT_HASH');
  const source=str(x.source);
  exact(x.fields,['price','commission_eur','operation_date','sequence_no']);
  if(!Object.keys(x.fields).length||x.confirmDuplicate!=null&&typeof x.confirmDuplicate!=='boolean')fail('CORRECTION_FIELDS');
  const after={...before},fields=x.fields;
  if(Object.hasOwn(fields,'price'))after.price=numeric(fields.price,true);
  if(Object.hasOwn(fields,'commission_eur'))after.commission_eur=numeric(fields.commission_eur,false);
  if(Object.hasOwn(fields,'operation_date')){after.operation_date=date(fields.operation_date);if(after.operation_date>day)fail('CORRECTION_FUTURE_DATE');}
  if(Object.hasOwn(fields,'sequence_no')){if(!Number.isSafeInteger(fields.sequence_no)||fields.sequence_no<0)fail('CORRECTION_SEQUENCE');after.sequence_no=fields.sequence_no;}
  if(after.operation_date!==before.operation_date&&!Object.hasOwn(fields,'sequence_no'))fail('CORRECTION_SEQUENCE_REQUIRED');
  if(same(before,after))fail('CORRECTION_NO_CHANGE');
  // Do not change any original explicit withholding. The resulting historical
  // reference-tax estimate is not re-certified by this operation.
  if(before.actual_tax_eur!=null)fail('CORRECTION_ACTUAL_TAX_REVIEW_REQUIRED');
  // Disallow collisions with existing rows even when another change in this
  // batch would vacate that key: no temporary chronology or sequence swaps.
  if(raw.some(r=>r.id!==before.id&&r.operation_date===after.operation_date&&r.sequence_no===after.sequence_no))fail('CORRECTION_SEQUENCE_CONFLICT');
  const movement=historicalMovement(after,JSON.parse(cached_json));
  const revision=hash([after,cached_json]);
  changes.push({before,after,cachedDigest:hash(cached_json),source,documentSha256:x.documentSha256,confirmDuplicate:x.confirmDuplicate===true,entry:{...old.e,movement,revision}});
  affected.add(before.instrument_id);
 }
 const corrections=new Map(changes.map(x=>[x.before.id,x])),entries=c.entries.map(e=>corrections.get(e.movement.id)?.entry??e).sort((a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no);
 const keys=new Set();
 for(const e of entries){const m=e.movement,k=JSON.stringify([m.operation_date,m.sequence_no]);if(keys.has(k))fail('CORRECTION_SEQUENCE_CONFLICT');keys.add(k);}
 for(const x of changes){
  const m=x.entry.movement;
  if(entries.some(e=>{const r=e.movement;return r.id!==m.id&&r.operation_date===m.operation_date&&r.operation===m.operation&&r.instrument_id===m.instrument_id&&r.quantity===m.quantity&&numeric(r.price??'0',false)===numeric(m.price,false);})&&!x.confirmDuplicate)fail('CORRECTION_POSSIBLE_DUPLICATE');
 }
 const before=custody.replayCustody(c.instruments,c.entries,c),after=custody.replayCustody(c.instruments,entries,c);
 if(!same(before.aggregate.map(x=>[x.id,x.qty]),after.aggregate.map(x=>[x.id,x.qty])))fail('CORRECTION_QUANTITY_DIVERGENCE');
 if(!same(before.aggregate.filter(x=>!affected.has(x.id)),after.aggregate.filter(x=>!affected.has(x.id))))fail('CORRECTION_UNRELATED_DIVERGENCE');
 const issues=r=>r.issues.map(x=>JSON.stringify(x)).sort();
 if(!same(issues(before),issues(after)))fail('CORRECTION_ISSUE_DIVERGENCE');
 const detail=changes.map(({entry,...x})=>x);
 const approval=hash([c.revision,actor,reason,detail]);
 return {status:'review_required',revision:c.revision,approval,actor,reason,changes:detail,before:resultShape(before),after:resultShape(after),affectedInstruments:[...affected].sort((a,b)=>a-b),fiscalReviewRequired:true,certified:false,productionReady:false};
}
function preview(db,input,now=new Date().toISOString()){
 db.exec('BEGIN');try{const p=plan(db,input,now);db.exec('COMMIT');return p;}catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
}
function audit(p,x){return {movement:x.after,cachedDigest:x.cachedDigest,source:x.source,documentSha256:x.documentSha256,reason:p.reason,approval:p.approval,confirmDuplicate:x.confirmDuplicate};}
function protectedTables(db){return db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('movements','audit_log') ORDER BY name").all().map(r=>r.name);}
function commit(db,input,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('CORRECTION_FOREIGN_KEYS');
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,input,now);if(p.approval!==approval)fail('CORRECTION_APPROVAL');
  const tables=protectedTables(db),protectedBefore=tableDigests(db,tables);
  for(const x of p.changes){
   const a=x.after;
   db.prepare('UPDATE movements SET operation_date=?,sequence_no=?,price=?,commission_eur=? WHERE id=?').run(a.operation_date,a.sequence_no,a.price,a.commission_eur,a.id);
   db.prepare("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,'import_correction',?,'correct',?,?)").run(now,p.actor,String(a.id),JSON.stringify(x.before),JSON.stringify(audit(p,x)));
  }
  if(!same(protectedBefore,tableDigests(db,tables))||!same(resultShape(custody.inspect(db)),p.after)||db.prepare('PRAGMA foreign_key_check').get())fail('CORRECTION_POSTCHECK');
  db.exec('COMMIT');return {status:'review_required',corrected:p.changes.length,approval:p.approval,affectedInstruments:p.affectedInstruments,fiscalReviewRequired:true,certified:false,productionReady:false};
 }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
}
function verify(before,after,input,now,approval){
 // Independent baseline comparison, not a financial certification.
 const schema=db=>db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
 guard(after);
 if(!same(schema(before),schema(after))||!same(tableDigests(before,protectedTables(before)),tableDigests(after,protectedTables(after))))fail('CORRECTION_UNRELATED_TABLE_CHANGED');
 const p=preview(before,input,now);if(p.approval!==approval)fail('CORRECTION_APPROVAL');
 const expected=new Map(p.changes.map(x=>[x.after.id,x.after]));
 const rows=(db,t)=>db.prepare('SELECT * FROM '+t+' ORDER BY id').all();
 if(!same(rows(before,'movements').map(r=>expected.get(r.id)??r),rows(after,'movements')))fail('CORRECTION_MOVEMENT_MISMATCH');
 const oldAudit=rows(before,'audit_log'),newAudit=rows(after,'audit_log'),tail=newAudit.slice(oldAudit.length);
 if(!same(oldAudit,newAudit.slice(0,oldAudit.length))||tail.length!==p.changes.length)fail('CORRECTION_AUDIT_MISMATCH');
 for(let i=0;i<tail.length;i++){
  const a=tail[i],x=p.changes[i];
  if(a.entity!=='import_correction'||a.action!=='correct'||a.entity_id!==String(x.after.id)||a.actor!==p.actor||a.occurred_at!==now||!same(JSON.parse(a.before_json),x.before)||!same(JSON.parse(a.after_json),audit(p,x)))fail('CORRECTION_AUDIT_MISMATCH');
 }
 if(!same(resultShape(custody.inspect(after)),p.after))fail('CORRECTION_POSTCHECK');
 return {status:'review_required',technicalParity:true,corrected:p.changes.length,certified:false,productionReady:false};
}
module.exports={template,preview,commit,verify};
