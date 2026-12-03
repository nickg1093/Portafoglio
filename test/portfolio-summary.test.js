'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createStore}=require('../lib/market-store');
const {querySummary}=require('../lib/portfolio-summary');
const db=new DatabaseSync(':memory:');for(const f of ['001_initial.sql','002_market_data.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
db.exec("INSERT INTO instruments(id,ticker,name,isin_held,isin_quote,instrument_type,asset_class,quotation,currency,market_url) VALUES(1,'ABC','Synthetic','IE00B4L5Y983','IE00B4L5Y983','ETF','A','Unità','EUR','https://www.borsaitaliana.it/borsa/etf/scheda/IE00B4L5Y983-ETFP.html')");
db.exec("INSERT INTO movements(id,operation_date,sequence_no,instrument_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES(1,'2026-01-05',1,1,'Acquisto','2','100','1','0','0')");
db.exec("INSERT INTO accounts(id,name,currency) VALUES(1,'Test','EUR');INSERT INTO account_balances(account_id,balance,source) VALUES(1,'100','test');");
const now='2026-12-01T10:00:00.000Z',store=createStore(db);
const row={kind:'price',series_key:'IE00B4L5Y983:ETFP:EUR:unit',source:'AUTHORIZED_HISTORY',unit:'unit',fetched_at:'2026-11-30T20:00:00.000Z',quality:'verified',metadata:{priceType:'close',splitAdjustment:'raw'},period:'2026-11-30',value:'110'};
let r=querySummary(db,{now});assert.equal(r.securities.value,null);assert.equal(r.securities.cost,'201');assert.equal(r.total,null);assert.equal(r.liquidity.value,null);
store.write([row]);r=querySummary(db,{now});assert.equal(r.securities.value,'220');assert.equal(r.positions[0].unrealized,'19');assert.equal(r.allocation[0].weight,'1');assert.equal(r.total,null);assert.equal(r.performance.groups['instrument:1'].gross.xirr.value,null);db.exec("UPDATE movements SET settlement_date='2026-01-07' WHERE id=1");r=querySummary(db,{now});assert.equal(r.performance.groups['instrument:1'].gross.xirr.status,'provisional');assert.equal(r.performance.groups.portfolio.net.xirr.value,null);assert.equal(r.performance.groups['instrument:1'].net.twr.value,null);
db.exec("UPDATE account_balances SET as_of_date='2026-11-30'");r=querySummary(db,{now});assert.equal(r.total,'320');assert.equal(r.totalStatus,'provisional');assert.equal(r.tax.availableLosses,null);
{
 const alternate={...row,source:'BROKER_EXPORT',value:'111',observed_at:'2026-11-30T17:00:00Z'};
 const inspect=()=>querySummary(db,{now});
 store.write([{...alternate,quality:'provisional'}]);
 assert.equal(inspect().securities.value,'220');
 store.write([alternate]);const conflict=inspect();
 assert.equal(conflict.securities.value,null);assert.equal(conflict.total,null);
 assert.ok(conflict.positions.every(x=>x.value===null&&x.price===null&&x.priceStatus==='conflict'&&x.reason==='PRICE_CONFLICT'));
 const clear=()=>db.exec("DELETE FROM market_observations WHERE source='BROKER_EXPORT'");
 clear();store.write([{...alternate,unit:'nominal100'}]);assert.equal(inspect().securities.value,'220');
 clear();store.write([{...alternate,fetched_at:'2026-12-02T10:00:00Z'}]);assert.equal(inspect().securities.value,'220');
 clear();store.write([{...alternate,value:row.value}]);assert.equal(inspect().securities.value,'220');
 clear();
}

db.exec("DELETE FROM market_observations");store.write([{...row,period:'2026-11-27'}]);r=querySummary(db,{now});assert.equal(r.securities.value,null);assert.equal(r.positions[0].priceStatus,'stale');assert.equal(r.positions[0].price,'110');
db.close();console.log('PASS: SQLite summary, partial data, accounting, fiscal/performance, valuation quality and no stale substitution');
