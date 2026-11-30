'use strict';
// Bounded offline/CI monthly reconciliation. No network request from web app.
// A failed archive is reported, not filled with a synthetic coefficient.
const {extract}=require('./market-csd-check');
const {foiSeed}=require('../lib/market/foi-seed');
const {foiLatest,foiChamber}=require('../lib/market/indices');
const {floorReference}=require('../lib/market/mef');
const {reconcileCsd}=require('../lib/market/csd-coefficients');
const {contract,contractFor,couponDates,ISIN}=require('../lib/market-contracts');
const {months}=require('../lib/market-sync');
const {positive}=require('../lib/market-store');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function acquire(start,end,{extractImpl=extract,observations=foiSeed(),now=new Date().toISOString()}={}){
 const window=months(start,end);if(window.length>12||start<'2023-03'||end>now.slice(0,7))throw Error('CSD_RANGE');
 const table={},conflicts=new Set();for(const r of observations){if(r.kind!=='index'||!r.series_key.startsWith('FOI:')||r.quality!=='verified')continue;if(conflicts.has(r.period))continue;const x={value:positive(r.value),base:Number(r.unit.slice(1)),verified:true},old=table[r.period];if(old&&(old.value!==x.value||old.base!==x.base)){delete table[r.period];conflicts.add(r.period);continue;}table[r.period]=x;}
 const dates=couponDates(),rows=[],report=[];
 for(const month of window){
  // A single-reference CSD parser cannot verify a two-reference coupon month.
  if(dates.some(d=>d.startsWith(month+'-'))){report.push({month,status:'unresolved',reason:'COUPON_MONTH_DUAL_REFERENCE'});continue;}
  try{
   const p=contractFor(contract,month+'-01');if(!p)throw Error('CONTRACT_REQUIRED');
   const prior=dates.filter(d=>d<month+'-01'),referenceDate=prior.at(-1),series={months:table,base:p.base,links:p.links};
   const referenceIndex=floorReference(prior,series);
   const x=extractImpl('FOI',ISIN,month),m=reconcileCsd(x.text,{isin:ISIN,month,series,referenceDate,referenceIndex,now,sourceUrl:x.sourceUrl});
   rows.push(...m);report.push({month,status:'verified',days:m.length});
  }catch(e){report.push({month,status:'unresolved',reason:/^[A-Z_0-9:-]+$/.test(e?.message??'')?e.message:'SOURCE_ERROR'});}
  await wait(1000);
 }
 return {rows,report};
}
async function run(){
 const [start,end]=process.argv.slice(2);if(!start||!end)throw Error('USE_START_END_MONTH');
 const now=new Date().toISOString(),observations=foiSeed();
 for(const fn of [foiLatest,foiChamber])try{observations.push(...await fn(now));}catch{}
 const {rows,report}=await acquire(start,end,{observations,now});
 console.log(JSON.stringify({start,end,verifiedDays:rows.length,report},null,2));
 if(!rows.length)process.exitCode=2;
}
if(require.main===module)run().catch(e=>{console.error(/^[A-Z_0-9]+$/.test(e?.message??'')?e.message:'CSD_BACKFILL_FAILED');process.exitCode=1;});
module.exports={acquire};
