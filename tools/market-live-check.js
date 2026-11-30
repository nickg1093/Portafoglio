'use strict';
// Live, read-only source diagnostic. No production service, no Excel,
// no database writes or authentication secrets. Run on a machine with HTTPS.
const {borsaQuote,borsaSpec}=require('../lib/market/quotes');
const {foiLatest,foiHistory,hicpHistory,foiGazette}=require('../lib/market/indices');
const {foiCatalog,foiGazetteCatalog}=require('../lib/market/catalog');
const {ecbHistory}=require('../lib/market/ecb');
const {instrumentsFromDatabase}=require('../lib/market-pipeline');
const {normalize,select}=require('../lib/market-store');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function run(){
 const arg=process.argv[2];let specs,expected,errors=[];
 if(arg==='--db'){
  if(!process.argv[3])throw Error('DATABASE_PATH_REQUIRED');
  const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[3],{readOnly:true});
  try{const x=instrumentsFromDatabase(db);specs=x.instruments;expected=x.expected;errors=x.errors;}finally{db.close();}
 }else if(arg==='--sample'){
  // Public representative instruments, not a portfolio export.
  specs=[
   borsaSpec({isin:'IT0005525552',currency:'EUR',quotation:'unit',url:'https://www.borsaitaliana.it/borsa/cw-e-certificates/eurotlx/scheda/IT0005525552-ETLX.html'}),
   borsaSpec({isin:'IT0005532723',currency:'EUR',quotation:'nominal100',url:'https://www.borsaitaliana.it/borsa/obbligazioni/mot/btp/scheda/IT0005532723-MOTX.html'}),
   borsaSpec({isin:'IE00B4L5Y983',currency:'EUR',quotation:'unit',url:'https://www.borsaitaliana.it/borsa/etf/scheda/IE00B4L5Y983-ETFP.html'})
  ];expected=specs.length;
 }else throw Error('USE_--db_PATH_OR_--sample');
 const now=()=>new Date().toISOString();
 const italyDay=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const results=[];let failures=0;
 const probe=async(name,fn)=>{try{const rows=(await fn()).map(normalize);if(!rows.length)throw Error('EMPTY');const out={name,status:'ok',rows:rows.length,observations:rows.map(r=>({period:r.period,quality:r.quality,source:r.source,value:r.value,observed_at:r.observed_at}))};results.push(out);return rows;}catch(e){failures++;results.push({name,status:'failed',error:e.status?'HTTP_'+e.status:e.cause?.code||(/^[A-Z_0-9]+$/.test(e.message)?e.message:'SOURCE_ERROR')});return [];}};
 for(const e of errors){failures++;results.push({name:e.isin,status:'failed',error:e.reason});}
 for(const s of specs){
  const rows=await probe(s.isin,()=>borsaQuote(s,now()));
  if(rows.length){const latest=select(rows,{expectedPeriod:italyDay(),now:now()});results.at(-1).freshness=latest.status;}
  await wait(1100);
 }
 const foi=await probe('ISTAT_LATEST',()=>foiLatest(now()));
 const last=foi.find(r=>r.kind==='index')?.period;
 if(last){
  for(const x of foiCatalog(last)){
   // Check one month in each original base; this is a contract test, not full backfill.
   await wait(15000);
   await probe('ISTAT_SDMX_'+x.base,()=>foiHistory({...x,start:x.end,end:x.end,now:now()}));
  }
 }else{failures++;results.push({name:'ISTAT_SDMX',status:'not_tested',error:'LATEST_MISSING'});}
 // Check alternate official publication independently, without a workbook.
 for(const s of foiGazetteCatalog()){await wait(1100);await probe('ISTAT_GU_'+s.end,()=>foiGazette({...s,now:now()}));}
 const end=last??italyDay().slice(0,7);await probe('EUROSTAT_HICP',()=>hicpHistory({geo:'EA',base:2025,start:end,end,now:now()}));
 const day=italyDay(),start=new Date(Date.parse(day+'T00:00:00Z')-7*86400000).toISOString().slice(0,10);
 await probe('ECB_USD',()=>ecbHistory({currency:'USD',start,end:day,now:now()}));
 const instrumentOK=results.filter(x=>specs.some(s=>s.isin===x.name)&&x.status==='ok').length;
 console.log(JSON.stringify({expected,instrumentOK,failed:failures,rssMiB:Math.round(process.memoryUsage.rss()/1048576),results},null,2));
 if(failures||instrumentOK!==expected)process.exitCode=1;
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
