'use strict';
// Live, read-only source diagnostic. No production service, no Excel,
// no database writes or authentication secrets. Run on a machine with HTTPS.
const {borsaQuote,borsaSpec}=require('../lib/market/quotes');
const {foiLatest,foiHistory,hicpHistory,foiGazette,foiChamber}=require('../lib/market/indices');
const {foiCatalog,foiGazetteCatalog}=require('../lib/market/catalog');
const {ecbHistory}=require('../lib/market/ecb');
const {instrumentsFromDatabase}=require('../lib/market-pipeline');
const {checkFoiCoverage}=require('../lib/market/coverage');
const {foiSeed}=require('../lib/market/foi-seed');
const {normalize,select}=require('../lib/market-store');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function run(){
 const arg=process.argv[2];let specs,expected,errors=[];
 if(arg==='--db'){
  if(!process.argv[3])throw Error('DATABASE_PATH_REQUIRED');
  const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[3],{readOnly:true});
  try{const x=instrumentsFromDatabase(db);specs=x.instruments;expected=x.expected;errors=x.errors;}finally{db.close();}
 }else if(arg==='--sample'||arg==='--coverage'){
  // Public quote requests only, independent of any workbook or personal database.
  const universe=[
   ['IT0005525552','cw-e-certificates/eurotlx','Unità'],
   ['IT0005532723','obbligazioni/mot/btp','% nominale'],
   ['IE00B4L5Y983','etf','Unità'],
   ['IE00BKM4GZ66','etf','Unità'],
   ['IT0003132476','azioni','Unità'],
   ['IT0003128367','azioni','Unità'],
   ['JE00BN2CJ301','etc-etn','Unità'],
   ['LU0290358497','etf','Unità'],
   ['IT0005565400','obbligazioni/mot/btp','% nominale'],
   ['IT0005594483','obbligazioni/mot/btp','% nominale'],
   ['BE0000351602','obbligazioni/mot/euro-obbligazioni','% nominale']
  ];
  specs=(arg==='--sample'?universe.slice(0,3):universe).map(([isin,path,quotation])=>borsaSpec({isin,currency:'EUR',quotation,url:'https://www.borsaitaliana.it/borsa/'+path+'/scheda/'+isin+(path.endsWith('eurotlx')?'-ETLX':'')+'.html'}));expected=specs.length;
 }else throw Error('USE_--db_PATH_OR_--sample_OR_--coverage');
 const now=()=>new Date().toISOString();
 const italyDay=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const results=[];let failures=0,diagnosticFailures=0;const strict=process.argv.includes('--diagnostics');
 const probe=async(name,fn,{diagnostic=false}={})=>{try{const rows=(await fn()).map(normalize);if(!rows.length)throw Error('EMPTY');const out={name,status:'ok',rows:rows.length,observations:rows.map(r=>({period:r.period,quality:r.quality,source:r.source,value:r.value,observed_at:r.observed_at}))};results.push(out);return rows;}catch(e){if(diagnostic)diagnosticFailures++;else failures++;results.push({name,status:'failed',diagnostic,error:e.status?'HTTP_'+e.status:e.cause?.code||(/^[A-Z_0-9]+$/.test(e.message)?e.message:'SOURCE_ERROR')});return [];}};
 for(const e of errors){failures++;results.push({name:e.isin,status:'failed',error:e.reason});}
 for(const s of specs){
  const rows=await probe(s.isin,()=>borsaQuote(s,now()));
  if(rows.length){const latest=select(rows,{expectedPeriod:italyDay(),now:now()});results.at(-1).freshness=latest.status;}
  await wait(1100);
 }
 const foi=await probe('ISTAT_LATEST',()=>foiLatest(now()),{diagnostic:true});
 const chamber=await probe('FOI_CHAMBER_ROLLING',()=>foiChamber(now()),{diagnostic:true});
 const dynamic=[...foi,...chamber].filter(r=>r.kind==='index'&&r.quality==='verified');
 const last=dynamic.map(r=>r.period).sort().at(-1);
 // The latest available publication may be up to two calendar months behind
 // the current month; a stale seed alone is never a successful live refresh.
 const cutoff=new Date(italyDay().slice(0,7)+'-01T00:00:00Z');cutoff.setUTCMonth(cutoff.getUTCMonth()-2);
 const coverage=last?checkFoiCoverage([...foiSeed(),...dynamic],{end:last}):{ok:false,reason:'NO_LIVE_FOI'};
 if(!coverage.ok||!last||last<cutoff.toISOString().slice(0,7))failures++;
 if(strict){
  if(last){for(const x of foiCatalog(last)){await wait(15000);await probe('ISTAT_SDMX_'+x.base,()=>foiHistory({...x,start:x.end,end:x.end,now:now()}),{diagnostic:true});}}
  for(const s of foiGazetteCatalog()){await wait(1100);await probe('ISTAT_GU_'+s.end,()=>foiGazette({...s,now:now()}),{diagnostic:true});}
 }
 const end=last??italyDay().slice(0,7);await probe('EUROSTAT_HICP',()=>hicpHistory({geo:'EA',base:2025,start:end,end,now:now()}));
 const day=italyDay(),start=new Date(Date.parse(day+'T00:00:00Z')-7*86400000).toISOString().slice(0,10);
 await probe('ECB_USD',()=>ecbHistory({currency:'USD',start,end:day,now:now()}));
 const instrumentOK=results.filter(x=>specs.some(s=>s.isin===x.name)&&x.status==='ok').length;
 console.log(JSON.stringify({expected,instrumentOK,failed:failures,diagnosticFailures,strict,coverage,rssMiB:Math.round(process.memoryUsage.rss()/1048576),results},null,2));
 if(failures||instrumentOK!==expected||(strict&&diagnosticFailures))process.exitCode=1;
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
