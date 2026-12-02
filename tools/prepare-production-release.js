'use strict';
// Local-only preparation. No remote writes or Render activation.
// The operator's approval file is explicit evidence of review, not proof
// that the external documents are correct. Never emit its contents in logs.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {DatabaseSync,backup}=require('node:sqlite'),{execFileSync}=require('node:child_process');
const preflight=require('./preflight-production'),release=require('../lib/production-release'),snap=require('../lib/archive-snapshot'),{tableDigests}=require('./stage-custody');
const ROOT=path.resolve(__dirname,'..');
function privateFile(p){
 const f=fs.realpathSync(p),s=fs.statSync(f);
 if(!s.isFile()||f===ROOT||f.startsWith(ROOT+path.sep))throw Error('PRIVATE_FILE_REQUIRED');
 return f;
}
function hash(file){const h=crypto.createHash('sha256'),fd=fs.openSync(file,'r'),buf=Buffer.alloc(64*1024);try{let n;while((n=fs.readSync(fd,buf,0,buf.length,null))>0)h.update(buf.subarray(0,n));return h.digest('hex');}finally{buf.fill(0);fs.closeSync(fd);}}
function readApproval(file){
 if(fs.statSync(file).size>65536)throw Error('APPROVAL_SIZE');
 const a=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!a||Object.keys(a).sort().join(',')!=='approval,evidenceFiles,manifest'||a.approval!=='APPROVE_RECONCILED_PRODUCTION_CANDIDATE')throw Error('EXPLICIT_APPROVAL_REQUIRED');
 const m=release.validate(a.manifest);
 if(!a.evidenceFiles||Object.keys(a.evidenceFiles).sort().join(',')!==[...release.EVIDENCE].sort().join(','))throw Error('EVIDENCE_FILES_REQUIRED');
 for(const k of release.EVIDENCE){
  if(typeof a.evidenceFiles[k]!=='string'||hash(privateFile(path.resolve(path.dirname(file),a.evidenceFiles[k])))!==m.evidence[k])throw Error('EVIDENCE_HASH_MISMATCH');
 }
 return m;
}
function logical(db){const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);return tableDigests(db,tables);}
async function prepare({source,workbook,manifest,hex,destination}){
 const m=release.validate(manifest);
 if(!/^[a-f0-9]{64}$/.test(hex??''))throw Error('PRODUCTION_KEY_REQUIRED');
 const pre=preflight.run(source,m.cutoff);
 if(!pre.technicalPass||pre.candidateSha256!==m.candidateSha256||hash(workbook)!==m.workbookSha256)throw Error('PRODUCTION_PREFLIGHT_OR_HASH');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'portafoglio-release-')),copy=path.join(dir,'candidate.db'),restored=path.join(dir,'restore.db');
 let db,src,check,created=false;
 try{
  src=new DatabaseSync(source,{readOnly:true});src.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF');
  fs.closeSync(fs.openSync(copy,'wx',0o600));await backup(src,copy);src.close();src=null;
  if(hash(source)!==m.candidateSha256||hash(workbook)!==m.workbookSha256)throw Error('SOURCE_CHANGED');
  db=new DatabaseSync(copy);db.exec('PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF');
  if(!preflight.inspect(db,m.cutoff).technicalPass)throw Error('PRODUCTION_PREFLIGHT');
  db.exec('BEGIN IMMEDIATE');let id;
  try{id=release.record(db,m);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
  const expected=logical(db);db.close();db=null;
  const bytes=await snap.capture(copy,hex,release.ID);
  snap.restore(bytes,restored,hex,release.ID);
  check=new DatabaseSync(restored,{readOnly:true});check.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF');
  release.verify(check,{repo:m.repo,origin:m.origin,release:id});
  if(JSON.stringify(expected)!==JSON.stringify(logical(check)))throw Error('PRODUCTION_RESTORE_MISMATCH');
  if(hash(source)!==m.candidateSha256||hash(workbook)!==m.workbookSha256)throw Error('SOURCE_CHANGED');
  fs.writeFileSync(destination,bytes,{flag:'wx',mode:0o600});created=true;
  const fd=fs.openSync(destination,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  return {status:'prepared_for_review',releaseId:id,archiveSha256:hash(destination),bytes:bytes.length,restoreVerified:true,published:false,productionReady:false};
 }catch(e){if(created)try{fs.unlinkSync(destination);}catch{}throw e;}
 finally{check?.close();db?.close();src?.close();fs.rmSync(dir,{recursive:true,force:true});}
}
function cli(){
 if(process.env.RENDER||process.env.GITHUB_ACTIONS)throw Error('LOCAL_ONLY');
 if(process.argv.length!==6)throw Error('ARGUMENTS');
 const source=privateFile(process.argv[2]),workbook=privateFile(process.argv[3]),approval=privateFile(process.argv[4]);
 const destination=path.join(fs.realpathSync(path.dirname(path.resolve(process.argv[5]))),path.basename(process.argv[5]));
 if(destination===ROOT||destination.startsWith(ROOT+path.sep)||path.extname(destination)!=='.enc'||fs.existsSync(destination))throw Error('PRIVATE_NEW_ENCRYPTED_PATH_REQUIRED');
 const manifest=readApproval(approval),head=execFileSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8'}).trim();
 if(head!==manifest.codeRevision||execFileSync('git',['status','--porcelain','--untracked-files=no'],{cwd:ROOT,encoding:'utf8'}).trim())throw Error('APPROVED_CODE_REVISION_REQUIRED');
 return prepare({source,workbook,manifest,hex:process.env.PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY,destination});
}
if(require.main===module)Promise.resolve().then(cli).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(/^[A-Z_]{1,80}$/.test(e?.message??'')?e.message:'PRODUCTION_PREPARATION_FAILED');process.exitCode=1;});
module.exports={prepare,readApproval,hash};
