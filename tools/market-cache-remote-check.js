'use strict';
// Manual CI round trip on a private cache repo using isolated synthetic data.
// Derive a separate test key, never write to the real portfolio namespace.
const {createHmac}=require('node:crypto'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createStore}=require('../lib/market-store');
const {githubTransport}=require('../lib/market-snapshot');
const {createPersistence}=require('../lib/market-persistence');
const {MARKET_CACHE_REPO:repo,MARKET_CACHE_TOKEN:token,MARKET_CACHE_KEY:master}=process.env;
if(!repo||!token||!master||!/^[a-f0-9]{64}$/i.test(master))throw Error('CACHE_SECRETS_REQUIRED');
const key=createHmac('sha256',Buffer.from(master,'hex')).update('Portafoglio remote integration test v1').digest('hex');
function db(){const d=new DatabaseSync(':memory:');for(const f of ['001_initial.sql','002_market_data.sql'])d.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));return d;}
async function run(){
 const transport=githubTransport({repo,token});await transport.verifyPrivate();
 const a=db(),b=db();
 try{
  const x=createPersistence(createStore(a),transport,key);await x.restore();
  x.store.write([{kind:'fx',series_key:'TEST:EUR',period:'2000-01-03',source:'TEST',value:'1.2345',unit:'units_per_eur',fetched_at:'2000-01-04T00:00:00.000Z',quality:'verified'}]);
  const saved=await x.persist();assert.equal(saved.pending,0);assert.ok(saved.results.every(r=>r.status==='ok'));
  const y=createPersistence(createStore(b),transport,key);const restored=await y.restore();assert.equal(restored.missing.length,0);
  assert.equal(y.store.exact('fx','TEST:EUR','2000-01-03')[0].value,'1.2345');
  console.log('PASS: encrypted GitHub remote round trip, fresh SQLite, isolated synthetic namespace');
 }finally{a.close();b.close();}
}
run().catch(()=>{console.error('Remote cache check failed; verify private repo, token permissions, key and API availability.');process.exitCode=1;});
