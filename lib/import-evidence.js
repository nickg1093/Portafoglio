'use strict';
// Initial migration only: attach documented cash/custody evidence without
// destroying imported source-row links or replacing cached accounting values.
const crypto=require('node:crypto'),custody=require('./custody-ledger'),{context}=require('./custody-accounting'),{historicalMovement}=require('./ledger'),{date}=require('./market-store');
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const ordinary=new Set(['Acquisto','Vendita','Rimborso','Cedola','Dividendo','Premio fedeltà','Altro provento','Commissione/Spesa','Imposta di bollo']);
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function fail(s){throw Error(s);}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('EVIDENCE_FIELDS');}
function key(v){if(!Number.isSafeInteger(v)||v<1)fail('EVIDENCE_ID');return v;}
function str(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('EVIDENCE_DOCUMENT_REQUIRED');return v.trim();}
function rawRows(db){return db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all();}
function initial(db){
 const c=context(db),raw=rawRows(db);
 if(!raw.length||raw.length>2000||raw.some(m=>m.import_batch_id==null||typeof m.cached_json!=='string'||m.instrument_id==null||!ordinary.has(m.operation))||c.identityEvents.length)fail('EVIDENCE_INITIAL_ORDINARY_IMPORT_ONLY');
 return {c,raw};
}
function template(db){
 const {c,raw}=initial(db);
 return {revision:c.revision,actor:'',reason:'',rows:raw.map((m,i)=>({movementId:m.id,revision:c.entries[i].revision,depositId:c.entries[i].mapping?.deposit_id??null,accountId:m.account_id,settlementDate:m.settlement_date,actualTax:m.actual_tax_eur,source:''})),
  reference:raw.map(m=>({movementId:m.id,sourceRow:m.source_row,instrumentId:m.instrument_id,operationDate:m.operation_date,operation:m.operation})),productionReady:false};
}
function validateRow(c,old,entry,x,day){
  const accountId=key(x.accountId),depositId=key(x.depositId),settlementDate=date(x.settlementDate),source=str(x.source);
  if(settlementDate<old.operation_date||settlementDate>day)fail('EVIDENCE_SETTLEMENT_DATE');
  const dep=c.deposits.find(d=>d.id===depositId),link=c.accountLinks.find(a=>a.account_id===accountId);
  if(!dep||!link||!c.accounts.some(a=>a.id===accountId)||dep.intermediary_id!==link.intermediary_id||dep.fiscal_relationship_id==null||dep.fiscal_relationship_id!==link.fiscal_relationship_id||c.relationships.find(r=>r.id===dep.fiscal_relationship_id)?.regime!=='amministrato')fail('EVIDENCE_RELATIONSHIP');
  if(old.account_id!=null&&old.account_id!==accountId||old.settlement_date!=null&&old.settlement_date!==settlementDate||entry.mapping&&entry.mapping.deposit_id!==depositId)fail('EVIDENCE_EXISTING_CONFLICT');
  if(x.actualTax!==null&&(typeof x.actualTax!=='string'||! /^-?\d+(?:\.\d{1,18})?$/.test(x.actualTax)||x.actualTax.length>60))fail('EVIDENCE_TAX_FORMAT');
  if(old.actual_tax_eur!=null&&old.actual_tax_eur!==x.actualTax)fail('EVIDENCE_EXISTING_TAX_CONFLICT');
 return {accountId,depositId,settlementDate,source};
}
// Review a full draft without writing, generating an approval, or treating
// missing tax as zero. Incomplete rows remain visibly incomplete; their
// cross-field validation runs once all mandatory values are supplied.
function review(db,input,now=new Date().toISOString()){
 db.exec('BEGIN');
 try{
  obj(input,['revision','actor','reason','rows']);
  const {c,raw}=initial(db);
  if(c.revision!==input.revision)fail('EVIDENCE_STALE');
  if(!Array.isArray(input.rows)||input.rows.length!==raw.length)fail('EVIDENCE_FULL_HISTORY_REQUIRED');
  const byId=new Map();
  for(const x of input.rows){
   obj(x,['movementId','revision','depositId','accountId','settlementDate','actualTax','source']);
   const id=key(x.movementId);if(byId.has(id))fail('EVIDENCE_DUPLICATE');byId.set(id,x);
  }
  const headerIssues=[];
  for(const k of ['actor','reason']){try{str(input[k]);}catch{headerIssues.push(k);}}
  const day=today(now),rows=[],missingCounts={};let readyRows=0,unknownTax=0;
  for(let j=0;j<raw.length;j++){
   const {cached_json,...old}=raw[j],entry=c.entries[j],x=byId.get(old.id);
   if(!x||x.revision!==entry.revision)fail('EVIDENCE_STALE_MOVEMENT');
   const missing=['accountId','depositId','settlementDate','source'].filter(k=>x[k]==null||typeof x[k]==='string'&&!x[k].trim());
   for(const k of missing)missingCounts[k]=(missingCounts[k]??0)+1;
   let error=null;
   // An omitted tax field is malformed; an explicitly null tax is unknown.
   if(!Object.hasOwn(x,'actualTax'))error='EVIDENCE_TAX_FORMAT';
   else if(x.actualTax===null)unknownTax++;
   if(!missing.length&&!error){
    try{validateRow(c,old,entry,x,day);}catch(e){error=/^[A-Z_0-9]{3,100}$/.test(e?.message??'')?e.message:'EVIDENCE_INVALID_ROW';}
   }else if(!error){
    // Validate supplied individual fields even before their companions arrive.
    try{
     if(!missing.includes('accountId')&&(!c.accounts.some(a=>a.id===key(x.accountId))||!c.accountLinks.some(a=>a.account_id===x.accountId)))fail('EVIDENCE_RELATIONSHIP');
     if(!missing.includes('depositId')&&!c.deposits.some(d=>d.id===key(x.depositId)))fail('EVIDENCE_RELATIONSHIP');
     if(!missing.includes('settlementDate')&&(date(x.settlementDate)<old.operation_date||x.settlementDate>day))fail('EVIDENCE_SETTLEMENT_DATE');
     if(!missing.includes('source'))str(x.source);
     if(x.actualTax!==null&&(typeof x.actualTax!=='string'||! /^-?\d+(?:\.\d{1,18})?$/.test(x.actualTax)||x.actualTax.length>60))fail('EVIDENCE_TAX_FORMAT');
     if(old.actual_tax_eur!=null&&old.actual_tax_eur!==x.actualTax)fail('EVIDENCE_EXISTING_TAX_CONFLICT');
    }catch(e){error=/^[A-Z_0-9]{3,100}$/.test(e?.message??'')?e.message:'EVIDENCE_INVALID_ROW';}
   }
   if(!missing.length&&!error)readyRows++;
   rows.push({movementId:old.id,sourceRow:old.source_row,missing,error,taxUnknown:x.actualTax===null});
  }
  let accountingCheck='not_run',accountingError=null;
  if(readyRows===raw.length&&!headerIssues.length){
   try{plan(db,input,now);accountingCheck='pass';}
   catch(e){accountingCheck='blocked';accountingError=/^[A-Z_0-9]{3,100}$/.test(e?.message??'')?e.message:'EVIDENCE_ACCOUNTING_CHECK_FAILED';}
  }
  db.exec('COMMIT');
  return {status:accountingCheck==='pass'?'preview_available':'review_required',totalRows:raw.length,readyRows,unknownTax,missingCounts,headerIssues,accountingCheck,accountingError,rows,certified:false,productionReady:false};
 }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
}
function plan(db,input,now){
 obj(input,['revision','actor','reason','rows']);
 const {c,raw}=initial(db);
 if(c.revision!==input.revision)fail('EVIDENCE_STALE');
 const actor=str(input.actor),reason=str(input.reason),day=today(now);
 if(!Array.isArray(input.rows)||input.rows.length!==raw.length)fail('EVIDENCE_FULL_HISTORY_REQUIRED');
 const byId=new Map(),entries=[],changes=[];
 for(const x of input.rows){obj(x,['movementId','revision','depositId','accountId','settlementDate','actualTax','source']);const id=key(x.movementId);if(byId.has(id))fail('EVIDENCE_DUPLICATE');byId.set(id,x);}
 for(let j=0;j<raw.length;j++){
  const {cached_json,...old}=raw[j],entry=c.entries[j],x=byId.get(old.id);
  if(!x||x.revision!==entry.revision)fail('EVIDENCE_STALE_MOVEMENT');
  const {accountId,depositId,settlementDate,source}=validateRow(c,old,entry,x,day);
  const after={...old,account_id:accountId,settlement_date:settlementDate,actual_tax_eur:x.actualTax};
  const revision=hash([after,cached_json]),mapping={movement_id:old.id,deposit_id:depositId,movement_revision:revision,source,recorded_at:new Date(now).toISOString()};
  entries.push({...entry,movement:historicalMovement(after,JSON.parse(cached_json)),revision,mapping});
  changes.push({before:old,after,beforeMapping:entry.mapping,mapping,cachedDigest:hash(cached_json),source});
 }
 const before=custody.replayCustody(c.instruments,c.entries,c),after=custody.replayCustody(c.instruments,entries,c);
 // The effective tax replaces the legacy estimate in referenceNet by design. The original AB cell remains untouched.
 const fields=['ctv','commission','tobin','delta','costDelta','realized','gross'];
 if(before.calculations.length!==after.calculations.length||before.calculations.some((r,i)=>fields.some(k=>r[k]!==after.calculations[i][k])))fail('EVIDENCE_ACCOUNTING_DIVERGENCE');
 if(hash(before.aggregate.map(x=>[x.id,x.qty,x.cost,x.realized]))!==hash(after.aggregate.map(x=>[x.id,x.qty,x.cost,x.realized])))fail('EVIDENCE_POSITION_DIVERGENCE');
 if(!after.complete)fail('EVIDENCE_INCOMPLETE_CUSTODY');
 const approval=hash([c.revision,actor,reason,changes.map(x=>({...x,mapping:{...x.mapping,recorded_at:null}}))]);
 return {status:'review_required',revision:c.revision,approval,actor,reason,changes,before:{aggregate:before.aggregate,accountFlows:before.accountFlows},after:{aggregate:after.aggregate,accountFlows:after.accountFlows},unknownTax:entries.filter(e=>e.movement.actual_tax_eur==null).length,certified:false,productionReady:false};
}
function preview(db,input,now=new Date().toISOString()){
 db.exec('BEGIN');try{const p=plan(db,input,now);db.exec('COMMIT');return p;}catch(e){db.exec('ROLLBACK');throw e;}
}
function commit(db,input,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('EVIDENCE_FOREIGN_KEYS');
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,input,now);if(p.approval!==approval)fail('EVIDENCE_APPROVAL');
  for(const x of p.changes){
   const m=x.mapping;
   db.prepare('UPDATE movements SET account_id=?,settlement_date=?,actual_tax_eur=? WHERE id=?').run(x.after.account_id,x.after.settlement_date,x.after.actual_tax_eur,x.after.id);
   db.prepare('INSERT INTO movement_custody VALUES(?,?,?,?,?) ON CONFLICT(movement_id) DO UPDATE SET deposit_id=excluded.deposit_id,movement_revision=excluded.movement_revision,source=excluded.source,recorded_at=excluded.recorded_at').run(m.movement_id,m.deposit_id,m.movement_revision,m.source,m.recorded_at);
   db.prepare("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,'import_evidence',?,'enrich',?,?)").run(now,p.actor,String(x.after.id),JSON.stringify({movement:x.before,mapping:x.beforeMapping}),JSON.stringify({movement:x.after,mapping:m,cachedDigest:x.cachedDigest,source:x.source,reason:p.reason,approval}));
  }
  const r=custody.inspect(db);
  if(!r.complete||hash(r.aggregate)!==hash(p.after.aggregate)||hash(r.accountFlows)!==hash(p.after.accountFlows)||db.prepare('PRAGMA foreign_key_check').get())fail('EVIDENCE_POSTCHECK');
  db.exec('COMMIT');return {status:'review_required',enriched:p.changes.length,unknownTax:p.unknownTax,certified:false,productionReady:false};
 }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
}
module.exports={template,review,preview,commit};
