'use strict';
// A release record binds the local, operator-reviewed candidate to its
// dedicated destination. It is not a financial certification.
const crypto=require('node:crypto'),{date,timestamp}=require('./market-store');
const SHA=/^[a-f0-9]{64}$/,GIT=/^[a-f0-9]{40}$/;
const REPO=/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+-archive-production$/i;
const ORIGIN=/^https:\/\/portafoglio-production(?:-[a-z0-9]+)?\.onrender\.com$/;
const EVIDENCE=['positions','cash','tax','custody','returns','market','recovery','rollback'];
const ID='production-release-v1';
const digest=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function exact(o,keys){return !!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));}
function validate(m){
 if(!exact(m,['version','repo','origin','cutoff','candidateSha256','workbookSha256','codeRevision','reviewedAt','evidence'])||
 m.version!==1||!REPO.test(m.repo??'')||!ORIGIN.test(m.origin??'')||!SHA.test(m.candidateSha256??'')||!SHA.test(m.workbookSha256??'')||!GIT.test(m.codeRevision??'')||
 !exact(m.evidence,EVIDENCE)||EVIDENCE.some(k=>!SHA.test(m.evidence[k]??'')))throw Error('PRODUCTION_RELEASE_FIELDS');
 date(m.cutoff);timestamp(m.reviewedAt);
 if(m.cutoff>m.reviewedAt.slice(0,10))throw Error('PRODUCTION_RELEASE_DATE');
 // Canonical field order, independent of JSON object insertion order.
 return {version:1,repo:m.repo.toLowerCase(),origin:m.origin,cutoff:m.cutoff,candidateSha256:m.candidateSha256,workbookSha256:m.workbookSha256,codeRevision:m.codeRevision,reviewedAt:m.reviewedAt,evidence:Object.fromEntries(EVIDENCE.map(k=>[k,m.evidence[k]]))};
}
function releaseId(manifest){return digest(validate(manifest));}
function sourceCheck(db,m){
 const sources=db.prepare('SELECT sha256 FROM import_batches ORDER BY id').all();
 if(sources.length!==1||sources[0].sha256!==m.workbookSha256)throw Error('PRODUCTION_WORKBOOK_MISMATCH');
}
function record(db,manifest){
 const m=validate(manifest),id=releaseId(m);
 if(db.prepare("SELECT count(*) n FROM audit_log WHERE entity='production_release'").get().n)throw Error('PRODUCTION_RELEASE_EXISTS');
 sourceCheck(db,m);
 if(!require('../tools/preflight-production').inspect(db,m.cutoff).technicalPass)throw Error('PRODUCTION_PREFLIGHT');
 db.prepare("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,'local-release-review','production_release',?,'authorize',?)").run(m.reviewedAt,id,JSON.stringify(m));
 return id;
}
function verify(db,{repo,origin,release}){
 const rows=db.prepare("SELECT entity_id,action,actor,occurred_at,before_json,after_json FROM audit_log WHERE entity='production_release' LIMIT 2").all();
 if(rows.length!==1||rows[0].action!=='authorize'||rows[0].actor!=='local-release-review'||rows[0].before_json!==null)throw Error('PRODUCTION_RELEASE_REQUIRED');
 const row=rows[0],m=validate(JSON.parse(row.after_json));
 if(row.occurred_at!==m.reviewedAt||row.entity_id!==releaseId(m)||row.entity_id!==release||m.repo!==repo.toLowerCase()||m.origin!==origin)throw Error('PRODUCTION_RELEASE_MISMATCH');
 sourceCheck(db,m);
 return m;
}
// Append-only authorization chain within the authenticated archive.
// The original release continues to identify the financial cutover.
function validateUpdate(v){
 if(!exact(v,['version','releaseId','previousId','fromRevision','toRevision','reviewedAt','evidenceSha256'])||v.version!==1||
 ![v.releaseId,v.previousId,v.evidenceSha256].every(x=>SHA.test(x??''))||
 ![v.fromRevision,v.toRevision].every(x=>GIT.test(x??''))||v.fromRevision===v.toRevision)throw Error('PRODUCTION_UPDATE_FIELDS');
 const reviewedAt=timestamp(v.reviewedAt);
 return {version:1,releaseId:v.releaseId,previousId:v.previousId,fromRevision:v.fromRevision,toRevision:v.toRevision,reviewedAt,evidenceSha256:v.evidenceSha256};
}
function revisionChain(db,manifest){
 const root=releaseId(manifest),seen=new Set([manifest.codeRevision]);
 let current={id:root,revision:manifest.codeRevision,reviewedAt:timestamp(manifest.reviewedAt),count:0};
 const rows=db.prepare("SELECT entity_id,action,actor,occurred_at,before_json,after_json FROM audit_log WHERE entity='production_code_update' ORDER BY id LIMIT 1001").all();
 if(rows.length>1000)throw Error('PRODUCTION_UPDATE_LIMIT');
 for(const row of rows){
  const u=validateUpdate(JSON.parse(row.after_json));
  const id=digest(u);
  if(row.entity_id!==id||row.actor!=='local-code-review'||row.action!=='authorize'||row.before_json!==null||row.occurred_at!==u.reviewedAt||u.releaseId!==root||u.previousId!==current.id||u.fromRevision!==current.revision||u.reviewedAt<=current.reviewedAt||seen.has(u.toRevision))throw Error('PRODUCTION_UPDATE_CHAIN');
  seen.add(u.toRevision);current={id,revision:u.toRevision,reviewedAt:u.reviewedAt,count:current.count+1};
 }
 return current;
}
function recordUpdate(db,scope,update){
 const manifest=verify(db,scope),current=revisionChain(db,manifest),u=validateUpdate(update);
 if(current.count>=1000||u.releaseId!==releaseId(manifest)||u.previousId!==current.id||u.fromRevision!==current.revision||u.reviewedAt<=current.reviewedAt)throw Error('PRODUCTION_UPDATE_STALE');
 const id=digest(u);
 db.exec('SAVEPOINT production_code_authorization');
 try{
  db.prepare("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,'local-code-review','production_code_update',?,'authorize',?)").run(u.reviewedAt,id,JSON.stringify(u));
  const next=revisionChain(db,manifest);
  db.exec('RELEASE production_code_authorization');return next;
 }catch(e){db.exec('ROLLBACK TO production_code_authorization; RELEASE production_code_authorization');throw e;}
}
function config(env){
 const repo=env.PORTAFOGLIO_ARCHIVE_PRODUCTION_REPO,token=env.PORTAFOGLIO_ARCHIVE_PRODUCTION_TOKEN,hex=env.PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY,release=env.PORTAFOGLIO_PRODUCTION_RELEASE_ID;
 const host=env.RENDER_EXTERNAL_HOSTNAME,origin='https://'+host,codeRevision=env.RENDER_GIT_COMMIT;
 if(!GIT.test(codeRevision??''))throw Error('PRODUCTION_CODE_REVISION_REQUIRED');
 if(!env.RENDER||env.DEV_INSECURE==='1'||!ORIGIN.test(origin)||env.ORIGIN&&env.ORIGIN!==origin||env.RP_ID&&env.RP_ID!==host)throw Error('PRODUCTION_DEDICATED_HOST_REQUIRED');
 if(['PORTAFOGLIO_DB','PORTAFOGLIO_V3_STAGE_DB','ONEDRIVE_URL','LOCAL_XLSX','XLSX_PASSWORD','EXCEL_TOKEN','PASSKEYS','PORTAFOGLIO_ARCHIVE_TEST_REPO','PORTAFOGLIO_ARCHIVE_TEST_TOKEN','PORTAFOGLIO_ARCHIVE_TEST_KEY','MARKET_CACHE_TOKEN','MARKET_CACHE_KEY'].some(k=>env[k])||
 env.PORTAFOGLIO_HOSTED_PILOT==='1'||env.PORTAFOGLIO_PILOT_MARKET==='1'||env.PORTAFOGLIO_PILOT_MARKET_READER==='1')throw Error('PRODUCTION_LEGACY_CONFIG_FORBIDDEN');
 if(!REPO.test(repo??'')||typeof token!=='string'||!token.trim()||!SHA.test(hex??'')||!SHA.test(release??''))throw Error('PRODUCTION_CONFIGURATION_REQUIRED');
 const cacheRepo=env.MARKET_PROJECTION_REPO,cacheToken=env.MARKET_PROJECTION_TOKEN,cacheKey=env.MARKET_PROJECTION_KEY;
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+-cache$/i.test(cacheRepo??'')||typeof cacheToken!=='string'||!cacheToken.trim()||cacheToken===token||!SHA.test(cacheKey??'')||cacheKey.toLowerCase()===hex.toLowerCase())throw Error('PRODUCTION_MARKET_READER_REQUIRED');
 const floor=env.MARKET_PROJECTION_CHECKPOINT;
 try{require('./market-projection').checkpoint(floor);}catch{throw Error('PRODUCTION_PROJECTION_CHECKPOINT_REQUIRED');}
 const watermark=require('./market-watermark').fromEnv(env,{repo,token,hex,cacheRepo,cacheToken,cacheKey});
 return {mode:'production',origin,repo,token,hex,id:ID,release,codeRevision,market:null,projection:{repo:cacheRepo,token:cacheToken,key:cacheKey,checkpoint:floor,...(watermark?{watermark}:{})}};
}
module.exports={validate,releaseId,record,verify,validateUpdate,revisionChain,recordUpdate,config,EVIDENCE,ID,REPO,ORIGIN};
