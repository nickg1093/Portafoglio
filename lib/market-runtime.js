'use strict';
const {createStore}=require('./market-store');
const {tasksFor,initializeReferenceData,instrumentsFromDatabase}=require('./market-pipeline');
const {createSync}=require('./market-sync');
const {createPersistence}=require('./market-persistence');
const {githubTransport}=require('./market-snapshot');
// The application/CLI supplies an already migrated SQLite connection.
// The cache uses the same validated acquisition path regardless of caller.
function createMarketRuntime(db,{config={},remote=null,clock=()=>new Date().toISOString()}={}){
 const local=createStore(db);
 const persistence=remote?createPersistence(local,remote.transport??githubTransport(remote),remote.key,{restoreIds:remote.restoreIds??[],maxWrites:remote.maxWrites??12}):null;
 const store=persistence?.store??local,sync=createSync(store,{clock});
 let ready=false,busy=false,restoreReport=null;
 async function initialize(){
  if(ready)return;
  if(persistence)restoreReport=await persistence.restore();
  // Seed is idempotent and can always be rebuilt. Do not mark the embedded
  // public seed dirty on every restart; refresh observations go through tracked store.
  initializeReferenceData(local,clock());
  if(persistence){
   // Republish unsent local observations after a process restart. Query one
   // representative row per shard; no private movements/positions selected.
   const rows=db.prepare("SELECT kind,series_key,MIN(period) AS period FROM market_observations WHERE source NOT IN ('CCIAA_VE_RO') GROUP BY kind,series_key,CASE WHEN kind='index' THEN substr(period,1,4) ELSE substr(period,1,7) END LIMIT 10001").all();
   if(rows.length>10000)throw Error('CACHE_SHARD_COUNT_LIMIT');
   persistence.mark(rows);
  }
  ready=true;
 }
 async function cycle(){
  if(busy)return {status:'busy'};busy=true;
  try{
   await initialize();
   const a=instrumentsFromDatabase(db);
   const options=typeof config==='function'?await config(clock()):config;
   const tasks=tasksFor({...options,instruments:a.instruments});
   const result=await sync.run(tasks);
   const cache=persistence?await persistence.persist():{status:'local_only',durable:false};
   return {status:result.status,expected:a.expected,mapped:a.instruments.length,mappingErrors:a.errors,results:result.results,cache,restore:restoreReport?{restored:restoreReport.restored,missing:restoreReport.missing.length}:null};
  }finally{busy=false;}
 }
 return {initialize,cycle,store};
}
module.exports={createMarketRuntime};
