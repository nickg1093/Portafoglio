'use strict';
// Manual CI round trip on a private cache repo using isolated synthetic data.
// Derive a separate test key, never write to the real portfolio namespace.
const {createHmac,createHash}=require('node:crypto'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createStore}=require('../lib/market-store');
const {githubTransport,openShard,pathFor}=require('../lib/market-snapshot');
const {readManifest}=require('../lib/market-manifest');
const {createPersistence}=require('../lib/market-persistence');
const {MARKET_CACHE_REPO:repo,MARKET_CACHE_TOKEN:token,MARKET_CACHE_KEY:master}=process.env;
if(!repo||!token||!master||!/^[a-f0-9]{64}$/i.test(master))throw Error('CACHE_SECRETS_REQUIRED');
const key=createHmac('sha256',Buffer.from(master,'hex')).update('Portafoglio remote integration test v2').digest('hex');
function db(){const d=new DatabaseSync(':memory:');for(const f of ['001_initial.sql','002_market_data.sql'])d.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));return d;}
let phase='setup';
async function run(){
 const rawTransport=githubTransport({repo,token,fetchImpl:async(url,options)=>{const response=await fetch(url,options);console.log('CACHE HTTP',options?.method??'GET',response.status);return response;}});
 const checkedRead=async p=>{const r=await rawTransport.read(p);if(!r)return r;const sha=createHash('sha1').update('blob '+r.bytes.length+'\0').update(r.bytes).digest('hex');if(sha!==r.sha)throw Error('CACHE_GIT_BLOB_HASH_MISMATCH');return r;};
 const transport={...rawTransport,read:checkedRead,async write(p,bytes,expectedSha){const sha=await rawTransport.write(p,bytes,expectedSha);if(!sha)throw Error('CACHE_WRITE_MISSING_SHA');const remote=await checkedRead(p);if(!remote||remote.sha!==sha||!remote.bytes.equals(bytes))throw Error('CACHE_WRITE_READBACK_MISMATCH');console.log('PASS: encrypted bytes round-trip unchanged');return sha;}};
 phase='repository';await transport.verifyPrivate();console.log('PASS: repository privacy and access');
 phase='manifest_read';const manifest=await readManifest(transport,key);console.log('PASS: authenticated manifest, shards',manifest.ids.length);
 for(const id of manifest.ids){phase='shard_read';const remote=await transport.read(pathFor(id,key));if(!remote)throw Error('SHARD_MISSING');const hash=createHash('sha1').update('blob '+remote.bytes.length+'\0').update(remote.bytes).digest('hex');if(hash!==remote.sha)throw Error('SHARD_GIT_HASH_MISMATCH');console.log('PASS: shard bytes match Git blob');phase='shard_decrypt';const rows=openShard(id,remote.bytes,key);console.log('PASS: authenticated shard, rows',rows.length);}
 const a=db(),b=db();
 try{
  phase='initial_restore';const x=createPersistence(createStore(a),transport,key);await x.restore();
  phase='local_write';x.store.write([{kind:'fx',series_key:'TEST:EUR',period:'2000-01-03',source:'TEST',value:'1.2345',unit:'units_per_eur',fetched_at:'2000-01-04T00:00:00.000Z',quality:'verified'}]);
  phase='remote_write';const saved=await x.persist();if(saved.pending!==0){console.error('Persist status:',saved.results.map(r=>r.status).join(','));throw Error('PERSIST_PENDING');}assert.ok(saved.results.every(r=>r.status==='ok'));
  console.log('PASS: remote write');phase='fresh_restore';const y=createPersistence(createStore(b),transport,key);const restored=await y.restore();assert.equal(restored.missing.length,0);
  phase='verify_restored_value';assert.equal(y.store.exact('fx','TEST:EUR','2000-01-03')[0].value,'1.2345');
  console.log('PASS: encrypted GitHub remote round trip, fresh SQLite, isolated synthetic namespace');
 }finally{a.close();b.close();}
}
run().catch(e=>{const code=/^[A-Z_0-9]+$/.test(e?.message??'')?e.message:e?.code==='ERR_ASSERTION'?'ASSERTION_FAILED':e?.message?.includes('unable to authenticate data')?'GCM_AUTH_FAILED':e instanceof SyntaxError?'JSON_SYNTAX':e instanceof TypeError?'TYPE_ERROR':'UNEXPECTED_ERROR';console.error('Remote cache check failed:',phase,code);const frame=String(e?.stack??'').match(/(?:market-[a-z-]+\.js|market-store\.js):\d+:\d+/);if(frame)console.error('Location:',frame[0]);process.exitCode=1;});
