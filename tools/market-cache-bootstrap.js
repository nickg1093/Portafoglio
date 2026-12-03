'use strict';
// Initial acquisition of public observations only. No user database or Excel.
// This uses the operational market-cache namespace, NOT the synthetic test key.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createStore,select,positive}=require('../lib/market-store');
const {createPersistence}=require('../lib/market-persistence');
const {githubTransport}=require('../lib/market-snapshot');
const {publicListings}=require('../lib/market-public-listings');
const {borsaQuote,yahooHistory}=require('../lib/market/quotes');
const {foiLatest,foiChamber,hicpFirstHistory,hicpHistory}=require('../lib/market/indices');
const {checkFoiCoverage,minimumRecentFoiMonth,checkHicpCoverage,priceHistoryCoverage}=require('../lib/market/coverage');
const {initializeReferenceData}=require('../lib/market-pipeline');
const {foiSeed}=require('../lib/market/foi-seed');
const {floorReference,requiredMonths}=require('../lib/market/mef');
const {reconcileCsd}=require('../lib/market/csd-coefficients');
const {extract}=require('./market-csd-check');
const {priceKey}=require('../lib/market/quotes');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function db(){const d=new DatabaseSync(':memory:');for(const f of ['001_initial.sql','002_market_data.sql'])d.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));return d;}
async function run(){
 const {MARKET_CACHE_REPO:repo,MARKET_CACHE_TOKEN:token,MARKET_CACHE_KEY:key}=process.env;
 if(!repo||!token||!key||!/^[a-f0-9]{64}$/i.test(key))throw Error('CACHE_SECRETS_REQUIRED');
 const transport=githubTransport({repo,token}),a=db(),b=db();
 const results=[],blockedSources=new Set(),now=new Date().toISOString(),today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)),lastMonth=new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7))-2,1)).toISOString().slice(0,7);
 try{
  const local=createStore(a),p=createPersistence(local,transport,key,{maxWrites:12});
  const initial=await p.restore();console.log('Initial restore:',JSON.stringify({restored:initial.restored,missing:initial.missing.length}));
  if(initial.missing.length)throw Error('CACHE_RESTORE_INCOMPLETE');
  initializeReferenceData(p.store,now);
  let requiredFailures=0;
  async function probe(name,fn,required=true,source=null){
   if(source&&blockedSources.has(source)){if(required)requiredFailures++;results.push({name,status:'deferred',required,code:'SOURCE_COOLDOWN'});return [];}
   try{const rows=await fn();if(!Array.isArray(rows)||!rows.length)throw Error('SOURCE_EMPTY');p.store.write(rows);results.push({name,status:'ok',rows:rows.length,verified:rows.filter(r=>r.quality==='verified').length});return rows;}
   catch(e){if(source&&[401,403,429].includes(e?.status))blockedSources.add(source);if(required)requiredFailures++;results.push({name,status:'unavailable',required,code:/^[A-Z_0-9:.-]+$/.test(e?.message??'')?e.message:'SOURCE_ERROR'});return [];}
  }
  const specs=publicListings(),quoteQuality={verified:0,provisional:0,missing:0};
  for(const s of specs){const observations=await probe('quote:'+s.isin,()=>borsaQuote(s,new Date().toISOString()),true,'BORSA');quoteQuality[!observations.length?'missing':observations.some(x=>x.quality==='verified')?'verified':'provisional']++;await wait(1100);}
  const foi=await probe('FOI:latest',()=>foiLatest(new Date().toISOString()),false),chamber=await probe('FOI:rolling',()=>foiChamber(new Date().toISOString()),false);
  const latest=[...foi,...chamber].filter(r=>r.kind==='index'&&r.quality==='verified').map(r=>r.period).sort().at(-1);
  const coverage=latest?checkFoiCoverage([...foiSeed(),...foi,...chamber],{end:latest}):{ok:false};
  if(!coverage.ok||!latest||latest<minimumRecentFoiMonth(today))requiredFailures++;
  // Contractual vintage and revised series remain separate across the base change.
  for(let y=2022;y<=Number(lastMonth.slice(0,4));y++){
   const end=y===Number(lastMonth.slice(0,4))?lastMonth:y+'-12',base=y<2026?2015:2025;
   for(const [name,fn] of [['first',hicpFirstHistory],['latest',hicpHistory]]){
    const rows=await probe('HICP:'+name+':'+y,()=>fn({geo:'EA',base,start:y+'-01',end,now:new Date().toISOString()}),false,'EUROSTAT');
    results.at(-1).expected=Number(end.slice(5,7));await wait(1000);
   }
  }
  const start=new Date(Date.parse(today+'T00:00:00Z')-30*86400000).toISOString().slice(0,10);
  for(const s of specs.filter(x=>x.symbol)){await probe('history:'+s.isin,()=>yahooHistory(s,{start,end:today,now:new Date().toISOString()}),false,'YAHOO');await wait(1000);}
  // Current published BTP Italia month if supported by the CSD single-base
  // document. Coupon months are not guessed; reconciliation fails closed.
  const month=today.slice(0,7),dates=['2023-03-14','2023-09-14','2024-03-14','2024-09-14','2025-03-14','2025-09-14','2026-03-14','2026-09-14'];
  const referenceDate=dates.filter(x=>x<month+'-01').at(-1);
  if(month>='2026-10'&&month<'2027-03'){
   await probe('CSD:FOI:'+month,async()=>{
    const monthRows={};for(const r of [...foiSeed(),...foi,...chamber])if(r.kind==='index'&&r.quality==='verified'){const old=monthRows[r.period];if(old&&old.value!==positive(r.value))throw Error('FOI_CONFLICT');monthRows[r.period]={value:positive(r.value),base:Number(r.unit.slice(1)),verified:true};}
    const series={months:monthRows,base:2025,links:[{from:2015,to:2025,factor:'1.214',verified:true}]},referenceIndex=floorReference(dates.filter(x=>x<=referenceDate),series);
    const x=extract('FOI','IT0005532723',month);
    return reconcileCsd(x.text,{isin:'IT0005532723',month,series,referenceDate,referenceIndex,now:new Date().toISOString(),sourceUrl:x.sourceUrl});
   },false);
  }
  // Persist all validated observations, including explicit provisional quality.
  // Bounded writes; no personal transactions, balances, or account identities.
  let saved=0,cycles=0;
  while(p.pendingCount()){
   if(++cycles>15)throw Error('PERSIST_BATCH_LIMIT');
   const r=await p.persist();if(r.results.some(x=>x.status!=='ok')||!r.results.length){console.error('Cache persistence:',JSON.stringify({pending:r.pending,errors:r.results.filter(x=>x.status!=='ok').map(x=>x.error)}));throw Error('CACHE_PERSIST_FAILED');}
   console.log('Cache batch:',JSON.stringify({processed:r.results.length,pending:r.pending}));
   saved+=r.results.length;
  }
  const restored=createPersistence(createStore(b),transport,key),report=await restored.restore();
  console.log('Final restore:',JSON.stringify({restored:report.restored,missing:report.missing.length}));
  if(report.missing.length)throw Error('CACHE_RESTORE_MISSING_SHARDS');
  const count=d=>Number(d.prepare('SELECT count(*) AS n FROM market_observations').get().n);
  if(count(a)!==count(b))throw Error('CACHE_RESTORE_ROW_COUNT_MISMATCH');
  const rowsA=a.prepare('SELECT * FROM market_observations ORDER BY kind,series_key,period,source').iterate(),rowsB=b.prepare('SELECT * FROM market_observations ORDER BY kind,series_key,period,source').iterate();
  for(const row of rowsA){
   const recovered=rowsB.next().value;
   const columns=Object.keys(row).filter(k=>row[k]!==recovered?.[k]);
   if(columns.length){console.error('Cache restore differs in columns:',columns.join(','));throw Error('CACHE_RESTORE_ROW_MISMATCH');}
  }
  assert.equal(rowsB.next().done,true);
  const indexRows=b.prepare("SELECT * FROM market_observations WHERE kind='index' AND (series_key LIKE 'HICP:EA:%' OR series_key LIKE 'HICP_FIRST:EA:%')").all();
  const hicpEnd=minimumRecentFoiMonth(today),hicpLatest=checkHicpCoverage(indexRows,{end:hicpEnd}),hicpFirst=checkHicpCoverage(indexRows,{end:hicpEnd,vintage:'first'});
  // A current latest-vintage index is mandatory; contractual first-vintage
  // historical gaps remain explicit and block valuations that depend on them.
  if(!hicpLatest.ok)requiredFailures++;
  const projectionCapacity=require('../lib/market-projection').capacity(count(b));
  console.log('Projection capacity:',JSON.stringify(projectionCapacity));
  // Primary cache and projection have separate capacity boundaries.
  // Compute an inventory per listing, with an explicit unavailable status
  // for any single listing that exceeds the diagnostic bound.
  const history=specs.flatMap(s=>{
   const rows=b.prepare("SELECT * FROM market_observations WHERE kind='price' AND series_key=? LIMIT 10001").all(priceKey(s));
   return rows.length>10000?[{isin:s.isin,venue:s.venue,unit:s.quotation,status:'unavailable',reason:'PRICE_COVERAGE_SCOPE',complete:null,calendarVerified:false}]:priceHistoryCoverage(rows,[s],{start:'2021-01-01',end:today,now:new Date().toISOString()});
  });
  console.log(JSON.stringify({quotes:specs.length,quoteQuality,coverage,hicpLatest,hicpFirst,history,requiredFailures,observations:count(b),shardsRestored:report.restored,shardsProcessed:saved,results,rssMiB:Math.round(process.memoryUsage.rss()/1048576)},null,2));
  // Publish only after a fully verified round trip and mandatory source checks.
  // The optional projection key is independent from the primary cache key.
  if(requiredFailures)process.exitCode=1;
  else if(process.env.MARKET_PROJECTION_KEY){
   if(projectionCapacity.status==='exceeded')throw Error('PROJECTION_ROW_LIMIT');
   const projectionKey=process.env.MARKET_PROJECTION_KEY;
   if(!/^[a-f0-9]{64}$/i.test(projectionKey)||projectionKey.toLowerCase()===key.toLowerCase())throw Error('PROJECTION_DISTINCT_KEY_REQUIRED');
   const projection=await require('../lib/market-projection').publish(b,{repo,token,key:projectionKey},new Date().toISOString());
   console.log('Read-only market projection:',JSON.stringify(projection));
  }
 }finally{a.close();b.close();}
}
run().catch(e=>{console.error(/^[A-Z_0-9]+$/.test(e?.message??'')?e.message:'BOOTSTRAP_FAILED');process.exitCode=1;});
