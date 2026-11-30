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
module.exports={checkFoiCoverage};
