'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createStore}=require('../lib/market-store');
const {createPersistence,shardFor}=require('../lib/market-persistence');
const {parseAuthorizedHistory}=require('../lib/market-history-import');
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
 console.log('PASS: authorized history validation, retry and restore with encrypted mock transport');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.close());
