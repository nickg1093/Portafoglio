'use strict';
const {select,date}=require('./market-store');
const {seriesFromStore,coefficient,floorReference,requiredMonths}=require('./market/mef');
const {dateCedole}=require('./strutture');
const {coefficientKey}=require('./market/official-pdf');
const iso=d=>d.toISOString().slice(0,10);
// The caller supplies contractual index base, geographic series, and official
// reference numbers (if available). No assumptions about historical revisions.
function createBondContext(store,{now,contractFor,allowProvisional=false}){
 if(typeof contractFor!=='function')throw Error('CONTRACT_REQUIRED');
 return {marketCoefficient(ins,day,referenceDate,structure){
  const asOf=iso(day),p=contractFor(ins,asOf);if(!p||!Number.isInteger(p.base))return {value:null,status:'missing',reason:'CONTRACT_REQUIRED'};
  const series=structure==='BTP Italia'?'FOI':p.vintage==='first'?'HICP_FIRST':null,isin=ins.isinq||ins.isin;
  if(!series)return {value:null,status:'missing',reason:'HICP_FIRST_RELEASE_REQUIRED'};
  const refDate=referenceDate instanceof Date?iso(referenceDate):null;
  if(!refDate&&!p.referenceIndex)return {value:null,status:'missing',reason:'REFERENCE_REQUIRED'};
  try{
   let dates=[asOf],referenceIndex=p.referenceIndex;
   // An official reference index must be explicitly bound to period/base.
   if(referenceIndex!=null&&(p.referenceDate!==refDate||p.referenceVerified!==true))throw Error('REFERENCE_UNCONFIRMED');
   if(referenceIndex==null&&structure==='BTP Italia'){
    if(!ins.emis||!refDate)throw Error('ISSUE_DATE_REQUIRED');
    const prior=[iso(ins.emis),...dateCedole(ins,ins.emis).map(x=>iso(x.data)).filter(x=>x<=refDate)];
    if(prior.at(-1)!==refDate)throw Error('COUPON_SCHEDULE_INCOMPLETE');
    dates=[...new Set([...dates,...prior])];
    const monthBases=Object.fromEntries(dates.flatMap(requiredMonths).map(k=>[k,p.monthBase(k)]));
    referenceIndex=floorReference(prior,seriesFromStore(store,{series,geo:p.geo,base:p.base,monthBases,links:p.links,dates,now}));
   }else if(referenceIndex==null)dates.push(refDate);
   const monthBases=Object.fromEntries(dates.flatMap(requiredMonths).map(k=>[k,p.monthBase(k)]));
   const data=seriesFromStore(store,{series,geo:p.geo,base:p.base,monthBases,links:p.links,dates,now});
   const row=select(store.exact('coefficient',coefficientKey(isin,p.base,refDate),asOf),{expectedPeriod:asOf,now,priority:['MEF','EURONEXT_CSD']});
   if(row.status==='conflict')throw Error('MEF_CONFLICT');
   const official=row.status==='verified'&&['MEF','EURONEXT_CSD'].includes(row.source)?{isin,date:asOf,base:p.base,verified:true,value:row.value}:null;
   const result=coefficient({isin,day:asOf,referenceDate:refDate,referenceIndex,series:data,official});
   if(result.status==='provisional'&&!allowProvisional)return {...result,value:null,reason:'MEF_COMPARISON_REQUIRED'};
   return result;
  }catch(e){return {value:null,status:'missing',reason:e.message};}
 }};
}
module.exports={createBondContext};
