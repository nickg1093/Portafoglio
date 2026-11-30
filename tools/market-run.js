'use strict';
// Offline/operator entry point, not connected to the public Express routes.
// Keep SQLite and any normalized exports outside the source repository.
const fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
const {createMarketRuntime}=require('../lib/market-runtime');
const {createStore,date}=require('../lib/market-store');
const {instrumentsFromDatabase}=require('../lib/market-pipeline');
const {databaseHistory}=require('../lib/market-db-history');
const {days}=require('../lib/market-sync');
const {milanSession}=require('../lib/market-calendar');
const {importAuthorizedHistory}=require('../lib/market-history-import');
const {priceKey}=require('../lib/market/quotes');
function remoteOptions(enabled){
 if(!enabled)return null;
 const {MARKET_CACHE_REPO:repo,MARKET_CACHE_TOKEN:token,MARKET_CACHE_KEY:key}=process.env;
 if(!repo||!token||!key||!/^[a-f0-9]{64}$/i.test(key))throw Error('CACHE_SECRETS_REQUIRED');
 return {repo,token,key};
}
function open(filename,readOnly){
 if(!filename||!fs.statSync(filename).isFile())throw Error('DB_REQUIRED');
 const db=new DatabaseSync(filename,{readOnly});try{
  if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000');
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('DATABASE_CHECK_FAILED');
  return db;
 }catch(e){db.close();throw e;}
}
async function run(){
 const [cmd,filename,...args]=process.argv.slice(2);
 if(!['sync','coverage','history','import'].includes(cmd))throw Error('USE_sync_coverage_history_import');
 const db=open(filename,['coverage','history'].includes(cmd));const now=new Date().toISOString();
 try{
  const store=createStore(db),map=instrumentsFromDatabase(db);
  if(cmd==='sync'){
   if(args.some(x=>x!=='--remote'))throw Error('SYNC_ARGUMENT');
   const r=createMarketRuntime(db,{remote:remoteOptions(args.includes('--remote'))});
   const result=await r.cycle();console.log(JSON.stringify(result,null,2));
   if(result.mappingErrors.length||result.mapped!==result.expected||result.results.some(x=>x.status==='unavailable')||result.cache?.results?.some(x=>x.status!=='ok'))process.exitCode=2;
  }else if(cmd==='coverage'){
   const [start,end]=args;date(start);date(end);
   const expected=days(start,end,milanSession);
   const report=map.instruments.map(s=>{
    const key=priceKey(s);let verified=0,provisional=0,missing=0;
    const gaps=[];
    for(const day of expected){
     const rows=store.exact('price',key,day),close=rows.filter(r=>{const m=JSON.parse(r.metadata_json);return ['close','officialClose'].includes(m.priceType);});
     const exact=require('../lib/market-db-history').exactClose(store,key,day,now);
     if(exact.status==='verified')verified++;
     else{if(close.length)provisional++;else missing++;gaps.push(day);}
    }
    return {isin:s.isin,expected:expected.length,verified,provisional,missing,unusableDates:gaps};
   });
   console.log(JSON.stringify({start,end,scope:'listing session coverage, not holdings',mappingErrors:map.errors,report},null,2));
  }else if(cmd==='history'){
   const [start,end]=args;date(start);date(end);
   for(const r of databaseHistory(db,store,{days:days(start,end,milanSession),now})){
    // Private output to local operator only. Never invoke this in public CI.
    console.log(JSON.stringify(r));
   }
  }else{
   const [isin,csvFile,sourceRef,adjustment,confirmation]=args;
   if(!csvFile||!sourceRef||!['raw','unconfirmed'].includes(adjustment)||!['reviewed','unreviewed'].includes(confirmation))throw Error('IMPORT_ARGUMENT');
   if(fs.statSync(csvFile).size>2000000)throw Error('PAYLOAD_LIMIT');
   const s=map.instruments.find(x=>x.isin===isin);if(!s)throw Error('INSTRUMENT_MAPPING_REQUIRED');
   const count=importAuthorizedHistory(store,fs.readFileSync(csvFile,'utf8'),s,{now,source:'AUTHORIZED_HISTORY',sourceRef,adjustment,confirmed:confirmation==='reviewed'});
   console.log(JSON.stringify({count,quality:confirmation==='reviewed'&&adjustment==='raw'?'verified':'provisional',remotePublished:false}));
  }
 }finally{db.close();}
}
run().catch(e=>{console.error(/^[A-Z_0-9]+$/.test(e?.message??'')?e.message:'MARKET_OPERATOR_ERROR');process.exitCode=1;});
