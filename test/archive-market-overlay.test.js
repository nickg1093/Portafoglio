'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{capture}=require('../lib/archive-snapshot'),{start}=require('../lib/archive-durable'),{createOverlay}=require('../lib/archive-market-overlay'),{createStore}=require('../lib/market-store');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'overlay-test-')),src=path.join(dir,'seed.db'),key=crypto.randomBytes(32).toString('hex'),id='synthetic';
 let db,archive,overlay,restored;
 try{
  db=new DatabaseSync(src);
  for(const name of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
  db.exec("INSERT INTO instruments(id,ticker,name,isin_held,isin_quote,instrument_type,quotation,currency,market_url) VALUES(1,'PRIVATE_ALIAS','PRIVATE_NAME','IE00B4L5Y983','IE00B4L5Y983','ETF','Unità','EUR','https://www.borsaitaliana.it/borsa/etf/scheda/IE00B4L5Y983-ETFP.html'); INSERT INTO accounts(id,name,currency) VALUES(1,'PRIVATE_ACCOUNT','EUR')");
  const now='2026-12-01T10:00:00Z',price={kind:'price',series_key:'IE00B4L5Y983:ETFP:EUR:unit',period:'2026-11-30',source:'AUTHORIZED_HISTORY',value:'100',unit:'unit',quality:'verified',fetched_at:now,metadata:{priceType:'close',splitAdjustment:'raw'}};
  createStore(db).write([price]);db.close();db=null;
  let bytes=await capture(src,key,id),n=1,revision=n.toString(16).padStart(40,'0'),writes=0;
  const transport={async read(){return {bytes,revision};},async publish(next,expected){assert.equal(expected,revision);writes++;bytes=next;revision=(++n).toString(16).padStart(40,'0');return {revision};}};
  const opts={transport,hex:key,id,tempRoot:dir};archive=await start(opts);
  let release,entered,gate=new Promise(r=>entered=r),partial=false;
  overlay=await createOverlay(archive,{tempRoot:dir,clock:()=>now,runtimeFactory:worker=>{
   assert.equal(worker.prepare('SELECT count(*) n FROM accounts').get().n,0);
   assert.equal(worker.prepare('SELECT count(*) n FROM devices').get().n,0);
   assert.equal(worker.prepare('SELECT count(*) n FROM audit_log').get().n,0);
   assert.equal(worker.prepare('SELECT ticker FROM instruments').get().ticker,'M1');
   return {async cycle(){
    assert.equal(worker.prepare('SELECT name FROM instruments').get().name,'Market scope');
    if(partial)return {status:'ok',expected:1,mapped:1,results:[],cache:{pending:1,results:[{status:'failed'}]},restore:{missing:1}};
    await new Promise(r=>{release=r;entered();});
    createStore(worker).write([{...price,period:'2026-12-01',value:'101'}]);return {status:'ok',expected:1,mapped:1,results:[]};
   }};
  }});
  const read=db=>createStore(db).latest('price',price.series_key,'2026-12-01')[0].value;
  assert.equal(await archive.read(read),'100');
  const refresh=overlay.cycle();await gate;
  // Network acquisition does not lock the financial archive.
  assert.equal(await archive.read(read),'100');await archive.mutate(db=>db.exec("UPDATE accounts SET name='SYNTHETIC UPDATED' WHERE id=1"));assert.equal(writes,1);
  release();assert.equal((await refresh).status,'ok');assert.equal(await archive.read(read),'101');assert.equal(writes,1);
  assert.equal(await archive.read(read,{base:true}),'100');
  partial=true;const degraded=await overlay.cycle();assert.equal(degraded.status,'partial');assert.equal(degraded.cachePending,1);assert.equal(degraded.restoreMissing,1);assert.equal(degraded.cacheFailed,true);assert.equal(writes,1);
  await archive.mutate(db=>{assert.equal(read(db),'101');db.exec("UPDATE accounts SET name='SYNTHETIC CONFIRMED' WHERE id=1");});
  assert.equal(writes,2);assert.equal(await archive.read(read),'101');assert.equal(await archive.read(read,{base:true}),'100');
  await assert.rejects(()=>archive.mutate(db=>db.exec("DELETE FROM market_overlay.market_observations")),/readonly/i);assert.equal(writes,2);
  archive.close();archive=null;await overlay.close();overlay=null;
  restored=await start(opts);assert.equal(await restored.read(read),'100');assert.equal(await restored.read(db=>db.prepare('SELECT name FROM accounts').get().name),'SYNTHETIC CONFIRMED');
  console.log('PASS: separate public market cache, concurrent acquisition without ledger lock, read-only overlay and no price-only archive publications');
 }finally{db?.close();archive?.close();restored?.close();await overlay?.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
