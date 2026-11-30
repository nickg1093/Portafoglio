'use strict';
const {borsaHistory}=require('../lib/market/history');
const {yahooHistory}=require('../lib/market/quotes');
const {hicpHistory,hicpFirstHistory,foiChamber}=require('../lib/market/indices');
const {foiSeed}=require('../lib/market/foi-seed');
const {normalize}=require('../lib/market-store');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function run(){
 const now=new Date().toISOString(),end=now.slice(0,10),start=new Date(Date.parse(end+'T00:00:00Z')-25*86400000).toISOString().slice(0,10);
 const results=[];let failures=0,deferred=0;const strict=process.argv.includes('--diagnostics');
 const probe=async(name,fn,{allowRateLimit=false}={})=>{try{const rows=(await fn()).map(normalize);if(!rows.length)throw Error('EMPTY');results.push({name,status:'ok',rows:rows.length,start:rows[0].period,end:rows.at(-1).period,quality:[...new Set(rows.map(r=>r.quality))]});return true;}catch(e){if(allowRateLimit&&e.status===429){deferred++;results.push({name,status:'deferred',error:'HTTP_429',retryAfterMs:Number.isFinite(e.retryMs)?e.retryMs:null});return false;}failures++;results.push({name,status:'failed',error:e.status?'HTTP_'+e.status:e.cause?.code||(/^[A-Z_0-9]+$/.test(e.message)?e.message:'SOURCE_ERROR')});}};
 // Representative public market listings, no personal holdings.
 if(process.argv.includes('--check-borsa-chart'))for(const s of [
 {isin:'IT0003128367',venue:'MTAA',historyExchange:'XMIL',quotation:'unit'},
 {isin:'IE00B4L5Y983',venue:'ETFP',historyExchange:'XMIL',quotation:'unit'},
 {isin:'IT0005532723',venue:'MOTX',historyExchange:'XMIL',quotation:'nominal100'},
 {isin:'IT0005525552',venue:'ETLX',historyExchange:'ETLX',quotation:'unit'}
 ]){await probe('CHART_'+s.venue,()=>borsaHistory({...s,currency:'EUR'},{start,end,now,period:'1M'}));await wait(1500);}
 // Alternative public chart data for unit-quoted instruments; no bypass of Borsa 401.
 let yahooBlocked=false;
 for(const [isin,venue,symbol] of [['IT0003132476','MTAA','ENI.MI'],['IT0003128367','MTAA','ENEL.MI'],['IE00B4L5Y983','ETFP','SWDA.MI'],['IE00BKM4GZ66','ETFP','EIMI.MI'],['JE00BN2CJ301','ETFP','WGLD.MI'],['LU0290358497','ETFP','XEON.MI']]){
  if(yahooBlocked){deferred++;results.push({name:'YAHOO_'+symbol,status:'deferred',error:'SOURCE_COOLDOWN'});continue;}
  const ok=await probe('YAHOO_'+symbol,()=>yahooHistory({isin,venue,symbol,exchangeName:'MIL',currency:'EUR',quotation:'unit'},{start,end,now}),{allowRateLimit:true});
  if(ok===false)yahooBlocked=true;else await wait(2000);
 }
 await probe('FOI_CHAMBER_ROLLING',()=>foiChamber(now));
 await probe('HICP_2015_HISTORY',()=>hicpHistory({geo:'EA',base:2015,start:'2023-01',end:'2023-12',now}));
 await probe('HICP_FIRST_2015',()=>hicpFirstHistory({geo:'EA',base:2015,start:'2025-01',end:'2025-12',now}));
 await probe('HICP_FIRST_2025',()=>hicpFirstHistory({geo:'EA',base:2025,start:'2026-01',end:'2026-10',now}));
 const seed=foiSeed();if(deferred)console.log('::warning::Yahoo historical source rate limited; no new history verified. Retry after provider cooldown.');console.log(JSON.stringify({foiSeed:seed.length,failed:failures,deferred,rssMiB:Math.round(process.memoryUsage.rss()/1048576),results},null,2));if(failures||(strict&&deferred))process.exitCode=1;
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
