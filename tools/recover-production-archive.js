'use strict';
// Restore a specific authenticated revision to a new local copy. No remote
// writes, no automatic rollback, no re-opening of production or Excel.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite'),{createTransport}=require('../lib/archive-remote'),snap=require('../lib/archive-snapshot'),release=require('../lib/production-release');
async function recover({transport,repo,origin,releaseId,hex,revision,destination}){
 if(!release.REPO.test(repo??'')||!release.ORIGIN.test(origin??'')||!/^[a-f0-9]{64}$/.test(releaseId??'')||!/^[a-f0-9]{64}$/.test(hex??'')||!(revision==='head'||/^[a-f0-9]{40}$/.test(revision??'')))throw Error('RECOVERY_CONFIGURATION');
 const r=revision==='head'?await transport.read():await transport.readRevision(revision);
 if(!/^[a-f0-9]{40}$/.test(r?.revision??'')||!Buffer.isBuffer(r.bytes)||revision!=='head'&&r.revision!==revision)throw Error('RECOVERY_REVISION_MISMATCH');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'portafoglio-recovery-')),file=path.join(dir,'check.db');
 let db;
 try{
  snap.restore(r.bytes,file,hex,release.ID);db=new DatabaseSync(file,{readOnly:true});
  db.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;PRAGMA foreign_keys=ON');
  const m=release.verify(db,{repo,origin,release:releaseId});
  const auditCount=db.prepare('SELECT count(*) n FROM audit_log').get().n;
  db.close();db=null;
  // The target path is exclusive. Recovery never replaces the live archive.
  snap.restore(r.bytes,destination,hex,release.ID);
  return {status:'restored_local_only',revision:r.revision,releaseId,cutoff:m.cutoff,auditCount,encryptedSha256:crypto.createHash('sha256').update(r.bytes).digest('hex'),remoteChanged:false,productionReady:false};
 }finally{db?.close();fs.rmSync(dir,{recursive:true,force:true});}
}
if(require.main===module)(async()=>{
 if(process.env.RENDER||process.env.GITHUB_ACTIONS||process.argv.length!==4)throw Error('LOCAL_RECOVERY_ONLY');
 const env=process.env,repo=env.PORTAFOGLIO_ARCHIVE_PRODUCTION_REPO,token=env.PORTAFOGLIO_ARCHIVE_PRODUCTION_TOKEN;
 const root=path.resolve(__dirname,'..'),dst=path.resolve(process.argv[3]),parent=fs.realpathSync(path.dirname(dst));
 if(parent!==path.dirname(dst)||dst===root||dst.startsWith(root+path.sep)||path.extname(dst)!=='.db')throw Error('PRIVATE_RECOVERY_PATH_REQUIRED');
 console.log(JSON.stringify(await recover({transport:createTransport({repo,token,readOnly:true}),repo,origin:env.PORTAFOGLIO_PRODUCTION_ORIGIN,releaseId:env.PORTAFOGLIO_PRODUCTION_RELEASE_ID,hex:env.PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY,revision:process.argv[2],destination:dst}),null,2));
})().catch(e=>{console.error(/^[A-Z_]{1,80}$/.test(e?.message??'')?e.message:'PRODUCTION_RECOVERY_FAILED');process.exitCode=1;});
module.exports={recover};
