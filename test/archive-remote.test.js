'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{createTransport}=require('../lib/archive-remote');
const hex=n=>String(n).padStart(40,'0'),h=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const bytes=Buffer.concat([Buffer.from('PORTAFOGLIO-DB-AESGCM-V1\n'),crypto.randomBytes(180)]);
function fake(){
 let head=hex(1),privacy=true,patches=0,race=false,loseAck=false,corrupt=false,patchGate=null,patchAttempts=0;
 const parents=new Map();
 const commits=new Map([[head,hex(2)]]),trees=new Map([[hex(2),[]]]),blobs=new Map();
 let counter=3;
 const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json'}});
 async function fetchImpl(url,opt){
  assert.equal(new URL(url).hostname,'api.github.com');assert.equal(opt.redirect,'error');
  const p=new URL(url).pathname.replace('/repos/owner/archive',''),b=opt.body?JSON.parse(opt.body):null;
  if(p==='')return json({private:privacy,full_name:'owner/archive',default_branch:'main'});
  if(p==='/git/ref/heads/main')return json({ref:'refs/heads/main',object:{type:'commit',sha:head}});
  if(p.startsWith('/git/commits/')&&opt.method==='GET'){const id=p.split('/').at(-1);return json({sha:id,tree:{sha:commits.get(id)}});}
  if(p.startsWith('/git/trees/')&&opt.method==='GET'){const id=p.split('/').at(-1);return json({sha:id,truncated:false,tree:trees.get(id)});}
  if(p==='/git/blobs'&&opt.method==='POST'){const data=Buffer.from(b.content,'base64'),id=h(data);blobs.set(id,data);return json({sha:id});}
  if(p.startsWith('/git/blobs/')&&opt.method==='GET'){const data=blobs.get(p.split('/').at(-1));return new Response(corrupt?Buffer.concat([data,Buffer.from('x')]):data);}
  if(p==='/git/trees'&&opt.method==='POST'){assert.ok(trees.has(b.base_tree));const id=hex(counter++);trees.set(id,b.tree.map(x=>({...x,size:blobs.get(x.sha).length})));return json({sha:id});}
  if(p==='/git/commits'&&opt.method==='POST'){assert.deepEqual(b.parents,[head]);const id=hex(counter++);commits.set(id,b.tree);parents.set(id,b.parents[0]);if(race)head=hex(999);return json({sha:id});}
  if(p==='/git/refs/heads/main'&&opt.method==='PATCH'){assert.equal(b.force,false);patchAttempts++;if(patchGate)await patchGate();if(parents.get(b.sha)!==head)return json({message:'Not a fast-forward'},422);patches++;head=b.sha;if(loseAck)throw Error('NETWORK');return json({object:{sha:head}});}
  throw Error('unexpected request '+p);
 }
 return {fetchImpl,get head(){return head},get patches(){return patches},get patchAttempts(){return patchAttempts},set patchGate(v){patchGate=v},set privacy(v){privacy=v},set race(v){race=v},set loseAck(v){loseAck=v},set corrupt(v){corrupt=v}};
}
async function nearLimit(){
 // Exercise the real transport codec, encrypted snapshot and coordinator
 // together, without a network or an actual GitHub archive. The synthetic
 // Git server runs in this same process, so RSS includes its allocations.
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 const {DatabaseSync}=require('node:sqlite'),{capture,capacity}=require('../lib/archive-snapshot'),{start}=require('../lib/archive-durable');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archive-remote-scale-')),seed=path.join(dir,'seed.db');
 const key=crypto.randomBytes(32).toString('hex'),id='synthetic-scale-v1',remote=fake();
 const transport=createTransport({repo:'owner/archive',token:'synthetic',fetchImpl:remote.fetchImpl});
 let db,session;const started=performance.now();
 try{
  db=new DatabaseSync(seed);
  for(const name of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
  db.exec('CREATE TABLE synthetic_padding(data BLOB);INSERT INTO synthetic_padding VALUES(zeroblob(27*1024*1024));');
  db.close();db=null;
  assert.equal(capacity(fs.statSync(seed).size).status,'near_limit');
  const initial=await transport.publish(await capture(seed,key,id),hex(1));
  session=await start({transport,hex:key,id,tempRoot:dir});
  assert.equal(session.state().revision,initial.revision);
  assert.equal(session.state().capacity.status,'near_limit');
  const at=performance.now();
  await session.mutate(db=>db.exec("INSERT INTO instruments(ticker,name,isin_held,instrument_type,quotation,currency) VALUES('SCALE','Synthetic scale','IE00B4L5Y983','ETF','Unità','EUR')"));
  const writeMs=Math.round(performance.now()-at),revision=session.state().revision;
  session.close();session=null;
  const restartAt=performance.now();
  session=await start({transport,hex:key,id,tempRoot:dir});
  assert.equal(session.state().revision,revision);
  assert.equal(await session.read(db=>db.prepare("SELECT count(*) n FROM instruments WHERE ticker='SCALE'").get().n),1);
  assert.equal(await session.read(db=>db.prepare('SELECT length(data) n FROM synthetic_padding').get().n),27*1024*1024);
  assert.equal(remote.patches,2);
  const peakRssMiB=Math.ceil(process.resourceUsage().maxRSS/1024);
  console.log('ARCHIVE SCALE '+JSON.stringify({bytes:session.state().capacity.bytes,writeMs,restartMs:Math.round(performance.now()-restartAt),totalMs:Math.round(performance.now()-started),peakRssMiB,includesMockServer:true}));
  // Linux CI maxRSS is in KiB. This is a conservative process-only gate,
  // not proof of total Render cgroup memory, network latency or storage.
  if(process.platform==='linux')assert.ok(peakRssMiB<512,'Archive near-limit transport exceeds 512 MiB process budget');
 }finally{db?.close();session?.close();fs.rmSync(dir,{recursive:true,force:true});}
}
(async()=>{
 const f=fake(),t=createTransport({repo:'owner/archive',token:'synthetic',fetchImpl:f.fetchImpl});
 assert.deepEqual(await t.read(),{revision:hex(1),bytes:null});
 const r=await t.publish(bytes,hex(1));assert.equal(r.revision,f.head);assert.deepEqual((await t.read()).bytes,bytes);
 assert.deepEqual(await t.readRevision(hex(1)),{revision:hex(1),bytes:null});
 const reader=createTransport({repo:'owner/archive',token:'synthetic-reader',readOnly:true,fetchImpl:f.fetchImpl});
 assert.deepEqual((await reader.readRevision(r.revision)).bytes,bytes);await assert.rejects(()=>reader.publish(bytes,r.revision),/READ_ONLY/);
 await assert.rejects(()=>t.publish(bytes,hex(1)),/CONFLICT/);assert.equal(f.patches,1);
 await assert.rejects(()=>t.publish(Buffer.alloc(200),f.head),/ENCRYPTED_BYTES_REQUIRED/);
 f.privacy=false;await assert.rejects(()=>t.read(),/PRIVATE_MAIN_REQUIRED/);f.privacy=true;
 f.race=true;await assert.rejects(()=>t.publish(bytes,r.revision),/CONFLICT/);assert.equal(f.patches,1);
 const g=fake(),u=createTransport({repo:'owner/archive',token:'synthetic',fetchImpl:g.fetchImpl});g.loseAck=true;
 await assert.rejects(()=>u.publish(bytes,hex(1)),/UNCERTAIN/);assert.deepEqual((await u.read()).bytes,bytes);
 const z=fake(),v=createTransport({repo:'owner/archive',token:'synthetic',fetchImpl:z.fetchImpl});z.corrupt=true;
 await assert.rejects(()=>v.publish(bytes,hex(1)),/UNCERTAIN/);
 // Both independent transports pass the final HEAD check, and arrive
 // at PATCH before either may advance main. Only the server-side non-fast-
 // forward protection can prevent a lost update at this boundary.
 const concurrent=fake(),first=createTransport({repo:'owner/archive',token:'writer-a',fetchImpl:concurrent.fetchImpl}),second=createTransport({repo:'owner/archive',token:'writer-b',fetchImpl:concurrent.fetchImpl});
 let arrivals=0,unblock;const gate=new Promise(r=>unblock=r);
 concurrent.patchGate=async()=>{if(++arrivals===2)unblock();await gate;};
 const other=Buffer.concat([Buffer.from('PORTAFOGLIO-DB-AESGCM-V1\n'),crypto.randomBytes(180)]);
 const outcomes=await Promise.allSettled([first.publish(bytes,hex(1)),second.publish(other,hex(1))]);
 assert.equal(arrivals,2);assert.equal(concurrent.patchAttempts,2);assert.equal(concurrent.patches,1);
 const winner=outcomes.findIndex(x=>x.status==='fulfilled'),loser=outcomes.find(x=>x.status==='rejected');
 assert.ok(winner>=0&&loser);assert.match(loser.reason.message,/ARCHIVE_REMOTE_UNCERTAIN/);
 const authoritative=await first.read();assert.equal(authoritative.revision,outcomes[winner].value.revision);
 assert.deepEqual(authoritative.bytes,[bytes,other][winner]);
 assert.throws(()=>createTransport({repo:'nickg1093/Portafoglio-cache',token:'x'}),/DEDICATED_REPO_REQUIRED/);
 console.log('PASS: encrypted archive remote publication, private repository verification, conflict rejection, no force push, readback and ambiguous acknowledgement');
 await nearLimit();
})().catch(e=>{console.error(e);process.exitCode=1;});
