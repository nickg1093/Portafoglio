'use strict';
const crypto=require('node:crypto');
const {date}=require('./market-store');
const MAX=650000,AAD='Portafoglio:market-cache:manifest:v1';
function secret(hex){if(typeof hex!=='string'||!/^[0-9a-f]{64}$/i.test(hex))throw Error('CACHE_KEY_REQUIRED');return Buffer.from(hex,'hex');}
function manifestPath(hex){return 'cache/v1/'+crypto.createHmac('sha256',secret(hex)).update(AAD).digest('hex')+'.enc';}
function identity(id){
 if(!id||!['price','fx','index','rebase','coefficient'].includes(id.kind)||typeof id.key!=='string'||!/^[A-Za-z0-9_.:%|/-]{1,180}$/.test(id.key))throw Error('MANIFEST_IDENTITY');
 const monthly=id.kind==='index',a=monthly?id.start+'-01':id.start,b=monthly?id.end+'-01':id.end;date(a);date(b);if(a>b)throw Error('MANIFEST_RANGE');
 return JSON.stringify([id.kind,id.key,id.start,id.end]);
}
function clean(ids){if(!Array.isArray(ids)||ids.length>3000)throw Error('MANIFEST_LIMIT');const map=new Map();for(const id of ids){const k=identity(id);map.set(k,{kind:id.kind,key:id.key,start:id.start,end:id.end});}return [...map.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,id])=>id);}
function encode(ids,hex){const data=Buffer.from(JSON.stringify({version:1,ids:clean(ids)}));if(data.length>MAX)throw Error('MANIFEST_LIMIT');const nonce=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',secret(hex),nonce);c.setAAD(Buffer.from(AAD));const enc=Buffer.concat([c.update(data),c.final()]);return Buffer.concat([nonce,c.getAuthTag(),enc]);}
function decode(bytes,hex){if(!Buffer.isBuffer(bytes)||bytes.length<28||bytes.length>MAX+28)throw Error('MANIFEST_LIMIT');const d=crypto.createDecipheriv('aes-256-gcm',secret(hex),bytes.subarray(0,12));d.setAAD(Buffer.from(AAD));d.setAuthTag(bytes.subarray(12,28));const p=JSON.parse(Buffer.concat([d.update(bytes.subarray(28)),d.final()]).toString('utf8'));if(p.version!==1)throw Error('MANIFEST_VERSION');return clean(p.ids);}
async function readManifest(transport,hex){const remote=await transport.read(manifestPath(hex));return {ids:remote?decode(remote.bytes,hex):[],sha:remote?.sha};}
async function register(transport,hex,ids){const old=await readManifest(transport,hex),merged=clean([...old.ids,...ids]);if(JSON.stringify(merged)!==JSON.stringify(old.ids)){const sha=await transport.write(manifestPath(hex),encode(merged,hex),old.sha);if(!sha)throw Error('MANIFEST_WRITE_FAILED');}return merged;}
module.exports={manifestPath,identity,clean,encode,decode,readManifest,register};
