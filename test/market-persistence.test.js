'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createStore}=require('../lib/market-store');
const {createPersistence,shardFor}=require('../lib/market-persistence');
const {parseAuthorizedHistory,importAuthorizedHistory}=require('../lib/market-history-import');
const db=new DatabaseSync(':memory:');for(const f of ['001_initial.sql','002_market_data.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
const store=createStore(db),now='2026-11-30T22:00:00.000Z',s={isin:'IT0005532723',venue:'MOTX',currency:'EUR',quotation:'nominal100'};
const csv='ISIN,VENUE,CURRENCY,QUOTATION,DATE,PRICE,PRICE_TYPE\nIT0005532723,MOTX,EUR,nominal100,2026-11-27,101.26,close';
const opts={now,source:'BROKER_EXPORT',sourceRef:'synthetic test',adjustment:'raw',confirmed:true};
const rows=parseAuthorizedHistory(csv,s,opts);assert.equal(rows[0].quality,'verified');assert.equal(parseAuthorizedHistory(csv,s,{...opts,confirmed:false})[0].quality,'provisional');
assert.throws(()=>parseAuthorizedHistory(csv.replace(',close',',trade'),s,opts),/IDENTITY/);
assert.throws(()=>parseAuthorizedHistory(csv.replace('101.26','0'),s,opts),/INVALID_DECIMAL/);
const remote=new Map();let writes=0,fail=true;
const transport={read:async p=>remote.get(p)||null,write:async(p,b,sha)=>{if(fail)throw Error('mock conflict');assert.equal(sha,remote.get(p)?.sha);remote.set(p,{bytes:b,sha:'sha'+(++writes)});return remote.get(p).sha;}};
async function run(){
 const key='11'.repeat(32),id=shardFor(rows[0]);const a=createPersistence(store,transport,key);
 a.store.write(rows);assert.equal((await a.persist()).pending,1);fail=false;assert.equal((await a.persist()).pending,0);assert.equal(writes,2);
 db.exec('DELETE FROM market_observations');const b=createPersistence(store,transport,key);assert.equal((await b.restore()).restored,1);assert.equal(store.exact('price',rows[0].series_key,rows[0].period)[0].value,'101.26');assert.equal(b.pendingCount(),0);
 const same={...rows[0],fetched_at:'2026-11-30T23:00:00.000Z'};
 assert.equal(b.store.write([same]),0);assert.equal(b.pendingCount(),0);
 assert.equal(b.store.write([{...same,value:'101.27'}]),1);assert.equal(b.pendingCount(),1);
 // Authorized bulk import must register dirty monthly shards after the
 // entire SQLite transaction succeeds (including the old 500-row boundary).
 const bulk=Array.from({length:600},(_,i)=>({...rows[0],period:new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10)}));
 const c=createPersistence(store,transport,key);
 db.exec("CREATE TRIGGER reject_history BEFORE INSERT ON market_observations WHEN NEW.period='"+bulk.at(-1).period+"' BEGIN SELECT RAISE(ABORT,'late history error'); END");
 assert.throws(()=>c.store.writeAuthorizedHistory(bulk),/late history error/);
 assert.equal(c.pendingCount(),0);
 assert.equal(store.exact('price',rows[0].series_key,bulk[0].period).length,0);
 db.exec('DROP TRIGGER reject_history');
 const normalized=['ISIN,VENUE,CURRENCY,QUOTATION,DATE,PRICE,PRICE_TYPE',...bulk.map(r=>[s.isin,s.venue,s.currency,s.quotation,r.period,r.value,'close'].join(','))].join('\n');
 assert.equal(importAuthorizedHistory(c.store,normalized,s,opts),600);
 const expected=new Set(bulk.map(r=>JSON.stringify(shardFor(r)))).size;
 assert.equal(c.pendingCount(),expected);
 while(c.pendingCount()){const result=await c.persist();assert.ok(result.results.length);assert.ok(result.results.every(x=>x.status==='ok'));}
 const check=new DatabaseSync(':memory:');
 try{
  for(const name of ['001_initial.sql','002_market_data.sql'])check.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
  const restored=createPersistence(createStore(check),transport,key);
  assert.equal((await restored.restore()).missing.length,0);
  assert.equal(check.prepare("SELECT count(*) n FROM market_observations WHERE period<'2026-01-01'").get().n,600);
  // Lose a registered shard after a previous successful restore.
  // A retry must re-read every shard, and no new observation may silently
  // reconstruct the missing history from an incomplete document.
  const {pathFor}=require('../lib/market-snapshot');
  const lost=pathFor(shardFor(bulk[0]),key),saved=remote.get(lost);
  assert.ok(saved);remote.delete(lost);
  const incomplete=await restored.restore();assert.equal(incomplete.missing.length,1);
  assert.deepEqual(incomplete.missing[0],shardFor(bulk[0]));
  const beforeBlockedWrites=writes;
  restored.store.write([{...bulk[0],value:'199',fetched_at:'2026-12-01T22:00:00Z'}]);
  const blocked=await restored.persist();
  assert.equal(blocked.status,'blocked');assert.equal(blocked.results[0].error,'CACHE_RESTORE_INCOMPLETE');
  assert.equal(blocked.pending,1);assert.equal(writes,beforeBlockedWrites);
  assert.equal(remote.has(lost),false);
  // Restore exact authenticated bytes from a known-good revision before
  // any new writes. A new complete read clears the gate.
  remote.set(lost,saved);assert.equal((await restored.restore()).missing.length,0);
  assert.equal((await restored.persist()).pending,0);
  assert.equal(writes,beforeBlockedWrites+1);
  // Failure before manifest read is also fail-closed.
  const invalid=createPersistence(createStore(check),{...transport,verifyPrivate:async()=>{throw Error('CACHE_REPO_CHECK');}},key);
  await assert.rejects(invalid.restore(),/CACHE_REPO_CHECK/);
  assert.equal((await invalid.persist()).results[0].error,'CACHE_RESTORE_INCOMPLETE');

  // A concurrent conflicting remote shard must not be overwritten by a
  // caller that requires a stricter, document-specific merge check.
  const guarded=createPersistence(store,transport,key,{validateRemote:()=>{throw Error('HISTORY_VERIFIED_CONFLICT');}});
  guarded.store.writeAuthorizedHistory([{...bulk[0],source:'AUTHORIZED_HISTORY',value:bulk[0].value,fetched_at:'2026-12-01T22:00:00Z'}]);
  const beforeWrites=writes,result=await guarded.persist();
  assert.equal(result.pending,1);assert.equal(result.results[0].error,'HISTORY_VERIFIED_CONFLICT');
  assert.equal(writes,beforeWrites);
 }finally{check.close();}
 console.log('PASS: authorized history validation, atomic dirty tracking, retry and restore with encrypted mock transport');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.close());
