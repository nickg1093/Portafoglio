'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createMarketRuntime}=require('../lib/market-runtime');
const {instrumentsFromDatabase}=require('../lib/market-pipeline');
const db=new DatabaseSync(':memory:');for(const f of ['001_initial.sql','002_market_data.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
const now='2026-11-30T22:00:00.000Z';
const rt=createMarketRuntime(db,{clock:()=>now});
(async()=>{
const live={kind:'rebase',series_key:'FOI:2015:2025',period:'2026-01-01',source:'ISTAT',value:'1.214',unit:'old_over_new',fetched_at:'2026-11-29T22:00:00.000Z',quality:'verified'};
rt.store.write([live]);
const restored=rt.store.exact(live.kind,live.series_key,live.period);
await rt.initialize();assert.equal(db.prepare("SELECT COUNT(*) AS n FROM market_observations WHERE kind='index'").get().n,202);
assert.deepEqual(rt.store.exact(live.kind,live.series_key,live.period),restored);
await rt.initialize();assert.equal(db.prepare("SELECT COUNT(*) AS n FROM market_observations WHERE kind='index'").get().n,202);
assert.equal(instrumentsFromDatabase(db).expected,0);
const {manifestPath,encode}=require('../lib/market-manifest');
const key='33'.repeat(32),id={kind:'price',key:'SYNTH:ETFP:EUR:unit',start:'2026-11-01',end:'2026-11-30'};
const remote={key,transport:{read:async p=>p===manifestPath(key)?{bytes:encode([id],key),sha:'synthetic'}:null,write:async()=>{throw Error('UNEXPECTED_WRITE');}}};
const brokenDb=new DatabaseSync(':memory:');
try{
 for(const f of ['001_initial.sql','002_market_data.sql'])brokenDb.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
 const broken=createMarketRuntime(brokenDb,{remote,clock:()=>now});
 await assert.rejects(broken.initialize(),/CACHE_RESTORE_INCOMPLETE/);
 assert.equal(brokenDb.prepare('SELECT count(*) n FROM market_observations').get().n,0);
 await assert.rejects(broken.cycle(),/CACHE_RESTORE_INCOMPLETE/);
 assert.equal(brokenDb.prepare('SELECT count(*) n FROM market_observations').get().n,0);
}finally{brokenDb.close();}

console.log('PASS: database-only cache runtime bootstrap, no workbook and idempotent seed');})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.close());

const {milanSession}=require('../lib/market-calendar');
// Borsa Italiana reported exactly 256 sessions in both 2021 and 2022.
// A closure of the After Hours segment is not a closure of the cash market.
for(const year of [2021,2022]){
 let count=0;for(let t=Date.UTC(year,0,1);t<Date.UTC(year+1,0,1);t+=86400000)if(milanSession(new Date(t).toISOString().slice(0,10)))count++;
 assert.equal(count,256);
}
for(const day of ['2021-01-01','2021-04-02','2021-04-05','2021-12-24','2021-12-31','2022-04-15','2022-04-18','2022-08-15','2022-12-26'])assert.equal(milanSession(day),false);
for(const day of ['2021-01-06','2021-12-23','2021-12-27','2022-06-02','2022-12-23','2022-12-30'])assert.equal(milanSession(day),true);
assert.throws(()=>milanSession('2020-12-30'),/UNCONFIRMED/);
const historicalDefaults=require('../lib/market-calendar').defaults({prepare:()=>({get:()=>({d:'2021-09-29'})})},'2026-12-02T12:00:00Z');
assert.equal(historicalDefaults.start,'2021-09-29');
assert.equal(historicalDefaults.warnings.length,0);
assert.equal(milanSession('2026-04-03'),false);assert.equal(milanSession('2026-06-02'),true);assert.equal(milanSession('2027-12-24'),true);assert.equal(milanSession('2025-08-15'),false);assert.throws(()=>milanSession('2028-01-03'),/UNCONFIRMED/);
const {minimumRecentFoiMonth}=require('../lib/market/coverage');
assert.equal(minimumRecentFoiMonth('2026-12-01'),'2026-10');
assert.equal(minimumRecentFoiMonth('2027-01-01'),'2026-11');
