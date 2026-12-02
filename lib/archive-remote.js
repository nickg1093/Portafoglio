'use strict';
// Dedicated private repository, encrypted bytes only. No automatic initialization
// or force push. Every publication is based on one observed main commit.
const crypto=require('node:crypto'),{MAX}=require('./archive-snapshot');
const FILE='archive.enc',LIMIT=MAX+128,JSON_LIMIT=512*1024;
const hash=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
function sha(v){if(typeof v!=='string'||!/^[a-f0-9]{40}$/.test(v))throw Error('ARCHIVE_REMOTE_SHA');return v;}
async function bounded(response,max){
 if(Number(response.headers.get('content-length'))>max)throw Error('ARCHIVE_REMOTE_LIMIT');
 const reader=response.body?.getReader();if(!reader)throw Error('ARCHIVE_REMOTE_RESPONSE');
 const chunks=[];let total=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max)throw Error('ARCHIVE_REMOTE_LIMIT');chunks.push(Buffer.from(value));}return Buffer.concat(chunks,total);}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function createTransport({repo,token,fetchImpl=fetch,readOnly=false}){
 if(typeof readOnly!=='boolean')throw Error('ARCHIVE_REMOTE_MODE');
 if(typeof repo!=='string'||!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)||['nickg1093/portafoglio','nickg1093/portafoglio-cache'].includes(repo.toLowerCase())||typeof token!=='string'||!token.trim())throw Error('ARCHIVE_DEDICATED_REPO_REQUIRED');
 const base='https://api.github.com/repos/'+repo;
 async function req(p,{method='GET',body,raw=false}={}){
  const res=await fetchImpl(base+p,{method,redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+token,Accept:raw?'application/vnd.github.raw+json':'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},...(body?{body:JSON.stringify(body)}:{})});
  if(!res.ok){await res.body?.cancel().catch(()=>{});throw Error('ARCHIVE_REMOTE_HTTP_'+res.status);}
  const data=await bounded(res,raw?LIMIT:JSON_LIMIT);return raw?data:JSON.parse(data.toString('utf8'));
 }
 async function verifyPrivate(){
  const r=await req('');
  if(r.private!==true||r.full_name?.toLowerCase()!==repo.toLowerCase()||r.default_branch!=='main'||r.archived||r.disabled)throw Error('ARCHIVE_PRIVATE_MAIN_REQUIRED');
 }
 async function head(){const r=await req('/git/ref/heads/main');if(r.ref!=='refs/heads/main'||r.object?.type!=='commit')throw Error('ARCHIVE_REMOTE_REF');return sha(r.object.sha);}
 async function treeAt(commit){
  const c=await req('/git/commits/'+sha(commit)),tree=sha(c.tree?.sha);
  if(c.sha!==commit)throw Error('ARCHIVE_REMOTE_COMMIT');
  const t=await req('/git/trees/'+tree);if(t.sha!==tree||t.truncated||!Array.isArray(t.tree))throw Error('ARCHIVE_REMOTE_TREE');
  // Dedicated repository may contain only an initial README and the archive.
  if(t.tree.some(x=>!['README.md',FILE].includes(x.path)||x.type!=='blob'||x.mode!=='100644'))throw Error('ARCHIVE_REMOTE_NOT_DEDICATED');
  const f=t.tree.filter(x=>x.path===FILE);if(f.length>1)throw Error('ARCHIVE_REMOTE_TREE');
  if(f[0]&&(!Number.isSafeInteger(f[0].size)||f[0].size<100||f[0].size>LIMIT))throw Error('ARCHIVE_REMOTE_LIMIT');
  return {tree,blob:f[0]?sha(f[0].sha):null};
 }
 async function readAt(commit){
  const {blob}=await treeAt(commit);
  if(!blob)return {revision:commit,bytes:null};
  const bytes=await req('/git/blobs/'+blob,{raw:true});if(hash(bytes)!==blob)throw Error('ARCHIVE_REMOTE_BLOB_MISMATCH');
  return {revision:commit,bytes};
 }
 async function read(){await verifyPrivate();return readAt(await head());}
 async function readRevision(revision){await verifyPrivate();return readAt(sha(revision));}
 async function publish(bytes,expected){
  if(readOnly)throw Error('ARCHIVE_REMOTE_READ_ONLY');
  sha(expected);if(!Buffer.isBuffer(bytes)||bytes.length<100||bytes.length>LIMIT||!bytes.subarray(0,Buffer.byteLength('PORTAFOGLIO-DB-AESGCM-V1\n')).equals(Buffer.from('PORTAFOGLIO-DB-AESGCM-V1\n')))throw Error('ARCHIVE_ENCRYPTED_BYTES_REQUIRED');
  await verifyPrivate();
  if(await head()!==expected)throw Error('ARCHIVE_REMOTE_CONFLICT');
  const {tree}=await treeAt(expected);
  const blob=sha((await req('/git/blobs',{method:'POST',body:{encoding:'base64',content:bytes.toString('base64')}})).sha);
  if(blob!==hash(bytes))throw Error('ARCHIVE_REMOTE_BLOB_MISMATCH');
  const nextTree=sha((await req('/git/trees',{method:'POST',body:{base_tree:tree,tree:[{path:FILE,mode:'100644',type:'blob',sha:blob}]}})).sha);
  const next=sha((await req('/git/commits',{method:'POST',body:{message:'Persist encrypted archive',tree:nextTree,parents:[expected]}})).sha);
  // A non-fast-forward rejection prevents concurrent writers from replacing
  // a newer main. No retry with a new parent and no force update.
  if(await head()!==expected)throw Error('ARCHIVE_REMOTE_CONFLICT');
  try{const ref=await req('/git/refs/heads/main',{method:'PATCH',body:{sha:next,force:false}});if(ref.object?.sha!==next)throw Error('ARCHIVE_REMOTE_UNCERTAIN');}
  catch{throw Error('ARCHIVE_REMOTE_UNCERTAIN');}
  // A successful HTTP response alone is not durable acknowledgement.
  try{
   if(await head()!==next)throw Error('ARCHIVE_REMOTE_UNCERTAIN');
   const verified=await readAt(next);
   if(!verified.bytes?.equals(bytes))throw Error('ARCHIVE_REMOTE_UNCERTAIN');
   return {revision:next};
  }catch{throw Error('ARCHIVE_REMOTE_UNCERTAIN');}
 }
 return {read,readRevision,publish};
}
module.exports={createTransport};
