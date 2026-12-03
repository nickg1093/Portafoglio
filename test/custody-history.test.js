'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),{report,reportCustody}=require('../lib/portfolio-history'),{createStore}=require('../lib/market-store'),custody=require('../lib/custody-ledger'),cash=require('../lib/custody-cash');
const db=new DatabaseSync(':memory:'),now='2026-12-01T10:00:00Z',from='2026-11-25',to='2026-11-30';
for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
db.exec("INSERT INTO instruments(id,ticker,name,isin_held,isin_quote,instrument_type,asset_class,quotation,currency,market_url) VALUES(1,'ABC','Synthetic','IE00B4L5Y983','IE00B4L5Y983','Azione','A','Unità','EUR','https://www.borsaitaliana.it/borsa/etf/scheda/IE00B4L5Y983-ETFP.html'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'A','EUR','1000','2026-11-24'),(2,'B','EUR','500','2026-11-24'); INSERT INTO financial_intermediaries VALUES(1,'A',NULL,'Doc'),(2,'B',NULL,'Doc'); INSERT INTO fiscal_relationships VALUES(1,1,'A','amministrato','Doc'),(2,2,'B','amministrato','Doc'); INSERT INTO securities_deposits VALUES(1,1,1,'A','Doc'),(2,2,2,'B','Doc'); INSERT INTO cash_account_relationships VALUES(1,1,1,'Doc'),(2,2,2,'Doc')");
const trade=db.prepare('INSERT INTO movements(operation_date,sequence_no,settlement_date,instrument_id,account_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
function bind(id,deposit){const m=db.prepare('SELECT * FROM movements WHERE id=?').get(id);db.prepare("INSERT INTO movement_custody VALUES(?,?,?,?,?) ON CONFLICT(movement_id) DO UPDATE SET movement_revision=excluded.movement_revision").run(id,deposit,custody.revision(m),'Doc',now);}
function add(d,seq,op,q,price,tax,day,settle=day){const id=Number(trade.run(day,seq,settle,1,d,op,q,price,'0','0',tax).lastInsertRowid);bind(id,d);return id;}
add(1,1,'Acquisto','2','100','0',from);add(2,2,'Acquisto','3','100','0',from);
const sale=add(1,1,'Vendita','1','110','2.6','2026-11-27');
const pay=b=>{const r={revision:cash.list(db,{now}).revision,actor:'Operatore sintetico',source:'Estratto',reason:'Verifica',request:b};return cash.commit(db,r,cash.preview(db,r,now).approval,now);};
pay({action:'event',operation:'Versamento',date:'2026-11-26',accountId:1,amount:'50'});
pay({action:'event',operation:'Trasferimento interno',date:'2026-11-27',accountId:1,destinationId:2,amount:'20'});
const store=createStore(db),p={kind:'price',series_key:'IE00B4L5Y983:ETFP:EUR:unit',source:'AUTHORIZED_HISTORY',unit:'unit',fetched_at:now,quality:'verified',metadata:{priceType:'close',splitAdjustment:'raw'}};
store.write([{...p,period:from,value:'100'},{...p,period:'2026-11-27',value:'110'},{...p,period:to,value:'120'}]);
const state=()=>JSON.stringify(['movements','movement_custody','accounts','audit_log','market_observations'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY 1').all()));
const read=(scope,extra={})=>reportCustody(db,{now,from,to,frequency:'daily',scope,...extra});
const old=state();db.exec('PRAGMA query_only=ON');
let r=read('position:1:1');assert.deepEqual(r.points.map(x=>x.value),['200',null,'110','120']);assert.equal(r.performance.net.profit,'27.4');assert.equal(r.performance.gross.profit,'30');assert.equal(r.performance.net.twr.value,null);
r=read('deposit:2');assert.equal(r.performance.net.profit,'60');assert.equal(r.performance.net.twr.value,'0.2');
assert.equal(read('instrument:1').performance.net.profit,'87.4');assert.equal(read('class:A').performance.net.profit,'87.4');assert.equal(read('securities').performance.net.profit,'87.4');
r=read('portfolio');assert.equal(r.points[0].value,'1500');assert.equal(r.points.at(-1).value,'1637.4');assert.equal(r.flows.externalNet,'50');assert.equal(r.performance.net.profit,'87.4');assert.equal(r.performance.gross.profit,null);assert.equal(r.performance.estimated.profit,null);
assert.equal(state(),old);assert.throws(()=>report(db,{now,from,to}),/Schema v3/);db.exec('PRAGMA query_only=OFF');
{

 // Different acquisition/observation timestamps cannot resolve a disagreement
 // between two verified raw closes. Use the same rule as databaseHistory.
 const alt={...p,source:'BROKER_EXPORT',period:to,value:'121',observed_at:'2026-11-30T17:00:00Z'};
 const inspect=()=>read('instrument:1',{reference:1});
 store.write([{...alt,quality:'provisional'}]);assert.equal(inspect().points.at(-1).value,'480');
 store.write([alt]);const conflict=inspect();
 assert.equal(conflict.points.at(-1).value,null);
 assert.equal(conflict.points.at(-1).referenceValue,null);
 assert.equal(conflict.points.at(-1).missing[0].reason,'PRICE_CONFLICT');
 assert.equal(conflict.performance.gross.xirr.value,null);
 assert.equal(conflict.performance.net.xirr.value,null);
 const clear=()=>db.exec("DELETE FROM market_observations WHERE source='BROKER_EXPORT' OR source='UNAPPROVED'");
 clear();store.write([{...alt,unit:'nominal100'}]);assert.equal(inspect().points.at(-1).value,'480');
 clear();store.write([{...alt,fetched_at:'2026-12-02T10:00:00Z'}]);assert.equal(inspect().points.at(-1).value,'480');
 clear();store.write([{...alt,source:'UNAPPROVED'}]);assert.equal(inspect().points.at(-1).value,'480');
 clear();
}

db.prepare('UPDATE movements SET actual_tax_eur=NULL WHERE id=?').run(sale);bind(sale,1);
assert.equal(read('deposit:1').performance.net.profit,null);assert.equal(read('deposit:1').performance.gross.profit,'30');assert.equal(read('deposit:2').performance.net.profit,'60');assert.equal(read('portfolio').performance.net.profit,null);
db.prepare("UPDATE movements SET actual_tax_eur='2.6',settlement_date='2026-12-01' WHERE id=?").run(sale);bind(sale,1);
assert.equal(read('deposit:1').points.at(-1).value,null);assert.equal(read('deposit:1').performance.net.profit,null);assert.equal(read('deposit:2').performance.net.profit,'60');
db.prepare("UPDATE movements SET settlement_date='2026-11-27' WHERE id=?").run(sale);bind(sale,1);
const buy=db.prepare("SELECT id FROM movements WHERE account_id=1 AND operation='Acquisto'").get().id;
db.prepare('UPDATE movements SET settlement_date=NULL WHERE id=?').run(buy);bind(buy,1);
assert.equal(read('deposit:1').points[0].value,null);assert.equal(read('deposit:1').performance.net.profit,null);assert.equal(read('deposit:2').performance.net.profit,'60');
db.prepare("UPDATE movements SET settlement_date='2026-11-25' WHERE id=?").run(buy);bind(buy,1);
add(1,1,'Vendita','1','120','0',to);r=read('deposit:1');assert.equal(r.points.at(-1).value,'0');assert.equal(r.closed[0].depositId,1);assert.equal(r.closed[0].realized,'30');assert.equal(read('deposit:2').closed.length,0);
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();
console.log('PASS: v3 history position/deposit/class/security/portfolio, separate flows, external cash only, actual taxes, gaps, pending and unknown settlement, closed positions, query-only');
