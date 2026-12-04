'use strict';
// A cache shard is bounded, encrypted and authenticated; only market rows are
// exported. Private ledger/checkpoints, tokens and account data never enter it.
const crypto=require('node:crypto');
const {normalize}=require('./market-store');
const MAX=650000;
const ARMOR='PORTAFOGLIO-CACHE-AESGCM-V1\n';
function armor(bytes){if(!Buffer.isBuffer(bytes)||bytes.length<28||bytes.length>MAX+28)throw Error('CACHE_BYTES_LIMIT');return Buffer.from(ARMOR+bytes.toString('base64')+'\n','ascii');}
function unarmor(raw){const prefix=Buffer.from(ARMOR,'ascii');if(!raw.subarray(0,prefix.length).equals(prefix)){if(raw.length>MAX+28||raw.length<28)throw Error('CACHE_BYTES_LIMIT');return raw;}const body=raw.subarray(prefix.length).toString('ascii');if(!/^[A-Za-z0-9+/]+={0,2}\n$/.test(body))throw Error('CACHE_ARMOR_FORMAT');const encoded=body.slice(0,-1),decoded=Buffer.from(encoded,'base64');if(decoded.toString('base64')!==encoded||decoded.length<28||decoded.length>MAX+28)throw Error('CACHE_ARMOR_FORMAT');return decoded;}
function blobHash(raw){return crypto.createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex');}
const isGitSha=sha=>typeof sha==='string'&&/^[a-f0-9]{40}$/.test(sha);
function keyOf(hex){if(typeof hex!=='string'||!/^[0-9a-f]{64}$/i.test(hex))throw Error('CACHE_KEY_REQUIRED');return Buffer.from(hex,'hex');}
function identity({kind,key,start,end}){if(!['price','fx','index','rebase','coefficient'].includes(kind)||typeof key!=='string'||typeof start!=='string'||typeof end!=='string'||start>end)throw Error('SHARD_IDENTITY');return JSON.stringify([kind,key,start,end]);}
function pathFor(id,hex){return 'cache/v1/'+crypto.createHmac('sha256',keyOf(hex)).update(identity(id)).digest('hex')+'.enc';}
function seal(id,rows,hex){
 if(!Array.isArray(rows)||rows.length>500)throw Error('SHARD_LIMIT');const idText=identity(id);
 const clean=rows.map(r=>{const x=normalize({...r,metadata:typeof r.metadata_json==='string'?JSON.parse(r.metadata_json):r.metadata});if(x.kind!==id.kind||x.series_key!==id.key||x.period<id.start||x.period>id.end)throw Error('SHARD_ROW_MISMATCH');return x;});
 const payload=Buffer.from(JSON.stringify({version:1,id:idText,rows:clean}));if(payload.length>MAX)throw Error('SHARD_SIZE');
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',keyOf(hex),iv);c.setAAD(Buffer.from(idText));const enc=Buffer.concat([c.update(payload),c.final()]);return Buffer.concat([iv,c.getAuthTag(),enc]);
}
function openShard(id,bytes,hex){if(!Buffer.isBuffer(bytes)||bytes.length<28||bytes.length>MAX+28)throw Error('SHARD_SIZE');const idText=identity(id),d=crypto.createDecipheriv('aes-256-gcm',keyOf(hex),bytes.subarray(0,12));d.setAAD(Buffer.from(idText));d.setAuthTag(bytes.subarray(12,28));const p=JSON.parse(Buffer.concat([d.update(bytes.subarray(28)),d.final()]).toString('utf8'));if(p.version!==1||p.id!==idText||!Array.isArray(p.rows)||p.rows.length>500)throw Error('SHARD_FORMAT');return p.rows.map(r=>{const x=normalize({...r,metadata:JSON.parse(r.metadata_json)});if(x.kind!==id.kind||x.series_key!==id.key||x.period<id.start||x.period>id.end)throw Error('SHARD_ROW_MISMATCH');return {...x,metadata:JSON.parse(x.metadata_json)};});}
function githubTransport({repo,token,fetchImpl=fetch,writeDelayMs=1100,namespace='cache',readOnly=false}){
 if(!['cache','projection','watermark'].includes(namespace)||typeof readOnly!=='boolean')throw Error('CACHE_NAMESPACE');
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)||!token||repo.toLowerCase()==='nickg1093/portafoglio')throw Error('DEDICATED_PRIVATE_CACHE_REPO_REQUIRED');
 if(!Number.isInteger(writeDelayMs)||writeDelayMs<1000||writeDelayMs>10000)throw Error('CACHE_WRITE_DELAY');
 let verified=false,lastWrite=0;
 async function verifyPrivate(){const r=await fetchImpl('https://api.github.com/repos/'+repo,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});if(!r.ok||Number(r.headers.get('content-length'))>100000)throw Error('CACHE_REPO_CHECK');const j=await r.json();if(j.private!==true||j.full_name?.toLowerCase()!==repo.toLowerCase()||j.default_branch!=='main')throw Error('CACHE_PRIVATE_MAIN_REQUIRED');verified=true;}
 async function request(resource,method,body,{missing=false}={}){if(!verified)await verifyPrivate();
 const res=await fetchImpl('https://api.github.com/repos/'+repo+resource,{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28',...(method==='GET'?{'Cache-Control':'no-cache'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 if(missing&&res.status===404)return null;if(!res.ok)throw Error('CACHE_HTTP_'+res.status);
 const reader=res.body.getReader(),chunks=[];let n=0;try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.length;if(n>1600000)throw Error('CACHE_RESPONSE_LIMIT');chunks.push(Buffer.from(x.value));}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}}
 function content(path){if(typeof path!=='string'||!path.startsWith(namespace+'/v1/')||! /^[a-f0-9]{64}\.enc$/.test(path.slice(namespace.length+4)))throw Error('SHARD_PATH');return '/contents/'+path;}
 async function readAt(path,ref){const r=await request(content(path)+'?ref='+ref,'GET',undefined,{missing:true});if(!r)return null;if(r.encoding!=='base64'||typeof r.content!=='string'||!r.sha)throw Error('CACHE_RESPONSE_FORMAT');const encoded=r.content.replace(/\s/g,''),raw=Buffer.from(encoded,'base64');if(raw.toString('base64')!==encoded||typeof r.size==='number'&&r.size!==raw.length)throw Error('CACHE_CONTENT_SIZE_MISMATCH');if(blobHash(raw)!==r.sha)throw Error('CACHE_GIT_BLOB_HASH_MISMATCH');return {sha:r.sha,bytes:unarmor(raw)};}
 return {verifyPrivate,read:path=>readAt(path,'main'),async snapshot(){
  const head=await request('/git/ref/heads/main','GET');
  const revision=head.object?.sha;
  if(head.ref!=='refs/heads/main'||head.object?.type!=='commit'||!isGitSha(revision))throw Error('CACHE_REF_MISMATCH');
  return {read:path=>readAt(path,revision)};
 },async write(path,bytes,expectedSha){
  if(readOnly)throw Error('CACHE_READ_ONLY');
  const raw=armor(bytes),delay=lastWrite+writeDelayMs-Date.now();
  if(delay>0)await new Promise(r=>setTimeout(r,delay));lastWrite=Date.now();
  const r=await request(content(path),'PUT',{message:'Update encrypted market cache',content:raw.toString('base64'),branch:'main',...(expectedSha?{sha:expectedSha}:{})});
  const sha=r.content?.sha,revision=r.commit?.sha;
  if(sha!==blobHash(raw)||!isGitSha(revision))throw Error('CACHE_WRITE_SHA_MISMATCH');
  // Verify the exact commit returned by GitHub. A read of the moving branch
  // can still see the previous version or a concurrent writer's later update.
  const check=await readAt(path,revision);
  if(!check||check.sha!==sha||!check.bytes.equals(bytes))throw Error('CACHE_WRITE_READBACK_MISMATCH');
  return sha;
 }};
}
// Compare-and-swap; merge the remote valid shard before publishing, do not erase
// observations saved by a previous process. Conflict means retry next cycle.
async function syncShard(store,transport,id,hex,{publish=false,validateRemote=undefined}={}){
 const path=pathFor(id,hex),remote=await transport.read(path);
 if(remote){const previous=openShard(id,remote.bytes,hex);if(publish&&validateRemote)validateRemote(previous,id);store.write(previous);}
 if(!publish)return {restored:!!remote};
 const rows=store.shard(id.kind,id.key,id.start,id.end);
 if(rows.length>500)throw Error('SHARD_LIMIT');
 // Avoid empty snapshots and no-op commits.
 if(!rows.length)return {restored:!!remote,published:false};
 if(remote){const previous=openShard(id,remote.bytes,hex).map(r=>{const {metadata,...x}=r;return x;});const comparable=list=>list.map(({fetched_at,...r})=>r);if(JSON.stringify(comparable(previous))===JSON.stringify(comparable(rows)))return {restored:true,published:false};}
 const sha=await transport.write(path,seal(id,rows,hex),remote?.sha);return {restored:!!remote,published:!!sha};
}
module.exports={pathFor,seal,openShard,githubTransport,syncShard,armor,unarmor,blobHash};
