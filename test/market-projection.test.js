'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),{createStore}=require('../lib/market-store'),p=require('../lib/market-projection'),{githubTransport}=require('../lib/market-snapshot');
const make=()=>{const db=new DatabaseSync(':memory:');for(const f of ['001_initial.sql','002_market_data.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));return db;};
(async()=>{
 const a=make(),b=make(),key=crypto.randomBytes(32).toString('hex'),now='2026-12-01T22:00:00.000Z';
 let clock=now,record=null,writes=0;
 const remote={key,transport:{async read(){return record;},async write(name,bytes,expected){assert.equal(name,p.projectionPath(key));assert.equal(expected,record?.sha);writes++;record={sha:String(writes),bytes};}}};
 const row={kind:'price',series_key:'IE00B4L5Y983:ETFP:EUR:unit',period:'2026-12-01',source:'BORSA_REFERENCE',value:'100',unit:'unit',quality:'verified',fetched_at:now,metadata:{priceType:'reference'}};
 try{
  createStore(a).write([row]);
  assert.equal((await p.publish(a,remote,now)).published,true);
  assert.equal((await p.publish(a,remote,now)).published,false);assert.equal(writes,1);
  const bytes=record.bytes,sha=record.sha;
  assert.equal(p.open(bytes,key).rows[0].value,'100');
  assert.throws(()=>p.open(bytes,crypto.randomBytes(32).toString('hex')),/AUTHENTICATION/);
  const bad=Buffer.from(bytes);bad[30]^=1;assert.throws(()=>p.open(bad,key),/AUTHENTICATION/);
  const reader=p.createReader(b,remote,()=>clock);
  assert.equal((await reader.cycle()).status,'ok');assert.equal(createStore(b).exact('price',row.series_key,row.period)[0].value,'100');assert.equal(writes,1);
  clock='2026-12-02T22:00:00.000Z';createStore(a).write([{...row,value:'101',fetched_at:clock}]);
  assert.equal((await p.publish(a,remote,clock)).published,true);
  assert.equal((await reader.cycle()).status,'ok');assert.equal(createStore(b).exact('price',row.series_key,row.period)[0].value,'101');
  record={sha,bytes};await assert.rejects(reader.cycle(),/ROLLBACK/);assert.equal(createStore(b).exact('price',row.series_key,row.period)[0].value,'101');
  // A failure in a row after the old 500-row batch boundary must
  // leave the entire previous cache unchanged, not a partially updated view.
  clock='2026-12-03T22:00:00.000Z';
  const bulk=Array.from({length:501},(_,i)=>({...row,series_key:'S'+String(i).padStart(4,'0'),fetched_at:clock,value:'42'}));
  createStore(a).writeProjection(bulk);
  await p.publish(a,remote,clock);
  b.exec("CREATE TRIGGER reject_late BEFORE INSERT ON market_observations WHEN NEW.series_key='S0500' BEGIN SELECT RAISE(ABORT,'synthetic late failure'); END");
  await assert.rejects(reader.cycle(),/synthetic late failure/);
  assert.equal(b.prepare("SELECT count(*) n FROM market_observations").get().n,1);
  assert.equal(createStore(b).exact('price',row.series_key,row.period)[0].value,'101');
  b.exec('DROP TRIGGER reject_late');assert.equal((await reader.cycle()).observations,502);
  assert.equal(b.prepare("SELECT count(*) n FROM market_observations").get().n,502);
  const noAck={key,transport:{read:async()=>null,write:async()=>{}}};
  await assert.rejects(p.publish(a,noAck,clock),/READBACK_MISMATCH/);
  const ro=githubTransport({repo:'owner/synthetic-cache',token:'synthetic',readOnly:true,namespace:'projection',fetchImpl:()=>{throw Error('unexpected network');}});
  await assert.rejects(ro.write(p.projectionPath(key),bytes),/CACHE_READ_ONLY/);
  assert.throws(()=>p.seal([{...p.open(bytes,key).rows[0],account_id:1}],key,now),/PROJECTION_ROW_FIELDS/);
  console.log('PASS: encrypted public market projection, independent key, verified reader, rollback rejection and no write access');
 }finally{a.close();b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
