'use strict';
// Local operator path for authorized public market data only. No portfolio DB.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {createStore,positive}=require('../lib/market-store');
const {parseAuthorizedHistory}=require('../lib/market-history-import');
const {publicListings}=require('../lib/market-public-listings');
const {createPersistence}=require('../lib/market-persistence');
const {githubTransport}=require('../lib/market-snapshot');
const ROOT=path.resolve(__dirname,'..'),MAX_FILE=2000000;
const HEADER='ISIN,VENUE,CURRENCY,QUOTATION,PRICE_TYPE,DATE,PRICE';
const digest=text=>crypto.createHash('sha256').update(text).digest('hex');
function prepare(text,isin,sourceRef,now){
 if(typeof text!=='string'||Buffer.byteLength(text)>MAX_FILE||text.split(/\r?\n/,1)[0].replace(/^\uFEFF/,'')!==HEADER)throw Error('PUBLIC_HISTORY_CSV_REQUIRED');
 const specs=publicListings().filter(s=>s.isin===isin);if(specs.length!==1)throw Error('PUBLIC_LISTING_REQUIRED');
 let url;try{url=new URL(sourceRef);}catch{throw Error('PUBLIC_SOURCE_URL_REQUIRED');}
 if(typeof sourceRef!=='string'||sourceRef.length>200||url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash)throw Error('PUBLIC_SOURCE_URL_REQUIRED');
 const rows=parseAuthorizedHistory(text,specs[0],{now,source:'AUTHORIZED_HISTORY',sourceRef,adjustment:'raw',confirmed:true});
 const sha256=digest(text),approval=digest(JSON.stringify([1,isin,sourceRef,sha256]));
 return {rows,summary:{isin,sourceRef,sha256,approval,observations:rows.length,start:rows[0].period,end:rows.at(-1).period}};
}
function db(){const d=new DatabaseSync(':memory:');try{for(const f of ['001_initial.sql','002_market_data.sql'])d.exec(fs.readFileSync(path.join(ROOT,'db/migrations',f),'utf8'));return d;}catch(e){d.close();throw e;}}
const identity=r=>JSON.stringify([r.series_key,r.period]);
function rawClose(r){const m=typeof r.metadata_json==='string'?JSON.parse(r.metadata_json):r.metadata;return m?.splitAdjustment==='raw'&&['close','officialClose'].includes(m.priceType);}
// Do not silently replace any already verified raw close, including one
// published by another source. Re-check remote rows immediately before merge.
function assertCompatible(rows,expected){for(const r of rows){const wanted=expected.get(identity(r));if(!wanted||r.kind!=='price'||r.quality!=='verified')continue;
 if((rawClose(r)||r.source===wanted.source)&&(!rawClose(r)||r.unit!==wanted.unit||positive(r.value)!==positive(wanted.value)))throw Error('HISTORY_VERIFIED_CONFLICT');
}}
function matching(store,r){return store.exact(r.kind,r.series_key,r.period).some(x=>x.source===r.source&&x.quality==='verified'&&rawClose(x)&&x.unit===r.unit&&positive(x.value)===positive(r.value));}
async function publish(plan,{transport,key}){
 const expected=new Map(plan.rows.map(r=>[identity(r),r])),a=db(),b=db();
 try{
  const store=createStore(a),p=createPersistence(store,transport,key,{validateRemote:rows=>assertCompatible(rows,expected)});
  const initial=await p.restore();if(initial.missing.length)throw Error('CACHE_RESTORE_MISSING_SHARDS');
  for(const r of plan.rows)assertCompatible(store.exact(r.kind,r.series_key,r.period),expected);
  const fresh=plan.rows.filter(r=>!matching(store,r));
  p.store.writeAuthorizedHistory(fresh);
  // The cache commits shards separately, not as one remote transaction.
  // Any uncertain write stops the operation. Never report success on a partial batch.
  let batches=0;
  while(p.pendingCount()){
   if(++batches>250)throw Error('CACHE_IMPORT_BATCH_LIMIT');
   const result=await p.persist();
   if(!result.results.length||result.results.some(x=>x.status!=='ok'))throw Error('CACHE_IMPORT_REMOTE_RECHECK_REQUIRED');
  }
  const check=createStore(b),restored=await createPersistence(check,transport,key).restore();
  if(restored.missing.length)throw Error('CACHE_IMPORT_REMOTE_RECHECK_REQUIRED');
  for(const r of plan.rows){assertCompatible(check.exact(r.kind,r.series_key,r.period),expected);if(!matching(check,r))throw Error('CACHE_IMPORT_READBACK_MISMATCH');}
  return {...plan.summary,status:'verified_readback',newObservations:fresh.length,alreadyPresent:plan.rows.length-fresh.length,restoredShards:restored.restored,projectionPublished:false};
 }finally{a.close();b.close();}
}
function readPrivate(file){
 const stat=fs.lstatSync(file),p=fs.realpathSync(file);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||p===ROOT||p.startsWith(ROOT+path.sep)||stat.size>MAX_FILE)throw Error('PRIVATE_FILE_REQUIRED');
 const data=fs.readFileSync(p);if(data.length>MAX_FILE)throw Error('PAYLOAD_LIMIT');
 return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);
}
async function main(args){
 if(process.env.RENDER||process.env.GITHUB_ACTIONS)throw Error('LOCAL_ONLY');
 const [cmd,isin,file,sourceRef,approval,confirmation,...extra]=args;
 if(!['preview','publish'].includes(cmd)||!isin||!file||!sourceRef||extra.length||cmd==='preview'&&(approval!==undefined||confirmation!==undefined)||cmd==='publish'&&(!/^[a-f0-9]{64}$/.test(approval??'')||confirmation!=='--confirm-authorized-market-data'))throw Error('ARGUMENTS');
 const plan=prepare(readPrivate(file),isin,sourceRef,new Date().toISOString());
 if(cmd==='preview')return {...plan.summary,status:'preview',remotePublished:false};
 if(plan.summary.approval!==approval)throw Error('APPROVAL_MISMATCH');
 const {MARKET_CACHE_REPO:repo,MARKET_CACHE_TOKEN:token,MARKET_CACHE_KEY:key}=process.env;
 if(typeof repo!=='string'||!/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)-cache$/i.test(repo)||!token||!(/^[a-f0-9]{64}$/i.test(key??'')))throw Error('DEDICATED_CACHE_SECRETS_REQUIRED');
 return publish(plan,{transport:githubTransport({repo,token}),key});
}
if(require.main===module)main(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(/^[A-Z_0-9]+$/.test(e?.message??'')?e.message:'CACHE_IMPORT_FAILED');process.exitCode=1;});
module.exports={prepare,publish};
