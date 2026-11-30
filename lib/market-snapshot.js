'use strict';
// A cache shard is bounded, encrypted and authenticated; only market rows are
// exported. Private ledger/checkpoints, tokens and account data never enter it.
const crypto=require('node:crypto');
const {normalize}=require('./market-store');
const MAX=650000;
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
function githubTransport({repo,token,fetchImpl=fetch}){
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)||!token||repo.toLowerCase()==='nickg1093/portafoglio')throw Error('DEDICATED_PRIVATE_CACHE_REPO_REQUIRED');
 let verified=false;
 async function verifyPrivate(){const r=await fetchImpl('https://api.github.com/repos/'+repo,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});if(!r.ok||Number(r.headers.get('content-length'))>100000)throw Error('CACHE_REPO_CHECK');const j=await r.json();if(j.private!==true||j.full_name?.toLowerCase()!==repo.toLowerCase()||j.default_branch!=='main')throw Error('CACHE_PRIVATE_MAIN_REQUIRED');verified=true;}
 async function request(path,method,body){if(!/^cache\/v1\/[a-f0-9]{64}\.enc$/.test(path))throw Error('SHARD_PATH');if(!verified)await verifyPrivate();
 const res=await fetchImpl('https://api.github.com/repos/'+repo+'/contents/'+path+(method==='GET'?'?ref=main':''),{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},...(body?{body:JSON.stringify(body)}:{})});
 if(method==='GET'&&res.status===404)return null;if(!res.ok)throw Error('CACHE_HTTP_'+res.status);
 const reader=res.body.getReader(),chunks=[];let n=0;try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.length;if(n>1500000)throw Error('CACHE_RESPONSE_LIMIT');chunks.push(Buffer.from(x.value));}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}}
 return {verifyPrivate,async read(path){const r=await request(path,'GET');if(!r)return null;if(r.encoding!=='base64'||!r.content||!r.sha)throw Error('CACHE_RESPONSE_FORMAT');return {sha:r.sha,bytes:Buffer.from(r.content,'base64')};},async write(path,bytes,expectedSha){const r=await request(path,'PUT',{message:'Update encrypted market cache',content:bytes.toString('base64'),branch:'main',...(expectedSha?{sha:expectedSha}:{})});return r.content?.sha??null;}};
}
// Compare-and-swap; merge the remote valid shard before publishing, do not erase
// observations saved by a previous process. Conflict means retry next cycle.
async function syncShard(store,transport,id,hex,{publish=false}={}){
 const path=pathFor(id,hex),remote=await transport.read(path);
 if(remote)store.write(openShard(id,remote.bytes,hex));
 if(!publish)return {restored:!!remote};
 const rows=store.shard(id.kind,id.key,id.start,id.end);
 if(rows.length>500)throw Error('SHARD_LIMIT');
 // Avoid empty snapshots and no-op commits.
 if(!rows.length)return {restored:!!remote,published:false};
 if(remote){const previous=openShard(id,remote.bytes,hex).map(r=>{const {metadata,...x}=r;return x;});if(JSON.stringify(previous)===JSON.stringify(rows))return {restored:true,published:false};}
 const sha=await transport.write(path,seal(id,rows,hex),remote?.sha);return {restored:!!remote,published:!!sha};
}
module.exports={pathFor,seal,openShard,githubTransport,syncShard};
