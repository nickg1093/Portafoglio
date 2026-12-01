'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),{createStore}=require('../lib/market-store'),custody=require('../lib/custody-ledger'),v=require('../lib/instrument-versions'),{summary}=require('../lib/custody-summary'),{reportCustody}=require('../lib/portfolio-history'),{listCustody}=require('../lib/portfolio-simulation');
const db=new DatabaseSync(':memory:'),now='2026-12-01T10:00:00Z';
for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
db.exec("INSERT INTO instruments(id,ticker,name,isin_held,isin_quote,instrument_type,asset_class,quotation,currency,ter,market_url) VALUES(1,'ABC','Synthetic','IE00B4L5Y983','IE00B4L5Y983','ETF','A','Unità','EUR','0.002','https://www.borsaitaliana.it/borsa/etf/scheda/IE00B4L5Y983-ETFP.html'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'A','EUR','1000','2026-11-24'); INSERT INTO financial_intermediaries VALUES(1,'A',NULL,'Doc'); INSERT INTO fiscal_relationships VALUES(1,1,'A','amministrato','Doc'); INSERT INTO securities_deposits VALUES(1,1,1,'A','Doc'); INSERT INTO cash_account_relationships VALUES(1,1,1,'Doc'); INSERT INTO movements(id,operation_date,sequence_no,settlement_date,instrument_id,account_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES(1,'2026-11-25',1,'2026-11-25',1,1,'Acquisto','2','100','0','0','0')");
db.prepare("INSERT INTO movement_custody VALUES(1,1,?,'Doc',?)").run(custody.revision(db.prepare('SELECT * FROM movements').get()),now);
const store=createStore(db),p={kind:'price',series_key:'IE00B4L5Y983:ETFP:EUR:unit',source:'AUTHORIZED_HISTORY',unit:'unit',fetched_at:now,quality:'verified',metadata:{priceType:'close',splitAdjustment:'raw'}};
store.write([{...p,period:'2026-11-25',value:'100'},{...p,period:'2026-11-27',value:'110'},{...p,period:'2026-11-30',value:'120'},{...p,series_key:'IE00B4L5Y983:MTAA:EUR:unit',period:'2026-11-30',value:'125'}]);
const state=()=>JSON.stringify(['instruments','movements','movement_custody','accounts','market_observations'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY 1').all()));
const original=state(),read=opts=>v.list(db,1,{asOf:'2026-11-30',...opts}),s=day=>summary(db,{now,asOf:day}),h=()=>reportCustody(db,{now,from:'2026-11-25',to:'2026-11-30',scope:'securities',frequency:'daily',reference:'1'});
const meta={instrumentId:1,source:'Documento sintetico',reason:'Condizioni documentate',actor:'Operatore sintetico'};
function add(b){const req={...meta,revision:read().revision,...b},p=v.preview(db,req,now);return v.commit(db,req,p.approval,now);}
function activation(a,extra={}){return {...meta,revision:read().revision,versionDigest:a.digest,confirmEquivalent:true,...extra};}
function apply(a){const b=activation(a),p=v.previewActivation(db,b);return v.activate(db,b,p.approval,now);}
assert.equal(s('2026-11-30').securities.value,'240');
const base=add({action:'baseline',effectiveFrom:'2026-11-25'});
assert.equal(s('2026-11-30').securities.value,null);
apply(base);assert.equal(s('2026-11-30').securities.value,'240');
const next=add({action:'change',effectiveFrom:'2026-11-30',fields:{market_url:'https://www.borsaitaliana.it/borsa/azioni/scheda/IE00B4L5Y983.html',ter:'0.003'}});
assert.equal(s('2026-11-27').securities.value,'220');assert.equal(s('2026-11-30').securities.value,null);
assert.throws(()=>v.previewActivation(db,activation(next,{confirmEquivalent:false})),/equivalenza/);
const req=activation(next),pre=v.previewActivation(db,req);assert.throws(()=>v.activate(db,{...req,actor:'Altro'},pre.approval,now),/Conferma/);
db.exec('PRAGMA query_only=ON');assert.equal(v.previewActivation(db,req).approval,pre.approval);db.exec('PRAGMA query_only=OFF');
const activated=v.activate(db,req,pre.approval,now);
assert.equal(read().applied,true);assert.equal(read({recordedThrough:activated.auditId-1}).applied,false);
assert.equal(s('2026-11-30').securities.value,'250');assert.equal(s('2026-11-30').positions[0].ter,'0.003');assert.equal(s('2026-11-27').securities.value,'220');
const history=h();assert.equal(history.points[0].value,'200');assert.equal(history.points.at(-1).value,'250');assert.equal(history.performance.net.profit,null);assert.ok(history.points.every(p=>p.referenceValue==null));assert.equal(v.timeline(db,1,'2026-11-25','2026-11-30').changed,true);
assert.equal(listCustody(db,{now}).instruments[0].quote.price.value,'125');
assert.equal(state(),original);
const economic=add({action:'change',effectiveFrom:'2026-12-02',fields:{target_weight:'0.5'}});
assert.throws(()=>v.previewActivation(db,activation(economic)),/economiche/);
assert.equal(v.economicPending(db,1,'2026-12-01'),false);assert.equal(v.economicPending(db,1,'2026-12-02'),true);assert.equal(s('2026-11-30').securities.value,'250');
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();
console.log('PASS: explicit temporal market activation, as-of price identity, no stale fallback, discontinuity blocks returns, unsupported economic changes, no ledger mutation');
