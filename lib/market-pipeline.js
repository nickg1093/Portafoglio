'use strict';
const {createSync,days,months}=require('./market-sync');
const {priceKey,borsaQuote,yahooHistory,stfiQuote,borsaSpec}=require('./market/quotes');
const {foiLatest,foiHistory,hicpHistory,foiGazette}=require('./market/indices');
const {ecbHistory}=require('./market/ecb');
const {foiCatalog,foiRebases}=require('./market/catalog');
// Explicit instrument mappings and calendars are configuration, not guesses.
// Build separate bounded tasks; call from a worker only after storage restore.
function tasksFor({instruments=[],foi=[],hicp=[],fx=[],start,end,lastPublishedFoi,gazette=false,calendars={},http={}}){
 if(lastPublishedFoi&&foi.length===0)foi=foiCatalog(lastPublishedFoi);
 const out=[{key:'FOI:latest',source:'ISTAT',ttlMs:86400000,fetch:({now})=>foiLatest(now,http)}];
 if(gazette)out.push({key:'FOI:GU:2026-07',source:'ISTAT_GU',ttlMs:30*86400000,fetch:({now})=>foiGazette({end:'2026-07',now,sourceUrl:'https://www.gazzettaufficiale.it/atto/vediMenuHTML?atto.codiceRedazionale=26A04495&atto.dataPubblicazioneGazzetta=2026-08-31&tipoSerie=serie_generale&tipoVigenza=originario'},http)});
 for(const s of foi)out.push({key:'FOI:'+s.base+':history',source:'ISTAT',kind:'index',series_key:'FOI:'+s.base,expected:months(s.start,s.end),batchSize:12,ttlMs:60000,fetch:r=>foiHistory({...s,...r},http)});
 for(const s of hicp)out.push({key:'HICP:'+s.geo+':'+s.base,source:'EUROSTAT',kind:'index',series_key:'HICP:'+s.geo+':'+s.base,expected:months(s.start,s.end),batchSize:24,ttlMs:60000,fetch:r=>hicpHistory({...s,...r},http)});
 for(const s of instruments){const key=priceKey(s);if(s.url||s.venue==='ETLX')out.push({key:key+':quote',source:'BORSA',ttlMs:300000,fetch:({now})=>borsaQuote(s,now,http)});
 if(s.stfiUrl&&s.quotation==='nominal100')out.push({key:key+':stfi',source:'STFI',ttlMs:10800000,fetch:({now})=>stfiQuote(s,now,http)});
 if(s.symbol&&s.exchangeName&&calendars[s.venue])out.push({key:key+':history',source:'YAHOO',kind:'price',series_key:key,expected:days(s.start??start,s.end??end,calendars[s.venue]),batchSize:60,ttlMs:3600000,fetch:r=>yahooHistory(s,r,http)});}
 for(const s of fx){if(!calendars.ECB)continue;out.push({key:'FX:'+s.currency,source:'ECB',kind:'fx',series_key:s.currency+':EUR',expected:days(s.start??start,s.end??end,calendars.ECB),batchSize:90,ttlMs:60000,fetch:r=>ecbHistory({...s,...r},http)});}
 return out;
}
function initializeReferenceData(store,now){return store.write(foiRebases(now));}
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
 for(const row of rows){try{specs.push(borsaSpec(row));}catch(e){errors.push({isin:row.isin_quote||row.isin_held,reason:e.message});}}
 const expected=db.prepare('SELECT count(*) AS n FROM instruments').get().n;
 return {instruments:specs,errors,expected:Number(expected)};
}
module.exports={tasksFor,startScheduler,initializeReferenceData,instrumentsFromDatabase};
