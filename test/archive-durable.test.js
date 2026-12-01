'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{capture}=require('../lib/archive-snapshot'),{start}=require('../lib/archive-durable');
const rev=n=>n.toString(16).padStart(40,'0');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'durable-test-')),src=path.join(dir,'seed.db'),key=crypto.randomBytes(32).toString('hex'),id='synthetic';
 let db,session,restarted;
 try{
  db=new DatabaseSync(src);
  for(const name of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
  db.close();db=null;
  let bytes=await capture(src,key,id),revision=rev(1),seq=1,writes=0,mode='ok';
  const transport={async read(){return {bytes,revision};},async publish(next,expected){
   assert.equal(expected,revision);writes++;
   if(mode==='reject')throw Error('NETWORK');
   bytes=next;revision=rev(++seq);
   if(mode==='lost')throw Error('LOST_ACK');
   return {revision};
  }};
  const opts={transport,hex:key,id,tempRoot:dir};
  await assert.rejects(()=>start({...opts,transport:{...transport,read:async()=>({revision,bytes:null})}}),/NOT_INITIALIZED/);
  session=await start(opts);
  const count=s=>s.read(db=>db.prepare('SELECT count(*) n FROM instruments').get().n);
  const insert=(db,n)=>db.prepare("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(?,?,?,'IE00B4L5Y983','ETF','Unità','EUR')").run(n,'S'+n,'Synthetic '+n);
  assert.equal(await count(session),0);
  await assert.rejects(()=>session.read(db=>insert(db,1)),/readonly/i);
  await assert.rejects(()=>session.mutate(db=>{insert(db,1);throw Error('ROLLBACK_TEST');}),/ROLLBACK_TEST/);assert.equal(writes,0);assert.equal(await count(session),0);
  await assert.rejects(()=>session.mutate(db=>{db.exec('BEGIN');insert(db,1);}),/TRANSACTION_OPEN/);assert.equal(writes,0);assert.equal(await count(session),0);
  let unblock;const gate=new Promise(r=>unblock=r);
  const p=session.mutate(async db=>{insert(db,1);await gate;return {ok:true};});
  await assert.rejects(()=>count(session),/ARCHIVE_BUSY/);await assert.rejects(()=>session.mutate(()=>{}),/ARCHIVE_BUSY/);
  unblock();assert.deepEqual(await p,{ok:true});assert.equal(writes,1);assert.equal(await count(session),1);
  session.close();session=null;
  restarted=await start(opts);assert.equal(await count(restarted),1);
  mode='reject';await assert.rejects(()=>restarted.mutate(db=>insert(db,2)),/REMOTE_UNCERTAIN/);
  assert.equal(restarted.state().status,'recovery_required');await assert.rejects(()=>count(restarted),/RECOVERY_REQUIRED/);
  restarted.close();restarted=null;
  session=await start(opts);assert.equal(await count(session),1);
  mode='lost';await assert.rejects(()=>session.mutate(db=>insert(db,2)),/REMOTE_UNCERTAIN/);assert.equal(session.state().status,'recovery_required');
  await assert.rejects(()=>session.mutate(()=>{}),/RECOVERY_REQUIRED/);session.close();session=null;
  restarted=await start(opts);assert.equal(await count(restarted),2);
  assert.equal(restarted.state().revision,revision);
  console.log('PASS: durable archive write gate, local candidate isolation, failed transaction, serialized access, rejected write and lost acknowledgment recovery');
 }finally{db?.close();session?.close();restarted?.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
