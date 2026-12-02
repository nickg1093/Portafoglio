'use strict';
// Separate local operation, never automatically invoked by startup or CI.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite'),{createTransport}=require('../lib/archive-remote'),snap=require('../lib/archive-snapshot'),release=require('../lib/production-release'),preflight=require('./preflight-production');
async function initialize({transport,bytes,hex,repo,origin,releaseId,expectedHash}){
 if(!release.REPO.test(repo??'')||!release.ORIGIN.test(origin??'')||! /^[a-f0-9]{64}$/.test(expectedHash??'')||!Buffer.isBuffer(bytes)||bytes.length>snap.MAX+128||crypto.createHash('sha256').update(bytes).digest('hex')!==expectedHash)throw Error('PRODUCTION_PACKAGE_MISMATCH');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'portafoglio-publish-'));
 function verify(bytes,file){
  const dst=path.join(dir,file);snap.restore(bytes,dst,hex,release.ID);
  const db=new DatabaseSync(dst,{readOnly:true});try{
   db.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;PRAGMA foreign_keys=ON');
   const m=release.verify(db,{repo,origin,release:releaseId});
   if(!preflight.inspect(db,m.cutoff).technicalPass)throw Error('PRODUCTION_PREFLIGHT');
  }finally{db.close();}
 }
 try{
  verify(bytes,'before.db');
  const current=await transport.read();
  if(current.bytes!==null)throw Error('PRODUCTION_ARCHIVE_NOT_EMPTY');
  const ack=await transport.publish(bytes,current.revision),after=await transport.read();
  if(after.revision!==ack.revision||!after.bytes?.equals(bytes))throw Error('ARCHIVE_REMOTE_UNCERTAIN');
  verify(after.bytes,'after.db');
  return {status:'initialized_not_activated',revision:ack.revision,releaseId,restoreVerified:true,productionReady:false};
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
if(require.main===module)(async()=>{
 if(process.env.RENDER||process.env.GITHUB_ACTIONS||process.argv.length!==5||process.argv[4]!=='--confirm-initialize-reviewed-archive')throw Error('LOCAL_EXPLICIT_INITIALIZATION_ONLY');
 const file=fs.realpathSync(process.argv[2]),root=path.resolve(__dirname,'..');
 if(file.startsWith(root+path.sep)||fs.statSync(file).size>snap.MAX+128||path.extname(file)!=='.enc')throw Error('PRIVATE_PACKAGE_REQUIRED');
 const env=process.env,repo=env.PORTAFOGLIO_ARCHIVE_PRODUCTION_REPO,token=env.PORTAFOGLIO_ARCHIVE_PRODUCTION_TOKEN;
 const cfg={repo,origin:env.PORTAFOGLIO_PRODUCTION_ORIGIN,releaseId:env.PORTAFOGLIO_PRODUCTION_RELEASE_ID,hex:env.PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY,bytes:fs.readFileSync(file),expectedHash:process.argv[3]};
 console.log(JSON.stringify(await initialize({...cfg,transport:createTransport({repo,token})}),null,2));
})().catch(e=>{console.error(/^[A-Z_]{1,80}$/.test(e?.message??'')?e.message:'PRODUCTION_INITIALIZATION_FAILED');process.exitCode=1;});
module.exports={initialize};
