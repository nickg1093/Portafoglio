'use strict';
// node:sqlite is used ONLY in the isolated test. Production driver selection
// remains a deployment decision; this does not add npm dependencies.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createStore}=require('../lib/market-store');
const {seal,openShard,syncShard}=require('../lib/market-snapshot');
const db=new DatabaseSync(':memory:');
for(const f of ['001_initial.sql','002_market_data.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
const store=createStore(db),now='2026-11-30T12:00:00.000Z';
const row={kind:'index',series_key:'FOI:2025',period:'2026-10',source:'ISTAT',value:'105.4',unit:'I2025',fetched_at:now,quality:'verified'};
async function run(){
 store.write([row]);store.write([{...row,value:'999',quality:'provisional',fetched_at:'2026-11-30T13:00:00.000Z'}]);assert.equal(store.exact(row.kind,row.series_key,row.period)[0].value,'105.4');
 assert.throws(()=>store.write([{...row,period:'2026-09'},{...row,value:'0'}]),/INVALID_DECIMAL/);assert.equal(store.exact(row.kind,row.series_key,'2026-09').length,0);
 assert.equal(store.reserve('ISTAT',now,15000),true);assert.equal(store.reserve('ISTAT',now,15000),false);
 const id={kind:'index',key:'FOI:2025',start:'2026-01',end:'2026-12'},key='11'.repeat(32);
 const bytes=seal(id,store.shard(id.kind,id.key,id.start,id.end),key);assert.equal(openShard(id,bytes,key)[0].value,'105.4');
 const tampered=Buffer.from(bytes);tampered[tampered.length-1]^=1;assert.throws(()=>openShard(id,tampered,key));assert.throws(()=>openShard(id,bytes,'22'.repeat(32)));
 let remote=null,writes=0;const transport={read:async()=>remote,write:async(p,b,sha)=>{assert.equal(sha,remote?.sha);remote={bytes:b,sha:'sha'+(++writes)};return remote.sha;}};
 assert.equal((await syncShard(store,transport,id,key,{publish:true})).published,true);
 assert.equal((await syncShard(store,transport,id,key,{publish:true})).published,false);
 db.exec('DELETE FROM market_observations');assert.equal((await syncShard(store,transport,id,key)).restored,true);assert.equal(store.exact(row.kind,row.series_key,row.period)[0].value,'105.4');
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 console.log('PASS: SQLite cache, transaction validation, snapshot AES-GCM tamper detection and restore');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.close());

const {armor,unarmor}=require('../lib/market-snapshot');
const sample=Buffer.alloc(64,0xa9);assert.ok(unarmor(armor(sample)).equals(sample));assert.ok(unarmor(sample).equals(sample));assert.throws(()=>unarmor(Buffer.from('PORTAFOGLIO-CACHE-AESGCM-V1\ninvalid!\n')),/ARMOR_FORMAT/);
