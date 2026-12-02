'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{createTransport}=require('../lib/archive-remote');
const hex=n=>String(n).padStart(40,'0'),h=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const bytes=Buffer.concat([Buffer.from('PORTAFOGLIO-DB-AESGCM-V1\n'),crypto.randomBytes(180)]);
function fake(){
 let head=hex(1),privacy=true,patches=0,race=false,loseAck=false,corrupt=false;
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
  if(p==='/git/commits'&&opt.method==='POST'){assert.deepEqual(b.parents,[head]);const id=hex(counter++);commits.set(id,b.tree);if(race)head=hex(999);return json({sha:id});}
  if(p==='/git/refs/heads/main'&&opt.method==='PATCH'){assert.equal(b.force,false);patches++;head=b.sha;if(loseAck)throw Error('NETWORK');return json({object:{sha:head}});}
  throw Error('unexpected request '+p);
 }
 return {fetchImpl,get head(){return head},get patches(){return patches},set privacy(v){privacy=v},set race(v){race=v},set loseAck(v){loseAck=v},set corrupt(v){corrupt=v}};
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
 assert.throws(()=>createTransport({repo:'nickg1093/Portafoglio-cache',token:'x'}),/DEDICATED_REPO_REQUIRED/);
 console.log('PASS: encrypted archive remote publication, private repository verification, conflict rejection, no force push, readback and ambiguous acknowledgement');
})().catch(e=>{console.error(e);process.exitCode=1;});
