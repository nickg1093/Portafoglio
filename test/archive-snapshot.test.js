'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite'),{capture,restore,MAX,capacity}=require('../lib/archive-snapshot');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archive-test-')),src=path.join(dir,'source.db'),out=path.join(dir,'restored.db'),key=crypto.randomBytes(32).toString('hex'),id='synthetic';
 let db;
 try{
  db=new DatabaseSync(src);
  for(const name of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
  db.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(1,'SYN','PRIVATE_SYNTHETIC_VALUE','IE00B4L5Y983','ETF','Unità','EUR')");
  db.close();db=null;
  assert.deepEqual(capacity(MAX),{bytes:MAX,limit:MAX,remaining:0,status:'near_limit'});
  assert.equal(capacity(Math.ceil(MAX*0.8)-1).status,'ok');
  assert.equal(capacity(Math.ceil(MAX*0.8)).status,'near_limit');
  assert.equal(capacity(MAX+1).status,'exceeded');
  assert.throws(()=>capacity(-1),/CAPACITY/);
  const before=fs.readFileSync(src),a=await capture(src,key,id),b=await capture(src,key,id);
  assert.notDeepEqual(a,b);assert.equal(a.includes(Buffer.from('PRIVATE_SYNTHETIC_VALUE')),false);
  assert.deepEqual(fs.readFileSync(src),before);
  const tampered=Buffer.from(a);tampered[tampered.length-1]^=1;
  for(const [bytes,k,i] of [[tampered,key,id],[a,'0'.repeat(64),id],[a,key,'different'],[a.subarray(0,40),key,id]]){
   assert.throws(()=>restore(bytes,out,k,i),/ARCHIVE_/);assert.equal(fs.existsSync(out),false);
  }
  assert.equal(restore(a,out,key,id).status,'restored');
  db=new DatabaseSync(out,{readOnly:true});assert.equal(db.prepare('SELECT name FROM instruments WHERE id=1').get().name,'PRIVATE_SYNTHETIC_VALUE');db.close();db=null;
  const saved=fs.readFileSync(out);assert.throws(()=>restore(b,out,key,id),/ARCHIVE_DESTINATION_EXISTS/);assert.deepEqual(fs.readFileSync(out),saved);
  const blocked=path.join(dir,'blocked.db');fs.writeFileSync(blocked+'-wal','preserve');assert.throws(()=>restore(a,blocked,key,id),/ARCHIVE_DESTINATION_EXISTS/);assert.equal(fs.readFileSync(blocked+'-wal','utf8'),'preserve');assert.equal(fs.existsSync(blocked),false);
  const wrong=path.join(dir,'wrong.db');db=new DatabaseSync(wrong);db.close();db=null;await assert.rejects(()=>capture(wrong,key,id),/ARCHIVE_SCHEMA/);
  // Actual large SQLite fixture, never financial records: free pages also
  // occupy physical storage, and a snapshot over MAX must be refused.
  const large=path.join(dir,'large.db'),largeOut=path.join(dir,'large-restored.db');
  db=new DatabaseSync(large);
  for(const name of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
  db.exec('CREATE TABLE synthetic_padding(data BLOB);INSERT INTO synthetic_padding VALUES(zeroblob(27*1024*1024));');
  db.close();db=null;
  assert.equal(capacity(fs.statSync(large).size).status,'near_limit');
  const encrypted=await capture(large,key,id);
  restore(encrypted,largeOut,key,id);
  assert.equal(fs.statSync(largeOut).size,fs.statSync(large).size);
  db=new DatabaseSync(large);db.exec('INSERT INTO synthetic_padding VALUES(zeroblob(6*1024*1024));');db.close();db=null;
  assert.equal(capacity(fs.statSync(large).size).status,'exceeded');
  await assert.rejects(()=>capture(large,key,id),/ARCHIVE_FILE_LIMIT/);
  console.log('PASS: independent encrypted v3 snapshot, authenticated archive binding, corruption and key rejection, exclusive verified restore, source unchanged, near-limit restore and oversize rejection');
 }finally{db?.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
