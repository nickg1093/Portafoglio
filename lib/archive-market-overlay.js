'use strict';
// A separate disposable public market cache. The acquisition worker never
// receives account names, quantities, costs, proceeds, devices or audit rows.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {DatabaseSync}=require('node:sqlite'),{createStore}=require('./market-store'),{createMarketRuntime}=require('./market-runtime');
const {createReader}=require('./market-projection');
const migrations=path.join(__dirname,'../db/migrations');
function copyObservations(src,dst){
 const store=createStore(dst);let batch=[],n=0;
 for(const r of src.prepare('SELECT * FROM main.market_observations ORDER BY kind,series_key,period,source').iterate()){
  const {metadata_json,...fields}=r;batch.push({...fields,metadata:JSON.parse(metadata_json)});
  if(batch.length===500){n+=store.write(batch);batch=[];}
 }
 if(batch.length)n+=store.write(batch);
 return n;
}
function copyScope(src,dst){
 const rows=src.prepare('SELECT i.id,i.isin_held,i.isin_quote,i.currency,i.quotation,i.market_url,(SELECT MIN(m.operation_date) FROM movements m WHERE m.instrument_id=i.id) first_date FROM instruments i ORDER BY i.id LIMIT 101').all();
 if(rows.length>100)throw Error('MARKET_SCOPE_LIMIT');
 dst.exec('BEGIN IMMEDIATE');
 try{
  dst.exec('DELETE FROM movements;DELETE FROM instruments');
  const i=dst.prepare("INSERT INTO instruments(id,ticker,name,isin_held,isin_quote,instrument_type,currency,quotation,market_url) VALUES(?,?,?, ?,?,'Market scope',?,?,?)");
  const m=dst.prepare("INSERT INTO movements(operation_date,sequence_no,instrument_id,operation) VALUES(?,?,?,'Market scope')");
  for(const r of rows){i.run(r.id,'M'+r.id,'Market scope',r.isin_held,r.isin_quote,r.currency,r.quotation,r.market_url);if(r.first_date)m.run(r.first_date,r.id,r.id);}
  dst.exec('COMMIT');
 }catch(e){dst.exec('ROLLBACK');throw e;}
}
async function createOverlay(archive,{remote=null,config={},clock=()=>new Date().toISOString(),tempRoot=os.tmpdir(),runtimeFactory=createMarketRuntime,projection=null}={}){
 const dir=fs.mkdtempSync(path.join(fs.realpathSync(tempRoot),'portfolio-market-')),file=path.join(dir,'market.db');
 let db,closed=false,busy=false,timer=null,ongoing=null,report={status:'not_started'};
 try{
  fs.closeSync(fs.openSync(file,'wx',0o600));db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF');
  for(const name of ['001_initial.sql','002_market_data.sql'])db.exec(fs.readFileSync(path.join(migrations,name),'utf8'));
  db.exec('PRAGMA journal_mode=WAL;PRAGMA busy_timeout=1000');
  if(remote&&projection)throw Error('MARKET_OVERLAY_MODE_CONFLICT');
  await archive.read(src=>{if(!projection)copyScope(src,db);copyObservations(src,db);},{base:true});
  // Attach only after the independent cache is valid. Initialize/restore
  // lazily so an unavailable provider does not prevent the financial startup.
  const runtime=projection?createReader(db,projection,clock):runtimeFactory(db,{remote,config,clock});
  archive.attachMarket(file);
  async function cycle(){
   if(closed||busy)return {status:'busy'};
   busy=true;
   try{
    if(!projection)await archive.read(src=>copyScope(src,db),{base:true});
    const result=await runtime.cycle();
    if(projection){report={...result,at:clock()};return report;}
    const unavailable=result.results?.filter(x=>['unavailable','memory_limit'].includes(x.status)).length??null;
    const cachePending=result.cache?.pending??null,restoreMissing=result.restore?.missing??null;
    const cacheFailed=result.cache?.results?.some(x=>x.status==='failed')??false;
    const incomplete=unavailable>0||result.mapped<result.expected||cachePending>0||restoreMissing>0||cacheFailed;
    report={status:result.status==='ok'&&incomplete?'partial':result.status??'unknown',at:clock(),expected:result.expected??null,mapped:result.mapped??null,unavailable,cachePending,restoreMissing,cacheFailed};
    return report;
   }catch(e){report={...(projection&&report.publishedAt?{publishedAt:report.publishedAt,observations:report.observations,source:'workflow_projection',readOnly:true}:{}),status:'unavailable',at:clock(),error:/^[A-Z_0-9]{3,100}$/.test(e?.message??'')?e.message:'MARKET_REFRESH_FAILED'};return report;}
   finally{busy=false;}
  }
  function schedule(interval=300000){
   if(!Number.isInteger(interval)||interval<60000||timer||ongoing)throw Error('MARKET_SCHEDULER_INVALID');
   const tick=()=>{if(closed)return;ongoing=cycle().finally(()=>{ongoing=null;if(!closed){timer=setTimeout(tick,interval);timer.unref();}});};
   timer=setTimeout(tick,0);timer.unref();
  }
  // The financial archive must be closed before its attached cache is removed.
  async function close(){
   if(closed)return;closed=true;clearTimeout(timer);await ongoing;
   db.close();db=null;fs.rmSync(dir,{recursive:true,force:true});
  }
  return {cycle,schedule,state:()=>({...report,busy}),close};
 }catch(e){db?.close();fs.rmSync(dir,{recursive:true,force:true});throw e;}
}
module.exports={createOverlay};
