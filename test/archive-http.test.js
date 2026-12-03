'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict'),express=require('express');
const {DatabaseSync}=require('node:sqlite'),{capture}=require('../lib/archive-snapshot'),{start}=require('../lib/archive-durable'),{createRouter}=require('../lib/custody-api');
const rev=n=>n.toString(16).padStart(40,'0');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'durable-http-')),src=path.join(dir,'seed.db'),key=crypto.randomBytes(32).toString('hex'),id='synthetic';
 let db,session,server;
 try{
  db=new DatabaseSync(src);
  for(const name of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
  db.close();db=null;
  let bytes=await capture(src,key,id),revision=rev(1),seq=1,publishes=0,mode='ok',release,entered;
  const transport={async read(){return {bytes,revision};},async publish(next,expected){
   assert.equal(expected,revision);publishes++;
   if(mode==='blocked')await new Promise(r=>{release=r;entered();});
   bytes=next;revision=rev(++seq);
   if(mode==='lost')throw Error('LOST_ACK');
   return {revision};
  }};
  session=await start({transport,hex:key,id,tempRoot:dir});
  const app=express();server=await new Promise(r=>{const x=app.listen(0,'127.0.0.1',()=>r(x));});
  const port=server.address().port,origin='http://localhost:'+port;
  app.use('/api/v3',createRouter({durable:session,origin,session:req=>req.get('cookie')==='synthetic=1'?{actor:'passkey:'+'a'.repeat(64)}:null,clock:()=> '2026-12-01T10:00:00Z'}));
  function request(url,body,auth=true){
   const data=body==null?null:JSON.stringify(body);
   return new Promise((resolve,reject)=>{
    const req=require('node:http').request({hostname:'127.0.0.1',port,path:'/api/v3'+url,method:data?'POST':'GET',headers:{Host:'localhost:'+port,...(auth?{Cookie:'synthetic=1'}:{}),...(data?{Origin:origin,'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{})}},res=>{
     let text='';res.setEncoding('utf8');res.on('data',x=>text+=x);res.on('end',()=>{try{resolve({status:res.statusCode,value:JSON.parse(text)});}catch(e){reject(e);}});
    });
    req.setTimeout(15000,()=>req.destroy(Error('HTTP_TEST_TIMEOUT')));req.on('error',reject);req.end(data);
   });
  }
  assert.equal((await request('/status',null,false)).status,401);
  const status=await request('/status');assert.equal(status.value.capabilities.durable,true);
  assert.deepEqual(status.value.archiveCapacity,session.state().capacity);
  assert.equal(status.value.archiveCapacity.status,'ok');
  const fields={ticker:'SYN',name:'Synthetic',isin_held:'IE00B4L5Y983',instrument_type:'ETF',quotation:'Unità',currency:'EUR'};
  const body={plan:{fields},confirm:true};
  assert.equal((await request('/instruments',{...body,confirm:false})).status,400);assert.equal(publishes,0);
  mode='blocked';const inFlight=new Promise(r=>entered=r);let finished=false;
  const save=request('/instruments',body).then(r=>{finished=true;return r;});await Promise.race([inFlight,save.then(r=>{throw Error('Save returned before remote publication: '+r.status);})]);
  assert.equal(finished,false);assert.equal((await request('/instruments')).status,503);
  release();const saved=await save;assert.equal(saved.status,200,JSON.stringify(saved.value));assert.equal(publishes,1);
  assert.equal(await session.read(db=>db.prepare('SELECT count(*) n FROM instruments').get().n),1);
  // A writable preview must not publish the temporary candidate.
  await session.preview(db=>{db.exec("DELETE FROM instruments");});assert.equal(publishes,1);assert.equal(await session.read(db=>db.prepare('SELECT count(*) n FROM instruments').get().n),1);
  mode='lost';const failed=await request('/instruments',{plan:{fields:{...fields,ticker:'SYN2',isin_held:'IE00B3RBWM25'}},confirm:true});
  assert.equal(failed.status,503);assert.match(failed.value.errore,/sospeso/);assert.equal((await request('/instruments')).status,503);
  assert.equal(session.state().status,'recovery_required');
  session.close();session=await start({transport,hex:key,id,tempRoot:dir});
  assert.equal(await session.read(db=>db.prepare('SELECT count(*) n FROM instruments').get().n),2);
  console.log('PASS: authenticated local v3 durable HTTP write acknowledgement only after remote save, preview isolation, ambiguity suspension and restart restore');
 }finally{if(server)await new Promise(r=>server.close(r));db?.close();session?.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
