'use strict';
const {replay,historicalMovement}=require('./ledger');
const {borsaSpec,priceKey}=require('./market/quotes');
const {select,date,positive,timestamp}=require('./market-store');
const {dailyHistory,twrInputs}=require('./market-valuations');
const {periodo,struttura}=require('./strutture');
const {createBondContext}=require('./market-bond-context');
const {contractFor:defaultContract}=require('./market-contracts');
const {indexedAccrual}=require('./market/mef');
const {days}=require('./date');
const SCALE=10n**24n;
function metadata(r){return JSON.parse(r.metadata_json??'{}');}
function exactClose(store,key,day,now,{sources=null}={}){
 const at=timestamp(now),unit=key.split(':').at(-1);
 const rows=store.exact('price',key,day).filter(r=>{const m=metadata(r);return (sources===null||sources.has(r.source))&&['close','officialClose'].includes(m.priceType)&&m.splitAdjustment==='raw'&&r.unit===unit&&r.fetched_at<=at&&(!r.observed_at||r.observed_at<=at);});
 const best=select(rows,{expectedPeriod:day,now:at});
 // Official raw daily closes refer to the same trading day, regardless
 // of the provider's timestamp. Do not select one conflicting close.
 const verified=rows.filter(r=>r.quality==='verified');
 if(new Set(verified.map(r=>positive(r.value))).size>1)return {...best,value:null,verified:false,status:'conflict'};
 return best;
}
function ratio(rate,elapsed,denominator){
 const [a,b='']=positive(rate).split('.'),n=BigInt(a+b)*100n*BigInt(elapsed)*SCALE,d=10n**BigInt(b.length)*BigInt(denominator);
 if(d<=0n||n<0n)throw Error('ACCRUAL_PERIOD');
 const x=(n+d/2n)/d,f=(x%SCALE).toString().padStart(24,'0').replace(/0+$/,'');return x/SCALE+(f?'.'+f:'');
}
function instrumentAdapter(row,plans){
 const dt=x=>x==null?null:new Date(date(x)+'T00:00:00Z');
 return {isin:row.isin_held,isinq:row.isin_quote,tk:row.ticker,nome:row.name,quot:row.quotation,strutt:row.structure,emis:dt(row.accrual_start),scad:dt(row.maturity_date),frq:row.coupons_per_year,piano:plans.map(p=>({dal:dt(p.date_from),al:dt(p.date_to),tasso:p.annual_rate})),rate:row.coupon_rate};
}
function bondValues(ins,day,ctx){
 if(!ins.strutt)return {}; // Do not infer a zero coupon from missing terms.
 const s=struttura(ins),d=new Date(day+'T00:00:00Z');
 if(!ins.emis||!ins.scad||d<ins.emis||d>=ins.scad)return {};
 if(['Zero coupon','BOT'].includes(s))return {rateo:{date:day,value:'0',verified:true}};
 if(!['Fisso','Step-up','BTP Italia','BTP€i'].includes(s)||!Number.isInteger(ins.frq)||ins.frq<1||12%ins.frq!==0)return {};
 const p=periodo(ins,d);if(!p)return {};
 const plan=ins.piano.filter(x=>x.dal<=p.inizio&&p.inizio<x.al);
 if(plan.length>1||s==='Step-up'&&plan.length!==1)return {};
 const rate=plan[0]?.tasso??ins.rate;
 if(typeof rate!=='string')return {};
 const elapsed=days(p.inizio,d),periodDays=days(p.prev,p.next);
 if(['BTP Italia','BTP€i'].includes(s)){
  if(!ctx)return {};
  const c=ctx.marketCoefficient(ins,d,s==='BTP Italia'?p.inizio:ins.emis,s);
  if(c?.status!=='verified'||c.value==null)return {};
  const amount=elapsed===0||/^0+(?:\.0+)?$/.test(rate)?'0':indexedAccrual({annualRate:rate,frequency:ins.frq,elapsed,periodDays,ci:c.value}).amount;
  return {coefficient:{date:day,status:'verified',value:c.value},rateo:{date:day,verified:true,value:amount}};
 }
 const value=elapsed===0||/^0+(?:\.0+)?$/.test(rate)?'0':ratio(rate,elapsed,ins.frq*periodDays);
 return {rateo:{date:day,verified:true,value}};
}
// Replay the ledger exactly once. Historical rows keep their imported resolved
// costs; no live quote can modify a historical acquisition or fiscal basis.
function databaseHistory(db,store,{days:dates,now,contractFor=defaultContract,maxMovements=50000}){
 if(!Array.isArray(dates)||!dates.length||dates.length>3661)throw Error('HISTORY_DATES');
 const master=db.prepare('SELECT * FROM instruments ORDER BY id').all();
 const indexed=new Set(['BTP Italia','BTP€i']),changes=[],mapped=[];
 for(const r of master){
  const ins=instrumentAdapter(r,db.prepare('SELECT * FROM coupon_plans WHERE instrument_id=? ORDER BY date_from').all(r.id));
  const isIndexed=indexed.has(struttura(ins));let key=null;try{key=priceKey(borsaSpec(r));}catch{}
  mapped.push({id:r.id,currency:r.currency,quotation:r.quotation==='% nominale'?'nominal100':'unit',indexed:isIndexed,key,ins});
 }
 let current,count=0;
 function* movements(){for(const r of db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row WHERE m.operation_date<=? ORDER BY m.operation_date,m.sequence_no").iterate(dates.at(-1))){
  if(++count>maxMovements)throw Error('MOVEMENT_LIMIT');
  if(r.import_batch_id!=null&&typeof r.cached_json!=='string')throw Error('HISTORICAL_INPUT_MISSING');
  current=r;yield r.import_batch_id!=null?historicalMovement(r,JSON.parse(r.cached_json)):r;
 }}
 replay(master.map((r,i)=>({...r,indexed:mapped[i].indexed})),movements(),a=>{if(current.instrument_id!=null&&a.delta!=='0')changes.push({id:current.instrument_id,date:current.operation_date,delta:a.delta});});
 const context=contractFor?createBondContext(store,{now,contractFor}):null;
 return dailyHistory({instruments:mapped,changes,days:dates,resolve(i,day){
  const price=i.key?exactClose(store,i.key,day,now):null;
  const fx=i.currency==='EUR'?null:select(store.exact('fx',i.currency+':EUR',day),{expectedPeriod:day,now,priority:['ECB']});
  let bond={};if(i.quotation==='nominal100')try{bond=bondValues(i.ins,day,context);}catch{}
  return {price,fx,...bond};
 }});
}
// The caller must attest that stored values really are PRE-FLOW and supply
// the fiscal movement keys/dates for the exact mode and scope. No EOD inference.
function readTwrCheckpoints(db,{scope,mode,flows,start,end,source,taxBasis,orderVerified=false,preFlowConfirmed=false}){
 if(preFlowConfirmed!==true||!['gross','net'].includes(mode)||!Array.isArray(flows))return null;
 const query=db.prepare('SELECT * FROM valuation_checkpoints WHERE scope=? AND mode=? AND movement_key=?');
 const checkpoints=[];
 for(const f of flows){if(f.amount==null)return null;if(/^[-+]?0+(?:\.0+)?$/.test(f.amount))continue;const r=query.get(scope,mode,f.key);if(!r||r.quality!=='verified'||r.valuation_date!==f.date||!r.source)return null;checkpoints.push({key:f.key,value:r.value,status:'verified',timing:'preFlow'});}
 return twrInputs({start,end,checkpoints,orderVerified,source,taxBasis});
}
module.exports={databaseHistory,bondValues,exactClose,readTwrCheckpoints,instrumentAdapter};
