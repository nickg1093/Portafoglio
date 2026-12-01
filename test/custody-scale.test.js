'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {performance}=require('node:perf_hooks'),{DatabaseSync}=require('node:sqlite');
const custody=require('../lib/custody-ledger'),accounting=require('../lib/custody-accounting'),register=require('../lib/custody-register');
const {summary}=require('../lib/custody-summary'),{reportCustody}=require('../lib/portfolio-history'),{createStore}=require('../lib/market-store'),{milanSession}=require('../lib/market-calendar');
const db=new DatabaseSync(':memory:'),now='2026-12-01T10:00:00Z',from='2026-06-01',to='2026-11-30';
for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
db.exec("BEGIN; INSERT INTO financial_intermediaries VALUES(1,'Synthetic',NULL,'Fixture'); INSERT INTO fiscal_relationships VALUES(1,1,'Synthetic','amministrato','Fixture')");
const ins=db.prepare("INSERT INTO instruments(id,ticker,name,isin_held,isin_quote,instrument_type,asset_class,quotation,currency,market_url) VALUES(?,?,?,?,?,'ETF','A','Unità','EUR',?)"),acc=db.prepare("INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(?,?,'EUR','10000','2026-05-29')"),dep=db.prepare("INSERT INTO securities_deposits VALUES(?,1,1,?,'Fixture')"),link=db.prepare("INSERT INTO cash_account_relationships VALUES(?,1,1,'Fixture')");
const buy=db.prepare("INSERT INTO movements(operation_date,sequence_no,settlement_date,instrument_id,account_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES(?,?,?,?,?,'Acquisto','1','100','0','0','0')"),row=db.prepare('SELECT * FROM movements WHERE id=?'),bind=db.prepare('INSERT INTO movement_custody VALUES(?,?,?,?,?)');
const series=[];
for(let i=1;i<=100;i++){const isin='IT'+String(i).padStart(10,'0');ins.run(i,'T'+i,'Synthetic '+i,isin,isin,'https://www.borsaitaliana.it/borsa/etf/scheda/'+isin+'-ETFP.html');series.push(isin+':ETFP:EUR:unit');acc.run(i,'Account '+i);dep.run(i,'Deposit '+i);link.run(i);}
let seq=0;
for(let i=1;i<=100;i++)for(let j=0;j<20;j++){const d=(i+j-1)%100+1,id=Number(buy.run(from,++seq,from,i,d).lastInsertRowid);bind.run(id,d,custody.revision(row.get(id)),'Fixture',now);}
db.exec('COMMIT');
const store=createStore(db);let batch=[],days=0;
for(let t=Date.parse(from);t<=Date.parse(to);t+=86400000){const period=new Date(t).toISOString().slice(0,10);if(!milanSession(period))continue;days++;for(const series_key of series){batch.push({kind:'price',series_key,source:'AUTHORIZED_HISTORY',unit:'unit',fetched_at:now,quality:'verified',metadata:{priceType:'close',splitAdjustment:'raw'},period,value:period===from?'100':'110'});if(batch.length===500){store.write(batch);batch=[];}}}
if(batch.length)store.write(batch);
assert.ok(days<=132);
db.exec('PRAGMA query_only=ON');
const measures={};
function measure(name,fn){const t=performance.now(),r=fn();measures[name]=Math.round(performance.now()-t);return r;}
const c=measure('contextMs',()=>accounting.context(db));assert.equal(c.entries.length,2000);assert.equal(c.revision,register.inventory(db).revision);
const r=measure('replayMs',()=>custody.replayCustody(c.instruments,c.entries,c));assert.equal(r.positions.length,2000);assert.equal(r.complete,true);
const s=measure('summaryMs',()=>summary(db,{now,asOf:to}));assert.equal(s.securities.value,'220000');assert.equal(s.securities.cost,'200000');assert.equal(s.liquidity.value,'800000');assert.equal(s.total,'1020000');
const h=measure('historyMs',()=>reportCustody(db,{now,from,to,frequency:'daily',scope:'portfolio'}));assert.equal(h.points.length,days);assert.equal(h.points[0].value,'1000000');assert.equal(h.points.at(-1).value,'1020000');assert.equal(h.performance.net.profit,'20000');
assert.ok(h.points.every(p=>p.value!=null&&p.coverage.known===2000));assert.equal(h.productionReady,false);
const rssMiB=Math.round(process.memoryUsage().rss/1048576);assert.ok(rssMiB<350,'RSS budget exceeded');assert.ok(measures.historyMs<60000,'History budget exceeded');
console.log('PASS: custody capacity '+JSON.stringify({instruments:100,accounts:100,movements:2000,positions:2000,days,observations:100*days,...measures,rssMiB}));
db.close();
