'use strict';
// Requires operator-controlled service suspension, current revision, archive
// key and write token. No remote invocation or secret passed as CLI argument.
const {start}=require('../lib/archive-durable'),{createTransport}=require('../lib/archive-remote'),release=require('../lib/production-release'),recovery=require('../lib/device-recovery');
const fs=require('node:fs'),path=require('node:path');
async function armRecovery({transport,repo,origin,releaseId,hex,expectedRevision,code,now=Date.now()}){
 if(!release.REPO.test(repo??'')||!release.ORIGIN.test(origin??'')||!/^[a-f0-9]{64}$/.test(releaseId??'')||!/^[a-f0-9]{64}$/.test(hex??'')||!/^[a-f0-9]{40}$/.test(expectedRevision??'')||!/^[a-f0-9]{64}$/.test(code??''))throw Error('RECOVERY_CONFIGURATION');
 const archive=await start({transport,hex,id:release.ID});
 try{
  if(archive.state().revision!==expectedRevision)throw Error('RECOVERY_STALE_REVISION');
  const r=await archive.mutate(db=>{
   release.verify(db,{repo,origin,release:releaseId});
   db.exec('BEGIN IMMEDIATE');
   try{const p=recovery.arm(db,code,now);db.exec('COMMIT');return p;}
   catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
  });
  return {status:'armed',revision:archive.state().revision,expiresAt:r.expiresAt,revokedDevices:r.revoked,recoveryId:r.id};
 }finally{archive.close();}
}
if(require.main===module)(async()=>{
 if(process.env.RENDER||process.env.GITHUB_ACTIONS||process.argv.length!==4||process.argv[3]!=='--confirm-service-suspended-and-revoke-all')throw Error('RECOVERY_LOCAL_EXPLICIT_ONLY');
 const env=process.env,repo=env.PORTAFOGLIO_ARCHIVE_PRODUCTION_REPO,token=env.PORTAFOGLIO_ARCHIVE_PRODUCTION_TOKEN;
 const cfg={repo,origin:env.PORTAFOGLIO_PRODUCTION_ORIGIN,releaseId:env.PORTAFOGLIO_PRODUCTION_RELEASE_ID,hex:env.PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY,expectedRevision:process.argv[2],code:env.PORTAFOGLIO_RECOVERY_CODE};
 delete process.env.PORTAFOGLIO_RECOVERY_CODE;
 console.log(JSON.stringify(await armRecovery({...cfg,transport:createTransport({repo,token})}),null,2));
})().catch(e=>{console.error(/^[A-Z_]{1,80}$/.test(e?.message??'')?e.message:'RECOVERY_ARM_FAILED');process.exitCode=1;});
module.exports={armRecovery};
