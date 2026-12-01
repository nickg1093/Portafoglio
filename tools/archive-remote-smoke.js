'use strict';
// Deliberately separate synthetic remote smoke, never a production bootstrap.
// The remote test repository is left populated for inspection.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {DatabaseSync}=require('node:sqlite'),{capture}=require('../lib/archive-snapshot'),{createTransport}=require('../lib/archive-remote'),{start}=require('../lib/archive-durable');
async function smoke({transport,hex}){
 const id='synthetic-smoke-v1',initial=await transport.read();
 if(initial.bytes!==null)throw Error('ARCHIVE_TEST_REPO_NOT_EMPTY');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'portfolio-remote-smoke-')),seed=path.join(dir,'seed.db');
 let db,session;
 try{
  db=new DatabaseSync(seed);
  for(const name of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
  db.close();db=null;
  const baseline=await capture(seed,hex,id),ack=await transport.publish(baseline,initial.revision);
  session=await start({transport,hex,id,tempRoot:dir});
  if(session.state().revision!==ack.revision)throw Error('ARCHIVE_SMOKE_BASELINE');
  const count=()=>session.read(db=>db.prepare('SELECT count(*) n FROM instruments').get().n);
  if(await count()!==0)throw Error('ARCHIVE_SMOKE_BASELINE');
  await session.mutate(db=>db.exec("INSERT INTO instruments(ticker,name,isin_held,instrument_type,quotation,currency) VALUES('SYNTHETIC','Synthetic remote smoke','IE00B4L5Y983','ETF','Unità','EUR')"));
  const revision=session.state().revision;
  session.close();session=null;
  session=await start({transport,hex,id,tempRoot:dir});
  if(session.state().revision!==revision||await count()!==1)throw Error('ARCHIVE_SMOKE_RESTORE');
  const row=await session.read(db=>db.prepare('SELECT ticker FROM instruments').get());
  if(row.ticker!=='SYNTHETIC')throw Error('ARCHIVE_SMOKE_RESTORE');
  let rejected=false;try{await transport.publish(baseline,ack.revision);}catch(e){if(e.message!=='ARCHIVE_REMOTE_CONFLICT')throw e;rejected=true;}
  if(!rejected)throw Error('ARCHIVE_SMOKE_STALE_NOT_REJECTED');
  if((await transport.read()).revision!==revision)throw Error('ARCHIVE_SMOKE_REMOTE_CHANGED');
  // Simulate loss of the acknowledgement after GitHub has accepted and
  // verified a real revision. Recovery must discover it without resending it.
  const unavailable={...transport,publish:async()=>{throw Error('ARCHIVE_SMOKE_NO_CONNECTION');}};
  const lost={...transport,async publish(bytes,expected){await transport.publish(bytes,expected);throw Error('ARCHIVE_SMOKE_LOST_ACK');}};
  const update=db=>db.exec("UPDATE instruments SET name='Synthetic remote smoke recovered' WHERE ticker='SYNTHETIC'");
  async function checkUncertain(fault){
   const subject=await start({transport:fault,hex,id,tempRoot:dir});
   try{
    let failed=false;try{await subject.mutate(update);}catch(e){if(e.message!=='ARCHIVE_REMOTE_UNCERTAIN')throw e;failed=true;}
    if(!failed||subject.state().status!=='recovery_required')throw Error('ARCHIVE_SMOKE_NOT_SUSPENDED');
   }finally{subject.close();}
  }
  await checkUncertain(unavailable);
  if((await transport.read()).revision!==revision)throw Error('ARCHIVE_SMOKE_REMOTE_CHANGED');
  await checkUncertain(lost);
  const stale=session;session=null;
  try{
   let failed=false;try{await stale.mutate(update);}catch(e){if(e.message!=='ARCHIVE_REMOTE_UNCERTAIN')throw e;failed=true;}
   if(!failed||stale.state().status!=='recovery_required')throw Error('ARCHIVE_SMOKE_STALE_NOT_REJECTED');
  }finally{stale.close();}
  session=await start({transport,hex,id,tempRoot:dir});
  const restored=await session.read(db=>db.prepare('SELECT name FROM instruments WHERE ticker=?').get('SYNTHETIC'));
  if(session.state().revision===revision||restored?.name!=='Synthetic remote smoke recovered'||await count()!==1)throw Error('ARCHIVE_SMOKE_LOST_ACK_RESTORE');
  return {status:'pass',synthetic:true,initialPublication:true,durableMutation:true,restartRestore:true,staleWriteRejected:true,prePublicationFailure:true,lostAcknowledgementRecovered:true,productionReady:false};
 }finally{db?.close();session?.close();fs.rmSync(dir,{recursive:true,force:true});}
}
function config(env){
 const repo=env.PORTAFOGLIO_ARCHIVE_TEST_REPO,token=env.PORTAFOGLIO_ARCHIVE_TEST_TOKEN,hex=env.PORTAFOGLIO_ARCHIVE_TEST_KEY;
 if(typeof repo!=='string'||! /^(?:[A-Za-z0-9_.-]+)\/[A-Za-z0-9_.-]+-archive-test$/i.test(repo)||!token||! /^[a-f0-9]{64}$/i.test(hex??''))throw Error('ARCHIVE_TEST_CONFIGURATION_REQUIRED');
 return {transport:createTransport({repo,token}),hex};
}
if(require.main===module){
 (async()=>{
  if(process.env.RENDER||process.argv.length!==3||process.argv[2]!=='--confirm-synthetic')throw Error('ARCHIVE_EXPLICIT_SYNTHETIC_ONLY');
  console.log(JSON.stringify(await smoke(config(process.env))));
 })().catch(e=>{console.error(/^[A-Z_0-9]{3,100}$/.test(e?.message??'')?e.message:'ARCHIVE_SMOKE_FAILED');process.exitCode=1;});
}
module.exports={smoke,config};
