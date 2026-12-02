'use strict';
// Offline/operator entry point, not connected to the public Express routes.
// Keep SQLite and any normalized exports outside the source repository.
const fs=require('node:fs'),path=require('node:path');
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
function privateCopy(filename){
 if(process.env.RENDER||process.env.GITHUB_ACTIONS)throw Error('LOCAL_ONLY');
 const st=fs.lstatSync(filename),p=fs.realpathSync(filename),root=path.resolve(__dirname,'..');
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||p===root||p.startsWith(root+path.sep))throw Error('PRIVATE_FILE_REQUIRED');
 const active=process.env.PORTAFOGLIO_DB;
 if(active&&fs.existsSync(active)){const a=fs.statSync(active);if(a.dev===st.dev&&a.ino===st.ino)throw Error('LIVE_ARCHIVE_FORBIDDEN');}
 return p;
}
function open(filename,cmd){
 if(!filename||!fs.statSync(filename).isFile())throw Error('DB_REQUIRED');
 // Inspect schema in read-only mode before opening any write connection.
 const probe=new DatabaseSync(filename,{readOnly:true});let version;
 try{version=probe.prepare('PRAGMA user_version').get().user_version;}finally{probe.close();}
 if(version!==2&&version!==3)throw Error('DATABASE_MIGRATION_REQUIRED');
 if(version===3){
  if(!['coverage','import'].includes(cmd))throw Error('V3_USE_CUSTODY_HISTORY_OR_MARKET_PROJECTION');
  filename=privateCopy(filename);
  if(['-wal','-shm','-journal'].some(x=>fs.existsSync(filename+x)))throw Error('CLOSED_COPY_REQUIRED');
 }
 const db=new DatabaseSync(filename,{readOnly:['coverage','history'].includes(cmd)});try{
  if(db.prepare('PRAGMA user_version').get().user_version!==version)throw Error('DATABASE_MIGRATION_REQUIRED');
  if(version===3&&(db.prepare('SELECT count(*) n FROM devices').get().n||db.prepare("SELECT count(*) n FROM audit_log WHERE entity='production_release'").get().n))throw Error('ACTIVE_ARCHIVE_FORBIDDEN');
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000');
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('DATABASE_CHECK_FAILED');
  return db;
 }catch(e){db.close();throw e;}
}
async function run(){
 const [cmd,filename,...args]=process.argv.slice(2);
 if(!['sync','coverage','history','import'].includes(cmd))throw Error('USE_sync_coverage_history_import');
 const db=open(filename,cmd);const now=new Date().toISOString();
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
   if(args.length!==5||!csvFile||!sourceRef||!['raw','unconfirmed'].includes(adjustment)||!['reviewed','unreviewed'].includes(confirmation))throw Error('IMPORT_ARGUMENT');
   const version=db.prepare('PRAGMA user_version').get().user_version;
   if(version===3){privateCopy(csvFile);if(fs.realpathSync(csvFile)===fs.realpathSync(filename))throw Error('INDEPENDENT_INPUT_REQUIRED');}
   if(fs.statSync(csvFile).size>2000000)throw Error('PAYLOAD_LIMIT');
   const matches=map.instruments.filter(x=>x.isin===isin);if(matches.length!==1)throw Error('INSTRUMENT_MAPPING_REQUIRED');
   const s=matches[0];
   // An evolved contract needs a separate dated identity review. Do not import
   // a single master-series file under an unverified temporal mapping.
   if(version===3&&db.prepare("SELECT count(*) n FROM audit_log WHERE entity='instrument_version_v1'").get().n)throw Error('TEMPORAL_IDENTITY_REVIEW_REQUIRED');
   const count=importAuthorizedHistory(store,fs.readFileSync(csvFile,'utf8'),s,{now,source:'AUTHORIZED_HISTORY',sourceRef,adjustment,confirmed:confirmation==='reviewed'});
   console.log(JSON.stringify({count,quality:confirmation==='reviewed'&&adjustment==='raw'?'verified':'provisional',remotePublished:false}));
  }
 }finally{db.close();}
}
run().catch(e=>{console.error(/^[A-Z_0-9]+$/.test(e?.message??'')?e.message:'MARKET_OPERATOR_ERROR');process.exitCode=1;});
