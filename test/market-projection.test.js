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
  const initial=await p.publish(a,remote,now);assert.equal(initial.published,true);
  assert.equal(p.checkpoint(initial.checkpoint).publishedAt,now);
  assert.equal((await p.publish(a,remote,now)).published,false);assert.equal(writes,1);
  const bytes=record.bytes,sha=record.sha;
  assert.equal(p.open(bytes,key).rows[0].value,'100');
  assert.throws(()=>p.open(bytes,crypto.randomBytes(32).toString('hex')),/AUTHENTICATION/);
  const bad=Buffer.from(bytes);bad[30]^=1;assert.throws(()=>p.open(bad,key),/AUTHENTICATION/);
  const reader=p.createReader(b,remote,()=>clock);
  assert.equal((await reader.cycle()).status,'ok');assert.equal(createStore(b).exact('price',row.series_key,row.period)[0].value,'100');assert.equal(writes,1);
  clock='2026-12-02T22:00:00.000Z';createStore(a).write([{...row,value:'101',fetched_at:clock}]);
  const updated=await p.publish(a,remote,clock);assert.equal(updated.published,true);
  const latestRecord=record;
  const fresh=make();
  try{
   const anchored=p.createReader(fresh,{...remote,checkpoint:updated.checkpoint},()=>clock);
   record={sha,bytes};await assert.rejects(anchored.cycle(),/CHECKPOINT_ROLLBACK/);
   assert.equal(fresh.prepare('SELECT count(*) n FROM market_observations').get().n,0);
   const changed=p.seal(p.open(latestRecord.bytes,key).rows,key,clock);
   record={sha:'alternate',bytes:changed};await assert.rejects(anchored.cycle(),/CHECKPOINT_ROLLBACK/);
   record=latestRecord;assert.equal((await anchored.cycle()).checkpointBound,true);
   assert.equal(createStore(fresh).exact('price',row.series_key,row.period)[0].value,'101');
   assert.throws(()=>p.createReader(fresh,{...remote,checkpoint:'invalid'}),/CHECKPOINT_FORMAT/);
  }finally{fresh.close();record=latestRecord;}
  // Independently retained checkpoint survives disposal of the local cache.
  let saved=initial.checkpoint,conflict=false;
  const watermark={read:async()=>saved,compareAndAdvance:async(expected,next)=>{if(conflict||saved!==expected)return false;saved=next;return true;}};
  const durableRemote={...remote,checkpoint:initial.checkpoint,watermark};
  const first=make(),restarted=make();
  try{
   conflict=true;await assert.rejects(p.createReader(first,durableRemote,()=>clock).cycle(),/WATERMARK_CONFLICT/);
   assert.equal(first.prepare('SELECT count(*) n FROM market_observations').get().n,0);
   conflict=false;assert.equal((await p.createReader(first,durableRemote,()=>clock).cycle()).watermarkBound,true);
   assert.equal(saved,updated.checkpoint);
   record={sha,bytes};await assert.rejects(p.createReader(restarted,durableRemote,()=>clock).cycle(),/WATERMARK_ROLLBACK/);
   assert.equal(restarted.prepare('SELECT count(*) n FROM market_observations').get().n,0);
   record=latestRecord;assert.equal((await p.createReader(restarted,durableRemote,()=>clock).cycle()).status,'ok');
   assert.equal(createStore(restarted).exact('price',row.series_key,row.period)[0].value,'101');
  }finally{first.close();restarted.close();record=latestRecord;}
  assert.equal((await reader.cycle()).status,'ok');assert.equal(createStore(b).exact('price',row.series_key,row.period)[0].value,'101');
  record={sha,bytes};await assert.rejects(reader.cycle(),/ROLLBACK/);assert.equal(createStore(b).exact('price',row.series_key,row.period)[0].value,'101');
  // Transport identifiers are not authenticated content identities.
  record={sha:latestRecord.sha,bytes:p.seal(p.open(latestRecord.bytes,key).rows,key,clock)};
  await assert.rejects(reader.cycle(),/ROLLBACK/);
  record={sha:'different-transport-id',bytes:latestRecord.bytes};
  assert.equal((await reader.cycle()).status,'ok');
  record=latestRecord;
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

  // Full-size history plus other observations must fit without dropping rows.
  // Synthetic hashes intentionally reduce metadata compressibility.
  const large=Array.from({length:9498},(_,i)=>({...row,series_key:'H'+String(i%11).padStart(2,'0'),
   period:new Date(Date.UTC(2021,0,1+Math.floor(i/11))).toISOString().slice(0,10),
   source:'AUTHORIZED_HISTORY',value:String(70+i%130)+'.'+String(i%997).padStart(3,'0'),
   fetched_at:clock,metadata:{priceType:'close',splitAdjustment:'raw',sourceRef:'synthetic source',
    sha256:crypto.createHash('sha256').update('synthetic-'+i).digest('hex'),reviewed:true}}));
  createStore(a).writeProjection(large);
  clock='2026-12-04T22:00:00.000Z';
  const full=await p.publish(a,remote,clock);
  assert.equal(full.observations,10000);
  assert.equal(full.capacity.status,'near_limit');
  assert.equal(full.capacity.remainingRows,0);
  assert.equal(full.capacity.packedBytes,full.bytes-28);
  assert.ok(full.capacity.remainingPackedBytes>=0);
  assert.equal((await reader.cycle()).observations,10000);
  assert.equal(b.prepare('SELECT count(*) n FROM market_observations').get().n,10000);
  const lastGood=record,previousWrites=writes;
  createStore(a).write([{...row,series_key:'OVER_LIMIT',fetched_at:clock}]);
  await assert.rejects(p.publish(a,remote,'2026-12-05T22:00:00.000Z'),/PROJECTION_ROW_LIMIT/);
  assert.equal(record,lastGood);assert.equal(writes,previousWrites);
  assert.equal((await reader.cycle()).observations,10000);
  assert.equal(p.capacity(7548).status,'ok');
  assert.equal(p.capacity(8000).status,'near_limit');
  assert.equal(p.capacity(10001).status,'exceeded');
  assert.equal(p.capacity(10,520000).status,'near_limit');
  assert.equal(p.capacity(10,650001).status,'exceeded');
  assert.throws(()=>p.capacity(-1),/PROJECTION_CAPACITY_ARGUMENT/);
  a.exec("DELETE FROM market_observations WHERE series_key='OVER_LIMIT'");
  const noAck={key,transport:{read:async()=>null,write:async()=>{}}};
  await assert.rejects(p.publish(a,noAck,clock),/READBACK_MISMATCH/);
  const ro=githubTransport({repo:'owner/synthetic-cache',token:'synthetic',readOnly:true,namespace:'projection',fetchImpl:()=>{throw Error('unexpected network');}});
  await assert.rejects(ro.write(p.projectionPath(key),bytes),/CACHE_READ_ONLY/);
  assert.throws(()=>p.seal([{...p.open(bytes,key).rows[0],account_id:1}],key,now),/PROJECTION_ROW_FIELDS/);
  console.log('PASS: encrypted public market projection, independent key, verified reader, rollback rejection and no write access');
 }finally{a.close();b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
