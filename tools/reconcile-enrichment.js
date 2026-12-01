'use strict';
// A separate local-only post-enrichment check. Baseline v3 is the configured,
// independent copy taken immediately before applying the approved evidence.
// Do not use this as a substitute for independent account/custody statements.
const {tableDigests}=require('./stage-custody');
const {template,preview}=require('../lib/import-evidence');
const {inspect}=require('../lib/custody-ledger');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function check(before,after){
 const fail=code=>{throw Error(code);};
 const rows=(db,table)=>db.prepare('SELECT * FROM '+table+' ORDER BY 1').all();
 const schemas=db=>db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
 for(const db of [before,after]){
  if(db.prepare('PRAGMA user_version').get().user_version!==3||db.prepare('PRAGMA integrity_check(1)').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())fail('ARCHIVE_INTEGRITY');
 }
 if(!same(schemas(before),schemas(after)))fail('SCHEMA_CHANGED');
 const tables=before.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('movements','movement_custody','audit_log') ORDER BY name").all().map(r=>r.name);
 if(!same(tableDigests(before,tables),tableDigests(after,tables)))fail('UNRELATED_TABLE_CHANGED');
 const oldAudit=rows(before,'audit_log'),newAudit=rows(after,'audit_log');
 if(!same(oldAudit,newAudit.slice(0,oldAudit.length)))fail('AUDIT_PREFIX_CHANGED');
 const appended=newAudit.slice(oldAudit.length),t=template(before);
 if(appended.length!==t.rows.length||!appended.length||appended.some(a=>a.entity!=='import_evidence'||a.action!=='enrich'||a.actor!==appended[0].actor||a.occurred_at!==appended[0].occurred_at))fail('AUDIT_EVIDENCE_INCOMPLETE');
 const byId=new Map(appended.map(a=>[Number(a.entity_id),{a,old:JSON.parse(a.before_json),next:JSON.parse(a.after_json)}]));
 if(byId.size!==t.rows.length)fail('AUDIT_EVIDENCE_DUPLICATE');
 const reason=byId.get(t.rows[0].movementId)?.next.reason;
 const input={revision:t.revision,actor:appended[0].actor,reason,rows:t.rows.map(r=>{
  const n=byId.get(r.movementId)?.next;
  if(!n)fail('AUDIT_EVIDENCE_MISSING');
  return {...r,depositId:n.mapping.deposit_id,accountId:n.movement.account_id,settlementDate:n.movement.settlement_date,actualTax:n.movement.actual_tax_eur,source:n.source};
 })};
 const p=preview(before,input,appended[0].occurred_at);
 const actualMoves=rows(after,'movements'),actualMappings=rows(after,'movement_custody');
 const expectedMoves=[],expectedMappings=[];
 for(const x of p.changes){
  const a=byId.get(x.after.id);
  if(!same(a.old,{movement:x.before,mapping:x.beforeMapping})||
     !same(a.next,{movement:x.after,mapping:x.mapping,cachedDigest:x.cachedDigest,source:x.source,reason:p.reason,approval:p.approval}))fail('AUDIT_EVIDENCE_MISMATCH');
  expectedMoves.push(x.after);expectedMappings.push(x.mapping);
 }
 const movementColumns=Object.keys(actualMoves[0]??{});
 const mappingColumns=Object.keys(actualMappings[0]??{});
 const normalize=(rs,columns,id)=>rs.sort((a,b)=>a[id]-b[id]).map(r=>columns.map(k=>r[k]));
 if(!same(normalize(actualMoves,movementColumns,'id'),normalize(expectedMoves,movementColumns,'id')))fail('MOVEMENTS_CHANGED');
 if(!same(normalize(actualMappings,mappingColumns,'movement_id'),normalize(expectedMappings,mappingColumns,'movement_id')))fail('CUSTODY_CHANGED');
 const report=inspect(after);
 if(!report.complete||!same(report.aggregate,p.after.aggregate)||!same(report.accountFlows,p.after.accountFlows))fail('REPLAY_DIVERGENCE');
 return {status:'review_required',technicalParity:true,enriched:expectedMoves.length,unknownTax:p.unknownTax,unchangedTables:tables.length,certified:false,productionReady:false,externalEvidenceRequired:true};
}
function run(a,b){
 if(process.env.RENDER||process.env.GITHUB_ACTIONS)throw Error('LOCAL_ONLY');
 const pa=fs.realpathSync(a),pb=fs.realpathSync(b),sa=fs.statSync(pa),sb=fs.statSync(pb);
 if(pa===pb||sa.dev===sb.dev&&sa.ino===sb.ino||!sa.isFile()||!sb.isFile())throw Error('INDEPENDENT_COPIES_REQUIRED');
 const root=path.resolve(__dirname,'..');
 if([pa,pb].some(p=>p===root||p.startsWith(root+path.sep)))throw Error('PRIVATE_COPIES_REQUIRED');
 let x,y;
 try{
  x=new DatabaseSync(pa,{readOnly:true});y=new DatabaseSync(pb,{readOnly:true});
  for(const db of [x,y])db.exec('PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF;PRAGMA query_only=ON');
  // Freeze the target view. preview() owns its transaction on the baseline.
  y.exec('BEGIN');return check(x,y);
 }finally{y?.close();x?.close();}
}
if(require.main===module){
 try{if(process.argv.length!==4)throw Error('ARGUMENTS');console.log(JSON.stringify(run(process.argv[2],process.argv[3]),null,2));}
 catch(e){console.error(/^[A-Z_]{1,80}$/.test(e?.message??'')?e.message:'ENRICHMENT_RECONCILIATION_FAILED');process.exitCode=1;}
}
module.exports={check};
