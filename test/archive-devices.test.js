'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{capture}=require('../lib/archive-snapshot'),{start}=require('../lib/archive-durable'),{createStore}=require('../lib/archive-devices');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'device-archive-')),src=path.join(dir,'seed.db'),key=crypto.randomBytes(32).toString('hex'),id='synthetic';
 let db,session;
 try{
  db=new DatabaseSync(src);
  for(const name of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
  db.close();db=null;
  let bytes=await capture(src,key,id),n=1,revision=n.toString(16).padStart(40,'0'),writes=0,mode='ok';
  const transport={async read(){return {bytes,revision};},async publish(next,expected){assert.equal(expected,revision);writes++;if(mode==='fail')throw Error('NETWORK');bytes=next;revision=(++n).toString(16).padStart(40,'0');return {revision};}};
  const opts={transport,hex:key,id,tempRoot:dir};session=await start(opts);let store=createStore(session);
  const c={id:'synthetic_credential',name:'Synthetic',publicKey:crypto.randomBytes(64),counter:0,transports:['internal']};
  assert.equal(await store.mayBootstrap(),true);assert.deepEqual(await store.list(),[]);
  await store.enrollFirst(c);assert.equal(writes,1);assert.equal(await store.mayBootstrap(),false);assert.deepEqual(await store.list(),[c]);
  await assert.rejects(()=>store.enrollFirst({...c,id:'second'}),/BOOTSTRAP_CLOSED/);assert.equal(writes,1);
  session.close();session=await start(opts);store=createStore(session);assert.deepEqual(await store.list(),[c]);
  await store.advanceCounter(c.id,0,1);assert.equal((await store.list())[0].counter,1);assert.equal(writes,2);
  await assert.rejects(()=>store.advanceCounter(c.id,0,2),/COUNTER_CONFLICT/);assert.equal(writes,2);
  await assert.rejects(()=>store.advanceCounter(c.id,1,1),/COUNTER_INVALID/);
  mode='fail';await assert.rejects(()=>store.advanceCounter(c.id,1,2),/REMOTE_UNCERTAIN/);assert.equal(session.state().status,'recovery_required');
  session.close();session=await start(opts);store=createStore(session);assert.equal((await store.list())[0].counter,1);
  assert.equal(await session.read(db=>db.prepare("SELECT count(*) n FROM audit_log WHERE entity='device' AND action='enroll'").get().n),1);
  mode='ok';const actor=id=>'passkey:'+crypto.createHash('sha256').update(id).digest('hex'),owner=actor(c.id),second={...c,id:'second',name:'Second'};
  await assert.rejects(()=>store.enrollInvited(second,actor('unknown')),/ISSUER_REVOKED/);
  await store.enrollInvited(second,owner);assert.equal((await store.list()).length,2);
  await assert.rejects(()=>store.revoke(owner,owner),/REVOCATION_INVALID/);
  await store.revoke(actor(second.id),owner);assert.equal((await store.list()).length,1);
  await assert.rejects(()=>store.enrollInvited({...c,id:'third'},actor(second.id)),/ISSUER_REVOKED/);
  await assert.rejects(()=>store.enrollInvited(second,owner),/DUPLICATE/);
  session.close();session=await start(opts);store=createStore(session);assert.equal((await store.list()).length,1);assert.equal((await store.list())[0].id,c.id);
  console.log('PASS: durable enrollment, counter, invitation authority, restart, revocation and remote failure suspension');
 }finally{db?.close();session?.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
