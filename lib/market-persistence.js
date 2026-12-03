'use strict';
const {syncShard}=require('./market-snapshot');
const {readManifest,register,clean}=require('./market-manifest');
// Shard identities are explicit, bounded and stable across restarts.
// Use a calendar month for daily series and a calendar year for monthly series.
function shardFor(row){
 if(row.kind==='index'){const year=row.period.slice(0,4);return {kind:row.kind,key:row.series_key,start:year+'-01',end:year+'-12'};}
 const [y,m]=row.period.split('-').map(Number),prefix=row.period.slice(0,7);
 return {kind:row.kind,key:row.series_key,start:prefix+'-01',end:prefix+'-'+String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0')};
}
function safeCode(e){return /^[A-Z_0-9]{3,80}$/.test(e?.message??'')?e.message:'CACHE_SYNC_FAILED';}
function createPersistence(store,transport,hex,{restoreIds=[],maxWrites=12,validateRemote=undefined}={}){
 if(!Number.isInteger(maxWrites)||maxWrites<1||maxWrites>100)throw Error('CACHE_BATCH_LIMIT');
 const pending=new Map(),restored=new Set();let restoring=false,publishing=false,restoreBlocked=false;
 const key=x=>JSON.stringify([x.kind,x.key,x.start,x.end]);
 function mark(rows){for(const r of rows){const id=shardFor(r);pending.set(key(id),id);}}
 // Keep the original write API; only successfully committed rows become dirty.
 const tracked={...store,write(rows){const n=store.write(rows);if(n>0)mark(rows);return n;},
  writeAuthorizedHistory(rows){const n=store.writeAuthorizedHistory(rows);if(n>0)mark(rows);return n;}};
 async function restore(){
  if(restoring||publishing)throw Error('CACHE_BUSY');restoring=true;restoreBlocked=true;
  try{
   if(transport.verifyPrivate)await transport.verifyPrivate();
   // Every retry checks the entire manifest at one pinned revision. Never
   // mix the fact that a shard was present on a previous read with this one.
   restored.clear();
   const source=transport.snapshot?await transport.snapshot():transport;
   const remote=await readManifest(source,hex),ids=clean([...remote.ids,...restoreIds]),missing=[];
   for(const id of ids){if(restored.has(key(id)))continue;const r=await syncShard(store,source,id,hex);if(r.restored)restored.add(key(id));else missing.push(id);}
   restoreBlocked=missing.length>0;
   return {restored:restored.size,missing};
  }finally{restoring=false;}
 }
 async function persist(){
  if(publishing||restoring)return {status:'busy',pending:pending.size,results:[]};
  // A registered but absent/corrupt shard can contain lost historical
  // observations. Do not rebuild it from an incomplete current batch.
  if(restoreBlocked)return {status:'blocked',pending:pending.size,results:[{status:'failed',error:'CACHE_RESTORE_INCOMPLETE'}]};
  publishing=true;
  const results=[];try{
   const batch=[...pending].slice(0,maxWrites);
   if(batch.length){
    // One manifest update per batch, not one commit per observation shard.
    // Register before writing so an interruption is detectable on restoration.
    try{await register(transport,hex,batch.map(([,id])=>id));}
    catch(e){return {pending:pending.size,results:[{status:'failed',error:safeCode(e)}]};}
   }
   for(const [k,id] of batch){
    try{const r=await syncShard(store,transport,id,hex,{publish:true,validateRemote});if(pending.get(k)===id)pending.delete(k);restored.add(k);results.push({...r,status:'ok'});}
    catch(e){results.push({status:'failed',error:safeCode(e)});break;}
   }
   return {pending:pending.size,results};
  }finally{publishing=false;}
 }
 return {store:tracked,restore,persist,mark,pendingCount:()=>pending.size,restoredCount:()=>restored.size};
}
module.exports={shardFor,createPersistence};
