'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),{report}=require('../lib/portfolio-history'),{createStore}=require('../lib/market-store'),cash=require('../lib/liquidity');
const db=new DatabaseSync(':memory:');for(const f of ['001_initial.sql','002_market_data.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
const now='2026-12-01T10:00:00Z',from='2026-11-25',to='2026-11-30',read=(extra={})=>report(db,{now,from,to,frequency:'daily',...extra});
const a=cash.save(db,{action:'account',name:'A',openingBalance:'1000',openingDate:'2026-11-24'},now);
const b=cash.save(db,{action:'account',name:'B',openingBalance:'100',openingDate:'2026-11-24'},now);
db.exec("INSERT INTO instruments(id,ticker,name,isin_held,isin_quote,instrument_type,asset_class,quotation,currency,market_url) VALUES(1,'ABC','Synthetic','IE00B4L5Y983','IE00B4L5Y983','ETF','A','Unità','EUR','https://www.borsaitaliana.it/borsa/etf/scheda/IE00B4L5Y983-ETFP.html')");
db.exec("INSERT INTO movements(id,operation_date,sequence_no,settlement_date,instrument_id,account_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES(1,'2026-11-25',1,'2026-11-25',1,1,'Acquisto','2','100','0','0','0'),(2,'2026-11-27',1,'2026-11-27',1,1,'Vendita','1','110','0','0','2.6')");
cash.save(db,{action:'event',operation:'Versamento',date:'2026-11-26',accountId:a.id,amount:'50'},now);
cash.save(db,{action:'event',operation:'Trasferimento interno',date:'2026-11-27',accountId:a.id,destinationId:b.id,amount:'20'},now);
const store=createStore(db),p={kind:'price',series_key:'IE00B4L5Y983:ETFP:EUR:unit',source:'AUTHORIZED_HISTORY',unit:'unit',fetched_at:now,quality:'verified',metadata:{priceType:'close',splitAdjustment:'raw'}};
store.write([{...p,period:from,value:'100'},{...p,period:'2026-11-26',value:'102',metadata:{priceType:'lastTrade',splitAdjustment:'raw'}},{...p,period:'2026-11-27',value:'110'},{...p,period:to,value:'120'}]);
const state=()=>JSON.stringify({m:db.prepare('SELECT * FROM movements ORDER BY id').all(),a:db.prepare('SELECT * FROM accounts').all(),audit:db.prepare('SELECT * FROM audit_log').all(),market:db.prepare('SELECT * FROM market_observations').all()});
const before=state();db.exec('PRAGMA query_only=ON');
let r=read({scope:'instrument:1',reference:1});assert.deepEqual(r.points.map(x=>x.value),['200',null,'110','120']);assert.equal(r.points[1].referenceValue,null);assert.equal(r.points.at(-1).referenceChange,'0.2');
assert.equal(r.performance.gross.profit,'30');assert.equal(r.performance.net.profit,'27.4');assert.equal(r.performance.net.twr.value,null);assert.equal(r.flows.invested,'0');assert.equal(r.flows.received,'110');
assert.equal(read({scope:'class:A'}).performance.net.profit,'27.4');
r=read({scope:'portfolio'});assert.equal(r.points[0].value,'1100');assert.equal(r.points.at(-1).value,'1177.4');assert.equal(r.flows.externalNet,'50');assert.equal(r.performance.net.profit,'27.4');assert.equal(r.performance.gross.profit,null);assert.equal(r.performance.net.twr.value,null);
assert.equal(state(),before);assert.throws(()=>read({from:'2026-11-30'}),/Intervallo/);assert.throws(()=>read({scope:'bad'}),/Perimetro/);
db.exec('PRAGMA query_only=OFF');
{

 // Different acquisition/observation timestamps cannot resolve a disagreement
 // between two verified raw closes. Use the same rule as databaseHistory.
 const alt={...p,source:'BROKER_EXPORT',period:to,value:'121',observed_at:'2026-11-30T17:00:00Z'};
 const inspect=()=>read({scope:'instrument:1',reference:1});
 store.write([{...alt,quality:'provisional'}]);assert.equal(inspect().points.at(-1).value,'120');
 store.write([alt]);const conflict=inspect();
 assert.equal(conflict.points.at(-1).value,null);
 assert.equal(conflict.points.at(-1).referenceValue,null);
 assert.equal(conflict.points.at(-1).missing[0].reason,'PRICE_CONFLICT');
 assert.equal(conflict.performance.gross.xirr.value,null);
 assert.equal(conflict.performance.net.xirr.value,null);
 const clear=()=>db.exec("DELETE FROM market_observations WHERE source='BROKER_EXPORT' OR source='UNAPPROVED'");
 clear();store.write([{...alt,unit:'nominal100'}]);assert.equal(inspect().points.at(-1).value,'120');
 clear();store.write([{...alt,fetched_at:'2026-12-02T10:00:00Z'}]);assert.equal(inspect().points.at(-1).value,'120');
 clear();store.write([{...alt,source:'UNAPPROVED'}]);assert.equal(inspect().points.at(-1).value,'120');
 clear();
}

db.exec("UPDATE movements SET actual_tax_eur=NULL WHERE id=2");r=read();assert.equal(r.performance.net.profit,null);assert.equal(r.performance.gross.profit,'30');
assert.equal(read({scope:'portfolio'}).performance.net.profit,null);
db.exec("UPDATE movements SET actual_tax_eur='2.6',settlement_date='2026-12-01' WHERE id=2");r=read({scope:'portfolio'});assert.equal(r.points.at(-1).value,null);assert.equal(r.performance.net.profit,null);
db.exec("UPDATE movements SET settlement_date='2026-11-27' WHERE id=2");
db.exec("INSERT INTO movements(operation_date,sequence_no,settlement_date,instrument_id,account_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES('2026-11-30',1,'2026-11-30',1,1,'Vendita','1','120','0','0','0')");
r=read();assert.equal(r.points.at(-1).value,'0');assert.equal(r.closed[0].realized,'30');assert.equal(r.performance.net.profit,'27.4');
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();
console.log('PASS: exact-date history, missing close, closing-to-closing flows, reference price, actual net, external flows, pending settlement, closed position and no archive mutation');
