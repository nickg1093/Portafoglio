'use strict';
const {createSync,days,months}=require('./market-sync');
const {priceKey,borsaQuote,yahooHistory,stfiQuote,borsaSpec}=require('./market/quotes');
const {foiLatest,foiHistory,hicpHistory,hicpFirstHistory,foiGazette,foiChamber}=require('./market/indices');
const {ecbHistory}=require('./market/ecb');
const {foiCatalog,foiRebases,foiGazetteCatalog}=require('./market/catalog');
// Confirmed public Yahoo symbol-to-ISIN mappings (live probe 30/11/2026).
// Only attach if venue/currency/quotation also match; never infer ticker aliases.
const yahooListings={
 IT0003132476:['MTAA','ENI.MI'],IT0003128367:['MTAA','ENEL.MI'],
 IE00B4L5Y983:['ETFP','SWDA.MI'],IE00BKM4GZ66:['ETFP','EIMI.MI'],
 JE00BN2CJ301:['ETFP','WGLD.MI'],LU0290358497:['ETFP','XEON.MI']
};
// Explicit instrument mappings and calendars are configuration, not guesses.
// Build separate bounded tasks; call from a worker only after storage restore.
function tasksFor({instruments=[],foi=[],hicp=[],fx=[],start,end,lastPublishedFoi,gazette=false,calendars={},http={}}){
 if(lastPublishedFoi&&foi.length===0)foi=foiCatalog(lastPublishedFoi);
 const out=[{key:'FOI:latest',source:'ISTAT',ttlMs:86400000,fetch:({now})=>foiLatest(now,http)},{key:'FOI:chamber',source:'CCIAA_EMILIA',ttlMs:86400000,fetch:({now})=>foiChamber(now,http)}];
 if(gazette)for(const s of foiGazetteCatalog())out.push({key:'FOI:GU:'+s.end,source:'ISTAT_GU',ttlMs:30*86400000,fetch:({now})=>foiGazette({...s,now},http)});
 for(const s of foi)out.push({key:'FOI:'+s.base+':history',source:'ISTAT',kind:'index',series_key:'FOI:'+s.base,expected:months(s.start,s.end),batchSize:12,ttlMs:60000,fetch:r=>foiHistory({...s,...r},http)});
 for(const s of hicp){const first=s.vintage==='first',key=(first?'HICP_FIRST:':'HICP:')+s.geo+':'+s.base;out.push({key,source:'EUROSTAT',kind:'index',series_key:key,expected:months(s.start,s.end),batchSize:12,ttlMs:60000,fetch:r=>(first?hicpFirstHistory:hicpHistory)({...s,...r},http)});}
 for(const s of instruments){const key=priceKey(s);if(s.url||s.venue==='ETLX')out.push({key:key+':quote',source:'BORSA',ttlMs:300000,fetch:({now})=>borsaQuote(s,now,http)});
 if(s.stfiUrl&&s.quotation==='nominal100')out.push({key:key+':stfi',source:'STFI',ttlMs:10800000,fetch:({now})=>stfiQuote(s,now,http)});
 if(s.symbol&&s.exchangeName&&calendars[s.venue]&&(s.start??start)&&(s.end??end))out.push({key:key+':history',source:'YAHOO',kind:'price',series_key:key,expected:days(s.start??start,s.end??end,calendars[s.venue]),batchSize:40,coverageSource:'YAHOO_CLOSE',ttlMs:3600000,fetch:r=>yahooHistory(s,r,http)});}
 for(const s of fx){if(!calendars.ECB)continue;out.push({key:'FX:'+s.currency,source:'ECB',kind:'fx',series_key:s.currency+':EUR',expected:days(s.start??start,s.end??end,calendars.ECB),batchSize:90,ttlMs:60000,fetch:r=>ecbHistory({...s,...r},http)});}
 return out;
}
function initializeReferenceData(store,now){
 const seed=[...foiRebases(now),...require('./market/foi-seed').foiSeed()];
 // Seed absent identities only. An already observed row, including its
 // provenance and acquisition time, belongs to the restored cache.
 return store.write(seed.filter(r=>!store.exact(r.kind,r.series_key,r.period).some(existing=>existing.source===r.source)));
}
function startScheduler({store,taskFactory,restore=async()=>{},persist=async()=>{},intervalMs=300000,onResult=()=>{}}){
 if(!Number.isInteger(intervalMs)||intervalMs<60000)throw Error('SCHEDULER_INTERVAL');
 const sync=createSync(store);let stopped=false,timer=null,running=null;
 async function cycle(){if(stopped)return;try{const result=await sync.run(await taskFactory());await persist(result);onResult(result);}catch{onResult({status:'scheduler_error'});}finally{if(!stopped)timer=setTimeout(()=>{running=cycle();},intervalMs);}}
 const ready=Promise.resolve().then(restore).then(()=>{if(!stopped)running=cycle();}).catch(()=>{onResult({status:'restore_error'});stopped=true;});
 return {ready,async stop(){stopped=true;if(timer)clearTimeout(timer);await ready;await running;}};
}
// The imported or web-managed SQLite anagrafica is the source of identities.
// No Excel, no quantities, no account fields in acquisition tasks.
function instrumentsFromDatabase(db){
 const rows=db.prepare('SELECT isin_held,isin_quote,currency,quotation,market_url FROM instruments WHERE market_url IS NOT NULL ORDER BY id').all();
 const specs=[],errors=[];
 for(const row of rows){try{const s=borsaSpec(row),m=yahooListings[s.isin];if(m&&s.venue===m[0]&&s.currency==='EUR'&&s.quotation==='unit')Object.assign(s,{symbol:m[1],exchangeName:'MIL'});specs.push(s);}catch(e){errors.push({isin:row.isin_quote||row.isin_held,reason:e.message});}}
 const expected=db.prepare('SELECT count(*) AS n FROM instruments').get().n;
 return {instruments:specs,errors,expected:Number(expected)};
}
module.exports={tasksFor,startScheduler,initializeReferenceData,instrumentsFromDatabase};
