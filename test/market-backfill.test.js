'use strict';
const assert=require('node:assert/strict');
const {foiSeed}=require('../lib/market/foi-seed');
const {coefficient,floorReference}=require('../lib/market/mef');
const {parseChartHistory}=require('../lib/market/history');
const rows=foiSeed();assert.equal(rows.length,202);
for(let i=0;i<rows.length;i++){assert.equal(rows[i].period,new Date(Date.UTC(2010,i,1)).toISOString().slice(0,7));}
const months=Object.fromEntries(rows.map(r=>[r.period,{base:Number(r.unit.slice(1)),value:r.value,verified:true}]));
// Banca d'Italia BTP Italia 2023-2026 PDFs: coupon per 1000 nominal
// divided by 10 EUR base semiannual coupon of this 2% issue.
const dates=['2023-03-14','2023-09-14','2024-03-14','2024-09-14','2025-03-14','2025-09-14','2026-03-14','2026-09-14'];
const expected=['1.00339','1.00358','1.00545','1.00649','1.00849','1.00119','1.02709'];
for(let i=1;i<dates.length;i++){
 const series={months,base:i>=6?2025:2015,links:[{from:2015,to:2025,factor:'1.214',verified:true}]};
 assert.equal(coefficient({day:dates[i],referenceIndex:floorReference(dates.slice(0,i),series),series}).value,expected[i-1]);
}
const s={isin:'IT0005532723',venue:'MOTX',historyExchange:'XMIL',currency:'EUR',quotation:'nominal100'};
const range={start:'2026-11-01',end:'2026-11-30',now:'2026-11-30T20:00:00.000Z'};
const payload={transco:{code:s.isin,exchCode:'XMIL'},history:{currency:'EUR',historyDt:[{dt:'20261126',closePx:101.25,qty:1000},{dt:'20261127',closePx:101.25,qty:0},{dt:'20261130',closePx:101.26,qty:1000}]}};
const r=parseChartHistory(JSON.stringify(payload),s,range);assert.equal(r.length,1);assert.equal(r[0].value,'101.25');assert.equal(r[0].quality,'provisional');
assert.throws(()=>parseChartHistory(JSON.stringify(payload),{...s,historyExchange:'ETLX'},range),/IDENTITY/);
console.log('PASS: 202 continuous FOI months, seven published BTP Italia coupons, history identity and no-trade filtering');

const {parseHicp}=require('../lib/market/indices');
const cube={id:['freq','time','geo','unit','coicop18','release'],size:[1,2,2,2,2,2],dimension:{
 freq:{category:{index:{M:0}}},time:{category:{index:{'2026-09':0,'2026-10':1}}},
 geo:{category:{index:{EU27_2020:0,EA:1}}},unit:{category:{index:{I15:0,I25:1}}},
 coicop18:{category:{index:{TOTAL:0,TOT_X_TBC:1}}},release:{category:{index:{FIN:0,FLASH:1}}}},value:{14:104.3,15:999,30:104.78,31:999},status:{14:'p'}};
const result=parseHicp(JSON.stringify(cube),{geo:'EA',base:2025,start:'2026-09',end:'2026-10',now:range.now,vintage:'first'});
assert.deepEqual(result.map(r=>[r.period,r.value,r.quality,r.series_key]),[['2026-09','104.3','provisional','HICP_FIRST:EA:2025'],['2026-10','104.78','verified','HICP_FIRST:EA:2025']]);
assert.throws(()=>parseHicp(JSON.stringify(cube),{geo:'EA20',base:2025,start:'2026-09',end:'2026-10',now:range.now}),/WRONG_SERIES/);
console.log('PASS: multidimensional Eurostat exact coordinate and distinct first release');

const {checkFoiCoverage}=require('../lib/market/coverage');
assert.equal(checkFoiCoverage(rows,{end:'2026-10'}).ok,true);
assert.deepEqual(checkFoiCoverage(rows.filter(r=>r.period!=='2026-08'),{end:'2026-10'}).missing,['2026-08']);
assert.deepEqual(checkFoiCoverage([...rows,{...rows.at(-1),value:'999'}],{end:'2026-10'}).conflicts,['2026-10']);
console.log('PASS: FOI fallback acceptance rejects gaps and conflicting values');

const {priceHistoryCoverage}=require('../lib/market/coverage'),{normalize}=require('../lib/market-store'),{priceKey}=require('../lib/market/quotes');
const sample={kind:'price',series_key:priceKey(s),period:'2026-11-26',source:'SYNTHETIC_CLOSE',value:'101.25',unit:s.quotation,fetched_at:range.now,quality:'verified',metadata:{priceType:'officialClose',splitAdjustment:'raw'}};
const inventory=rs=>priceHistoryCoverage(rs.map(normalize),[s],range)[0];
assert.equal(inventory([sample]).verifiedCloseDays,1);
assert.equal(inventory([{...sample,metadata:{priceType:'reference'}}]).verifiedCloseDays,0);
assert.equal(inventory([{...sample,quality:'provisional'}]).indicativeCloseDays,1);
assert.equal(inventory([sample,{...sample,source:'SYNTHETIC_OTHER',value:'101.26'}]).verifiedCloseDays,0);
assert.deepEqual(inventory([sample,{...sample,source:'SYNTHETIC_OTHER',value:'101.26'}]).conflicts,['2026-11-26']);
assert.equal(inventory([sample]).complete,null);
assert.equal(inventory([sample]).calendarVerified,false);
console.log('PASS: historical inventory separates verified raw closes, indicative closes and quotes without inferring calendar completeness');
