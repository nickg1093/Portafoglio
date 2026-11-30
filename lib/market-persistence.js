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
function createPersistence(store,transport,hex,{restoreIds=[],maxWrites=12}={}){
 if(!Number.isInteger(maxWrites)||maxWrites<1||maxWrites>100)throw Error('CACHE_BATCH_LIMIT');
 const pending=new Map(),restored=new Set();let restoring=false,publishing=false;
 const key=x=>JSON.stringify([x.kind,x.key,x.start,x.end]);
 function mark(rows){for(const r of rows){const id=shardFor(r);pending.set(key(id),id);}}
 // Keep the original write API; only successfully committed rows become dirty.
 const tracked={...store,write(rows){const n=store.write(rows);mark(rows);return n;}};
 async function restore(){
  if(transport.verifyPrivate)await transport.verifyPrivate();
  if(restoring||publishing)throw Error('CACHE_BUSY');restoring=true;
  try{const remote=await readManifest(transport,hex),ids=clean([...remote.ids,...restoreIds]),missing=[];
   for(const id of ids){if(restored.has(key(id)))continue;const r=await syncShard(store,transport,id,hex);if(r.restored)restored.add(key(id));else missing.push(id);}
   return {restored:restored.size,missing};
  }finally{restoring=false;}
 }
 async function persist(){
  if(publishing||restoring)return {status:'busy',pending:pending.size,results:[]};publishing=true;
  const results=[];try{for(const [k,id] of pending){
   if(results.length>=maxWrites)break;
   // A conflict/failure leaves the shard pending for retry.
   try{await register(transport,hex,[id]);const r=await syncShard(store,transport,id,hex,{publish:true});if(pending.get(k)===id)pending.delete(k);restored.add(k);results.push({...r,status:'ok'});}
   catch(e){results.push({status:'failed',error:'CACHE_SYNC_FAILED'});break;}
  }
  return {pending:pending.size,results};}finally{publishing=false;}
 }
 return {store:tracked,restore,persist,mark,pendingCount:()=>pending.size,restoredCount:()=>restored.size};
}
module.exports={shardFor,createPersistence};
