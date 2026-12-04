'use strict';
// A single encrypted projection of the public market-only cache. The existing
// workflow is the sole publisher. A separately keyed, read-only consumer
// never needs the primary cache key or write permission.
const crypto=require('node:crypto'),zlib=require('node:zlib');
const {normalize,timestamp,createStore}=require('./market-store');
const {githubTransport}=require('./market-snapshot');
const MAX_ROWS=10000,MAX_PLAIN=16*1024*1024,MAX_PACKED=650000;
 // Diagnostics use the same bounds as the encoder, even before a projection
 // key is configured. Do not truncate observations to fit a transport limit.
function capacity(count,packedBytes=null){
 if(!Number.isSafeInteger(count)||count<0||packedBytes!==null&&(!Number.isSafeInteger(packedBytes)||packedBytes<0))throw Error('PROJECTION_CAPACITY_ARGUMENT');
 const ratio=Math.max(count/MAX_ROWS,packedBytes===null?0:packedBytes/MAX_PACKED);
 return {status:ratio>1?'exceeded':ratio>=0.8?'near_limit':'ok',
  rows:count,rowLimit:MAX_ROWS,remainingRows:Math.max(0,MAX_ROWS-count),
  packedBytes,packedLimit:MAX_PACKED,remainingPackedBytes:packedBytes===null?null:Math.max(0,MAX_PACKED-packedBytes)};
}
const AAD=Buffer.from('PORTAFOGLIO-MARKET-PROJECTION-V1','ascii');
const columns=['kind','series_key','period','source','value','unit','observed_at','fetched_at','quality','metadata_json'];
function key(hex){if(typeof hex!=='string'||!/^[a-f0-9]{64}$/i.test(hex))throw Error('PROJECTION_KEY_REQUIRED');return Buffer.from(hex,'hex');}
function projectionPath(hex){return 'projection/v1/'+crypto.createHmac('sha256',key(hex)).update(AAD).digest('hex')+'.enc';}
// An independently configured, authenticated publication floor survives a
// disposable Render cache. It does not remember later observations forever.
function checkpoint(value){
 if(typeof value!=='string')throw Error('PROJECTION_CHECKPOINT_REQUIRED');
 const parts=value.split('|');
 if(parts.length!==2||!/^[a-f0-9]{64}$/.test(parts[1]))throw Error('PROJECTION_CHECKPOINT_FORMAT');
 let publishedAt;try{publishedAt=timestamp(parts[0]);}catch{throw Error('PROJECTION_CHECKPOINT_FORMAT');}
 return {publishedAt,digest:parts[1]};
}
const bytesDigest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function checkpointValue(publishedAt,bytes){return timestamp(publishedAt)+'|'+bytesDigest(bytes);}
function rowIdentity(r){return JSON.stringify([r.kind,r.series_key,r.period,r.source]);}
function canonical(rows){
 if(!Array.isArray(rows)||!rows.length||rows.length>MAX_ROWS)throw Error('PROJECTION_ROW_LIMIT');
 const ids=new Set(),out=[];
 for(const r of rows){
  if(!r||Object.keys(r).length!==columns.length||columns.some(k=>!Object.hasOwn(r,k))||typeof r.metadata_json!=='string')throw Error('PROJECTION_ROW_FIELDS');
  const metadata=JSON.parse(r.metadata_json);
  if(metadata==null||typeof metadata!=='object'||Array.isArray(metadata))throw Error('PROJECTION_METADATA');
  // The only input is the dedicated market-only observation table. Never
  // accept user database rows, accounts or arbitrary extra columns.
  const n=normalize({...r,metadata}),id=rowIdentity(n);
  if(ids.has(id))throw Error('PROJECTION_DUPLICATE');ids.add(id);out.push(n);
 }
 return out.sort((a,b)=>{const x=rowIdentity(a),y=rowIdentity(b);return x<y?-1:x>y?1:0;});
}
function seal(rows,hex,at){
 const clean=canonical(rows),publishedAt=timestamp(at);
 if(clean.some(r=>r.fetched_at>publishedAt))throw Error('PROJECTION_FUTURE_ROW');
 const plain=Buffer.from(JSON.stringify({version:1,publishedAt,rows:clean}),'utf8');
 if(plain.length>MAX_PLAIN)throw Error('PROJECTION_SIZE');
 const packed=zlib.gzipSync(plain,{level:6});
 if(packed.length>MAX_PACKED)throw Error('PROJECTION_PACKED_LIMIT');
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key(hex),iv);
 c.setAAD(AAD);
 const encrypted=Buffer.concat([c.update(packed),c.final()]);
 return Buffer.concat([iv,c.getAuthTag(),encrypted]);
}
function open(bytes,hex){
 if(!Buffer.isBuffer(bytes)||bytes.length<29||bytes.length>MAX_PACKED+28)throw Error('PROJECTION_SIZE');
 const d=crypto.createDecipheriv('aes-256-gcm',key(hex),bytes.subarray(0,12));
 d.setAAD(AAD);d.setAuthTag(bytes.subarray(12,28));
 let p;
 try{const packed=Buffer.concat([d.update(bytes.subarray(28)),d.final()]);p=JSON.parse(zlib.gunzipSync(packed,{maxOutputLength:MAX_PLAIN}).toString('utf8'));}
 catch{throw Error('PROJECTION_AUTHENTICATION');}
 if(p?.version!==1||Object.keys(p).length!==3)throw Error('PROJECTION_FORMAT');
 const publishedAt=timestamp(p.publishedAt),rows=canonical(p.rows);
 if(rows.some(r=>r.fetched_at>publishedAt))throw Error('PROJECTION_FUTURE_ROW');
 return {publishedAt,rows};
}
async function publish(db,remote,at){
 const {key:hex}=remote,transport=remote.transport??githubTransport({...remote,namespace:'projection'});
 const rows=db.prepare('SELECT * FROM market_observations ORDER BY kind,series_key,period,source LIMIT ?').all(MAX_ROWS+1);
 const bytes=seal(rows,hex,at),p=projectionPath(hex);
 await transport.verifyPrivate?.();
 const previous=await transport.read(p);
 if(previous){
  const old=open(previous.bytes,hex),next=open(bytes,hex);
  if(old.publishedAt>next.publishedAt)throw Error('PROJECTION_ROLLBACK');
  if(old.publishedAt===next.publishedAt){
   if(JSON.stringify(old.rows)!==JSON.stringify(next.rows))throw Error('PROJECTION_REVISION_CONFLICT');
   return {published:false,observations:rows.length,checkpoint:checkpointValue(old.publishedAt,previous.bytes),capacity:capacity(rows.length,previous.bytes.length-28)};
  }
 }
 await transport.write(p,bytes,previous?.sha);
 const observed=await transport.read(p);
 if(!observed||!Buffer.isBuffer(observed.bytes)||!observed.bytes.equals(bytes))throw Error('PROJECTION_READBACK_MISMATCH');
 return {published:true,observations:rows.length,bytes:bytes.length,checkpoint:checkpointValue(at,observed.bytes),capacity:capacity(rows.length,bytes.length-28)};
}
function createReader(db,remote,clock=()=>new Date().toISOString()){
 const {key:hex}=remote,transport=remote.transport??githubTransport({...remote,namespace:'projection',readOnly:true}),store=createStore(db);
 const floor=remote.checkpoint===undefined?null:checkpoint(remote.checkpoint);
 let last=null,busy=false;
 const watermark=remote.watermark;
 if(watermark&&(!floor||typeof watermark.read!=='function'||typeof watermark.compareAndAdvance!=='function'))throw Error('PROJECTION_WATERMARK_CONFIG');
 async function refresh(){
  await transport.verifyPrivate?.();
  const view=transport.snapshot?await transport.snapshot():transport;
  const r=await view.read(projectionPath(hex));
  if(!r)throw Error('PROJECTION_MISSING');
  const p=open(r.bytes,hex),now=timestamp(clock()),digest=bytesDigest(r.bytes);
  if(p.publishedAt>now)throw Error('PROJECTION_FUTURE');
  if(floor&&(p.publishedAt<floor.publishedAt||p.publishedAt===floor.publishedAt&&digest!==floor.digest))throw Error('PROJECTION_CHECKPOINT_ROLLBACK');
  if(last&&(p.publishedAt<last.publishedAt||p.publishedAt===last.publishedAt&&last.digest!==digest))throw Error('PROJECTION_ROLLBACK');
  if(watermark){
   // Independent trusted storage; CAS must be durable before any local
   // application. A failed local apply can retry the same accepted bytes.
   const current=await watermark.read(),saved=checkpoint(current);
   if(saved.publishedAt<floor.publishedAt||saved.publishedAt===floor.publishedAt&&saved.digest!==floor.digest)throw Error('PROJECTION_WATERMARK_BELOW_FLOOR');
   if(p.publishedAt<saved.publishedAt||p.publishedAt===saved.publishedAt&&digest!==saved.digest)throw Error('PROJECTION_WATERMARK_ROLLBACK');
   const next=checkpointValue(p.publishedAt,r.bytes);
   if(current!==next){
    if(await watermark.compareAndAdvance(current,next)!==true)throw Error('PROJECTION_WATERMARK_CONFLICT');
    if(await watermark.read()!==next)throw Error('PROJECTION_WATERMARK_READBACK');
   }
  }
  if(!last||last.digest!==digest){
   // Authenticate and validate the entire payload before applying any rows.
   // Preserve the last available observations if transport or validation fails.
   store.writeProjection(p.rows.map(({metadata_json,...fields})=>({...fields,metadata:JSON.parse(metadata_json)})));
   last={digest,publishedAt:p.publishedAt,observations:p.rows.length};
  }
  return {status:Date.parse(now)-Date.parse(last.publishedAt)>96*3600000?'partial':'ok',publishedAt:last.publishedAt,observations:last.observations,source:'workflow_projection',readOnly:true,checkpointBound:!!floor,watermarkBound:!!watermark};
 }
 async function cycle(){
  if(busy)return {status:'busy'};
  busy=true;try{return await refresh();}finally{busy=false;}
 }
 return {cycle};
}
module.exports={seal,open,publish,createReader,projectionPath,capacity,checkpoint};
