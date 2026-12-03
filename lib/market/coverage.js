'use strict';
const {positive,date}=require('../market-store');
// A fallback is successful only if it yields a continuous, coherent national
// FOI series in the original bases through the last published month.
function checkFoiCoverage(rows,{start='2010-01',end}){
 date(start+'-01');date(end+'-01');if(start>end)throw Error('FOI_RANGE');
 const byMonth=new Map(),conflicts=[];
 for(const r of rows){
  if(r.kind!=='index'||r.quality!=='verified'||!/^FOI:\d{4}$/.test(r.series_key)||r.period<start||r.period>end)continue;
  const year=Number(r.period.slice(0,4)),base=year<=2010?1995:year<=2015?2010:year<=2025?2015:year<=2035?2025:null;
  if(base===null||r.series_key!=='FOI:'+base||r.unit!=='I'+base)continue;
  date(r.period+'-01');const val=positive(r.value),old=byMonth.get(r.period);
  if(old&&old!==val)conflicts.push(r.period);else byMonth.set(r.period,val);
 }
 const missing=[];let cursor=new Date(start+'-01T00:00:00Z'),count=0;
 while(cursor.toISOString().slice(0,7)<=end){if(++count>1200)throw Error('FOI_RANGE');const p=cursor.toISOString().slice(0,7);if(!byMonth.has(p))missing.push(p);cursor.setUTCMonth(cursor.getUTCMonth()+1);}
 return {ok:!missing.length&&!conflicts.length,expected:count,covered:count-missing.length,missing,conflicts:[...new Set(conflicts)].sort(),start,end};
}
// FOI is published only with the definitive release of the following month.
// The live checks therefore require a month no older than two calendar months.
function minimumRecentFoiMonth(day){
 date(day);
 const cutoff=new Date(day.slice(0,7)+'-01T00:00:00Z');
 cutoff.setUTCMonth(cutoff.getUTCMonth()-2);
 return cutoff.toISOString().slice(0,7);
}
// Separate original publication vintage from latest/revised values.
// A partial or provisional series must not masquerade as full coverage.
function checkHicpCoverage(rows,{start='2022-01',end,vintage='latest'}){
 date(start+'-01');date(end+'-01');
 if(start>end||!['latest','first'].includes(vintage))throw Error('HICP_RANGE');
 const prefix=vintage==='first'?'HICP_FIRST:EA:':'HICP:EA:',source=vintage==='first'?'EUROSTAT_FIRST':'EUROSTAT';
 const byMonth=new Map(),conflicts=new Set(),provisional=new Set();
 for(const r of rows){
  if(r.kind!=='index'||r.source!==source||r.period<start||r.period>end)continue;
  const base=r.period<'2026-01'?2015:2025;
  if(r.series_key!==prefix+base||r.unit!=='I'+base)continue;
  if(r.quality!=='verified'){provisional.add(r.period);continue;}
  const val=positive(r.value),old=byMonth.get(r.period);
  if(old&&old!==val)conflicts.add(r.period);else byMonth.set(r.period,val);
 }
 const missing=[],unconfirmed=[];let cursor=new Date(start+'-01T00:00:00Z'),count=0;
 while(cursor.toISOString().slice(0,7)<=end){
  if(++count>1200)throw Error('HICP_RANGE');
  const p=cursor.toISOString().slice(0,7);
  if(!byMonth.has(p)){if(provisional.has(p))unconfirmed.push(p);else missing.push(p);}
  cursor.setUTCMonth(cursor.getUTCMonth()+1);
 }
 return {ok:!missing.length&&!unconfirmed.length&&!conflicts.size,expected:count,covered:count-missing.length-unconfirmed.length,missing,provisional:unconfirmed,conflicts:[...conflicts].sort(),start,end,vintage};
}
// Inventory of genuinely available observations, not an inferred exchange
// calendar. A last trade or reference quote must never count as a raw close.
function priceHistoryCoverage(rows,specs,{start,end,now}){
 date(start);date(end);
 if(start>end||!Array.isArray(rows)||!Array.isArray(specs)||rows.length>10000||specs.length>100)throw Error('PRICE_COVERAGE_SCOPE');
 const {priceKey}=require('./quotes'),{select,timestamp}=require('../market-store');
 const at=timestamp(now),keys=new Set();
 return specs.map(s=>{
  const key=priceKey(s);
  if(keys.has(key))throw Error('PRICE_COVERAGE_DUPLICATE');keys.add(key);
  const own=rows.filter(r=>r.kind==='price'&&r.series_key===key&&r.period>=start&&r.period<=end&&r.unit===s.quotation&&r.fetched_at<=at&&(!r.observed_at||r.observed_at<=at));
  const raw=new Map(),indicative=new Set(),quotes=new Set();
  for(const r of own){
   const m=JSON.parse(r.metadata_json??'{}');
   if(['close','officialClose'].includes(m.priceType)&&m.splitAdjustment==='raw'&&r.quality==='verified'){
    const a=raw.get(r.period)??[];a.push(r);raw.set(r.period,a);
   }else if(['close','officialClose'].includes(m.priceType))indicative.add(r.period);
   else if(['reference','lastTrade'].includes(m.priceType))quotes.add(r.period);
  }
  const verified=[],conflicts=[];
  for(const [day,a] of raw){
   // A dated raw close is a single EOD value. Different verified values
   // remain a discrepancy even when source timestamps differ.
   if(new Set(a.map(r=>positive(r.value))).size!==1||select(a,{expectedPeriod:day,now:at}).status==='conflict')conflicts.push(day);
   else verified.push(day);
  }
  verified.sort();conflicts.sort();
  return {isin:s.isin,venue:s.venue,unit:s.quotation,verifiedCloseDays:verified.length,indicativeCloseDays:indicative.size,quoteDays:quotes.size,
   firstVerifiedClose:verified[0]??null,lastVerifiedClose:verified.at(-1)??null,conflicts,complete:null,calendarVerified:false};
 });
}
// Coverage for an explicit interval. Do not equate an open exchange
// session with a guaranteed trade/close for each listing. In particular
// admission, suspension, delisting and holding intervals are not inferred.
function listingSessionCoverage(store,s,{start,end,now}){
 date(start);date(end);
 const a=Date.parse(start+'T00:00:00Z'),b=Date.parse(end+'T00:00:00Z'),dayMs=86400000;
 if(b<a||b-a>3660*dayMs)throw Error('HISTORY_WINDOW_LIMIT');
 const {priceKey}=require('./quotes'),{exactClose}=require('../market-db-history'),{sessionState}=require('../market-calendar'),{timestamp}=require('../market-store');
 const key=priceKey(s),at=timestamp(now),unusableDates=[],unconfirmedCalendarDates=[],conflicts=[],quoteOnlyDates=[];
 let expected=0,verified=0,provisional=0,missing=0,closed=0;
 for(let t=a;t<=b;t+=dayMs){
  const day=new Date(t).toISOString().slice(0,10),state=sessionState(s.venue,day);
  if(state==='unconfirmed'){unconfirmedCalendarDates.push(day);continue;}
  if(state==='closed'){closed++;continue;}
  expected++;
  const exact=exactClose(store,key,day,at);
  if(exact.status==='verified'){verified++;continue;}
  const available=store.exact('price',key,day).filter(r=>r.unit===s.quotation&&r.fetched_at<=at&&(!r.observed_at||r.observed_at<=at));
  const types=available.map(r=>JSON.parse(r.metadata_json??'{}').priceType);
  if(exact.status==='conflict'){conflicts.push(day);}
  else if(types.some(t=>['close','officialClose'].includes(t))){provisional++;}
  else{missing++;if(types.some(t=>['reference','lastTrade'].includes(t)))quoteOnlyDates.push(day);}
  unusableDates.push(day);
 }
 return {isin:s.isin,venue:s.venue,unit:s.quotation,start,end,expected,verified,provisional,missing,conflict:conflicts.length,closed,
  calendarVerified:unconfirmedCalendarDates.length===0,unconfirmedCalendarDates,unusableDates,conflicts,quoteOnlyDates,
  allKnownOpenSessionsCovered:expected>0&&verified===expected,complete:null,listingLifecycleVerified:false,
  reason:'OPEN_SESSION_NOT_GUARANTEED_LISTING_CLOSE'};
}
module.exports={checkFoiCoverage,minimumRecentFoiMonth,checkHicpCoverage,priceHistoryCoverage,listingSessionCoverage};
