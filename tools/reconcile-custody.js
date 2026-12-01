'use strict';
// Reconciliation is a read-only gate, not a promotion or certification.
// Run on independent local files, with no writes to either archive.
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {tableDigests}=require('./stage-custody');
const {replay,historicalMovement}=require('../lib/ledger');
const {inspect:inspectCustody}=require('../lib/custody-ledger');
const hash=require('node:crypto').createHash;
function open(file,version){
 const p=path.resolve(file),s=fs.statSync(p);
 if(!s.isFile())throw Error('INVALID_PATH');
 const db=new DatabaseSync(p,{readOnly:true});
 try{
  db.exec('PRAGMA foreign_keys=ON;PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;BEGIN');
  if(db.prepare('PRAGMA user_version').get().user_version!==version)throw Error('SCHEMA');
  if(db.prepare('PRAGMA integrity_check(1)').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())throw Error('INTEGRITY');
  return {db,s};
 }catch(e){db.close();throw e;}
}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const byId=rows=>new Map(rows.map(r=>[r.id,r]));
function auditDigest(db,max){
 const h=hash('sha256');let n=0;
 for(const r of db.prepare('SELECT * FROM audit_log WHERE id<=? ORDER BY id').iterate(max)){h.update(JSON.stringify(r));h.update('\n');n++;}
 return {count:n,digest:h.digest('hex')};
}
function baseline(db){
 const instruments=db.prepare('SELECT * FROM instruments ORDER BY id LIMIT 101').all().map(r=>({...r,indexed:['BTP Italia','BTP€i'].includes(r.structure)}));
 const rows=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all();
 if(instruments.length>100||rows.length>2000)throw Error('LIMIT');
 const calculations=[];let ix=0;
 const r=replay(instruments,rows.map(({cached_json,...m})=>m.import_batch_id==null?m:historicalMovement(m,JSON.parse(cached_json))),a=>calculations.push({movementId:rows[ix++].id,...a}));
 return {...r,calculations};
}
function reconcile(source,target){
 let a,b;
 try{
  a=open(source,2);b=open(target,3);
  if(a.s.dev===b.s.dev&&a.s.ino===b.s.ino)throw Error('SAME_FILE');
  const src=a.db,dst=b.db,checks=[],issues=[];
  const add=(id,pass,details={})=>{checks.push({id,status:pass?'pass':'blocked',...details});if(!pass)issues.push(id);};
  const tables=src.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'audit_log' ORDER BY name").all().map(r=>r.name);
  const targetTables=new Set(dst.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r=>r.name));
  const sourceDigest=tableDigests(src,tables),targetDigest=tableDigests(dst,tables.filter(t=>targetTables.has(t)));
  const changed=tables.filter(t=>!equal(sourceDigest[t],targetDigest[t]));
  add('legacy-tables',!changed.length,{tables:tables.length,changed});
  const max=src.prepare('SELECT coalesce(max(id),0) n FROM audit_log').get().n;
  add('legacy-audit',equal(auditDigest(src,max),auditDigest(dst,max)));
  let old=null,next=null;
  try{old=baseline(src);add('v2-replay',true);}catch{add('v2-replay',false);}
  try{next=inspectCustody(dst);add('v3-replay',true);}catch{add('v3-replay',false);}
  if(next){
   const counts={};for(const i of next.issues)counts[i.code]=(counts[i.code]??0)+1;
   add('custody-mapping',next.complete,{counts,movements:next.calculations.length});
  }else add('custody-mapping',false);
  if(old&&next){
   const om=new Map(old.calculations.map(r=>[r.movementId,r])),nm=new Map(next.calculations.map(r=>[r.movementId,r]));
   const ids=new Set([...om.keys(),...nm.keys()]),cash=[],cost=[];
   for(const id of ids){const x=om.get(id),y=nm.get(id);
    if(!x||!y||['gross','net','referenceNet','ctv','commission','tobin','delta'].some(k=>x[k]!==y[k]))cash.push(id);
    if(!x||!y||['costDelta','realized'].some(k=>x[k]!==y[k]))cost.push(id);
   }
   add('movement-cash-and-quantity',!cash.length,{differences:cash.length,examples:cash.slice(0,12)});
   add('movement-cost-and-realized',!cost.length,{differences:cost.length,examples:cost.slice(0,12)});
   const p=byId(old.positions),q=byId(next.aggregate),qty=[],costs=[];
   for(const id of new Set([...p.keys(),...q.keys()])){const x=p.get(id),y=q.get(id);if(!x||!y||x.qty!==y.qty)qty.push(id);if(!x||!y||x.cost!==y.cost||x.realized!==y.realized)costs.push(id);}
   add('aggregate-quantity',!qty.length,{differences:qty.length,examples:qty.slice(0,12)});
   add('aggregate-cost',!costs.length,{differences:costs.length,examples:costs.slice(0,12)});
   const normalize=xs=>[...xs].sort((a,b)=>a.id-b.id);
   add('account-flows',equal(normalize(old.accountFlows),normalize(next.accountFlows))&&old.unassigned===next.unassigned);
  }else for(const id of ['movement-cash-and-quantity','movement-cost-and-realized','aggregate-quantity','aggregate-cost','account-flows'])add(id,false,{reason:'Replay non disponibile'});
  const mapped=next?.complete===true,technicalParity=checks.every(c=>c.status==='pass');
  return {status:technicalParity?'review_required':'blocked',schema:3,technicalParity,mapped,checks,issues,externalEvidenceRequired:true,certified:false,productionReady:false};
 }finally{b?.db.close();a?.db.close();}
}
if(require.main===module){
 if(process.argv.length!==4){console.error('Uso: node tools/reconcile-custody.js archivio-v2.db copia-v3.db');process.exitCode=2;}
 else try{const r=reconcile(process.argv[2],process.argv[3]);console.log(JSON.stringify(r,null,2));if(!r.technicalParity)process.exitCode=1;}catch{console.error('Riconciliazione non riuscita: verificare copie, versione e integrità. Nessuna scrittura effettuata.');process.exitCode=1;}
}
module.exports={reconcile};
