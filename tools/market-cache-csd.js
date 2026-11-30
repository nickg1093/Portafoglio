'use strict';
// Reconcile official public CSD archive observations and publish only verified
// rows to the operational private market cache. No portfolio database loaded.
const {DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createStore}=require('../lib/market-store');
const {createPersistence}=require('../lib/market-persistence');
const {githubTransport}=require('../lib/market-snapshot');
const {acquire}=require('./market-csd-backfill');
const {foiSeed}=require('../lib/market/foi-seed');
function db(){const d=new DatabaseSync(':memory:');for(const f of ['001_initial.sql','002_market_data.sql'])d.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));return d;}
async function run(){
 const [start,end]=process.argv.slice(2),{MARKET_CACHE_REPO:repo,MARKET_CACHE_TOKEN:token,MARKET_CACHE_KEY:key}=process.env;
 if(!start||!end||!repo||!token||!key||!/^[a-f0-9]{64}$/i.test(key))throw Error('CONFIG_REQUIRED');
 const transport=githubTransport({repo,token}),a=db(),b=db();
 try{
  const p=createPersistence(createStore(a),transport,key,{maxWrites:12});
  const initial=await p.restore();if(initial.missing.length)throw Error('CACHE_INCOMPLETE');
  const observations=[...foiSeed(),...a.prepare("SELECT * FROM market_observations WHERE kind='index' AND series_key LIKE 'FOI:%'").all()];
  const {rows,report}=await acquire(start,end,{observations});
  for(let i=0;i<rows.length;i+=250)p.store.write(rows.slice(i,i+250));
  for(let i=0;p.pendingCount();i++){if(i>=4)throw Error('CACHE_BATCH_LIMIT');const r=await p.persist();if(r.results.some(x=>x.status!=='ok')||!r.results.length)throw Error(r.results[0]?.error??'CACHE_PERSIST_FAILED');}
  const p2=createPersistence(createStore(b),transport,key);const restored=await p2.restore();assert.equal(restored.missing.length,0);
  for(const r of rows){const x=p2.store.exact(r.kind,r.series_key,r.period).find(x=>x.source===r.source);assert.equal(x?.value,r.value);}
  console.log(JSON.stringify({verifiedDays:rows.length,restoredShards:restored.restored,report},null,2));
  if(!rows.length)process.exitCode=2;
 }finally{a.close();b.close();}
}
run().catch(e=>{console.error(/^[A-Z_0-9]+$/.test(e?.message??'')?e.message:'CSD_CACHE_FAILED');process.exitCode=1;});
