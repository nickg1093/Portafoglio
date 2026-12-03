'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),acc=require('../lib/custody-accounting'),reg=require('../lib/custody-register'),cash=require('../lib/custody-cash'),{summary}=require('../lib/custody-summary'),sim=require('../lib/portfolio-simulation'),{createStore}=require('../lib/market-store');
const db=new DatabaseSync(':memory:'),now='2026-12-01T10:00:00Z',later='2026-12-01T10:01:00Z';
for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
db.exec("INSERT INTO instruments(id,ticker,name,isin_held,isin_quote,instrument_type,asset_class,quotation,currency,market_url) VALUES(1,'ETF','Synthetic','IE00B4L5Y983','IE00B4L5Y983','ETF','A','Unità','EUR','https://www.borsaitaliana.it/borsa/etf/scheda/IE00B4L5Y983.html'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'A','EUR','1000','2025-12-31'),(2,'B','EUR','500','2025-12-31'); INSERT INTO financial_intermediaries VALUES(1,'A',NULL,'Doc'),(2,'B',NULL,'Doc'); INSERT INTO fiscal_relationships VALUES(1,1,'A','amministrato','Doc'),(2,2,'B','amministrato','Doc'); INSERT INTO securities_deposits VALUES(1,1,1,'A','Doc'),(2,2,2,'B','Doc'); INSERT INTO cash_account_relationships VALUES(1,1,1,'Doc'),(2,2,2,'Doc')");
const request=(depositId,operation,quantity,price,day,settlement=day,extra={})=>({revision:reg.inventory(db).revision,depositId,actor:'Operatore sintetico',source:'Eseguito',reason:'Verifica',fields:{operation_date:day,settlement_date:settlement,instrument_id:1,account_id:depositId,operation,quantity,price,commission_eur:'0',tobin_eur:'0',actual_tax_eur:'0',...extra}});
const apply=b=>acc.commit(db,b,acc.preview(db,b,now).approval,later);
apply(request(1,'Acquisto','10','10','2026-01-05'));apply(request(2,'Acquisto','5','20','2026-01-06'));
const store=createStore(db),quote={kind:'price',series_key:'IE00B4L5Y983:ETFP:EUR:unit',source:'AUTHORIZED_HISTORY',unit:'unit',fetched_at:'2026-11-30T20:00:00Z',quality:'verified',metadata:{priceType:'close',splitAdjustment:'raw'},period:'2026-11-30',value:'30'};
store.write([quote]);
const read=()=>summary(db,{now}),li=()=>cash.list(db,{now});
const snapshot=()=>JSON.stringify(['accounts','movements','movement_custody','cash_account_relationships','account_balances','audit_log','market_observations'].map(t=>db.prepare('SELECT * FROM '+t).all()));
let r=read();assert.equal(r.positions.length,2);assert.equal(r.aggregate.length,1);assert.equal(r.aggregate[0].quantity,'15');assert.equal(r.securities.value,'450');assert.equal(r.securities.cost,'200');assert.equal(r.total,'1750');assert.equal(r.performance,null);assert.equal(r.tax,null);
{
 const alternate={...quote,source:'BROKER_EXPORT',value:'31',observed_at:'2026-11-30T17:00:00Z'};
 const inspect=()=>read();
 store.write([{...alternate,quality:'provisional'}]);
 assert.equal(inspect().securities.value,'450');
 store.write([alternate]);const conflict=inspect();
 assert.equal(conflict.securities.value,null);assert.equal(conflict.total,null);
 assert.ok(conflict.positions.every(x=>x.value===null&&x.price===null&&x.priceStatus==='conflict'&&x.reason==='PRICE_CONFLICT'));
 const clear=()=>db.exec("DELETE FROM market_observations WHERE source='BROKER_EXPORT'");
 clear();store.write([{...alternate,unit:'nominal100'}]);assert.equal(inspect().securities.value,'450');
 clear();store.write([{...alternate,fetched_at:'2026-12-02T10:00:00Z'}]);assert.equal(inspect().securities.value,'450');
 clear();store.write([{...alternate,value:quote.value}]);assert.equal(inspect().securities.value,'450');
 clear();
}

const b={revision:li().revision,actor:'Operatore sintetico',source:'Estratto conto',reason:'Giroconto documentato',request:{action:'event',operation:'Trasferimento interno',date:'2026-11-30',accountId:1,destinationId:2,amount:'50'}};
const old=snapshot(),p=cash.preview(db,b,now);assert.equal(snapshot(),old);assert.equal(p.after.accounts.find(a=>a.id===1).value,'850');assert.equal(p.after.accounts.find(a=>a.id===2).value,'450');assert.equal(p.after.value,'1300');
assert.throws(()=>cash.commit(db,b,'f'.repeat(64),later),/Conferma/);assert.equal(snapshot(),old);
db.exec("CREATE TRIGGER fail_leg BEFORE INSERT ON movements WHEN NEW.operation='Trasferimento entrata' BEGIN SELECT RAISE(ABORT,'forced rollback'); END");
assert.throws(()=>cash.commit(db,b,p.approval,later),/forced rollback/);assert.equal(snapshot(),old);db.exec('DROP TRIGGER fail_leg');
assert.equal(cash.commit(db,b,p.approval,later).ok,true);assert.equal(read().total,'1750');assert.throws(()=>cash.commit(db,b,p.approval,later),/Archivio cambiato/);
assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE entity='cash_event' AND actor='Operatore sintetico'").get().n,1);
const event=li().events.find(e=>e.operation==='Trasferimento interno');assert.equal(event.valid,true);assert.equal(event.editable,true);
const correction={...b,revision:li().revision,reason:'Rettifica documentata',request:{...b.request,id:event.id,revision:event.revision,amount:'60'}};
const cp=cash.preview(db,correction,now);cash.commit(db,correction,cp.approval,later);assert.equal(li().liquidity.accounts.find(a=>a.id===1).value,'840');assert.equal(read().total,'1750');
const revert={...correction,revision:li().revision,request:{...correction.request,revision:li().events.find(e=>e.id===event.id).revision,amount:'50'}};
cash.commit(db,revert,cash.preview(db,revert,now).approval,later);assert.equal(li().liquidity.accounts.find(a=>a.id===1).value,'850');
const newAccount={revision:li().revision,actor:b.actor,source:b.source,reason:'Apertura documentata',intermediaryId:1,fiscalRelationshipId:1,request:{action:'account',name:'C',openingBalance:'200',openingDate:'2026-11-30'}};
const ap=cash.preview(db,newAccount,now);cash.commit(db,newAccount,ap.approval,later);assert.equal(db.prepare('SELECT intermediary_id FROM cash_account_relationships WHERE account_id=?').get(ap.id).intermediary_id,1);assert.equal(read().total,'1950');
// Documented observation: append-only, rollback-only preview, no changes
// to holdings or cash movements; differences remain visible, not plugs.
const obs={revision:li().revision,actor:b.actor,source:'Synthetic independent closing statement',reason:'Closing balance check',request:{action:'observation',accountId:1,asOf:'2026-12-01',balance:'850.00'}};
const obsBefore=snapshot(),op=cash.preview(db,obs,now);
assert.equal(snapshot(),obsBefore);assert.equal(op.observation.balance,'850');assert.equal(op.after.accounts[0].value,'850');
assert.throws(()=>cash.commit(db,obs,'f'.repeat(64),later),/Conferma/);assert.equal(snapshot(),obsBefore);
cash.commit(db,obs,op.approval,later);assert.equal(li().liquidity.accounts[0].observation.balance,'850');assert.equal(read().total,'1950');
assert.throws(()=>cash.preview(db,{...obs,revision:li().revision},now),/già registrata/);
const mismatch={...obs,revision:li().revision,source:'Synthetic statement discrepancy',request:{...obs.request,balance:'851'}};
const mp=cash.preview(db,mismatch,now);assert.equal(mp.after.accounts[0].status,'conflict');assert.equal(mp.after.value,null);
cash.commit(db,mismatch,mp.approval,later);
const corrected={...obs,revision:li().revision,source:'Synthetic corrected closing statement'};
cash.commit(db,corrected,cash.preview(db,corrected,now).approval,later);
assert.equal(db.prepare('SELECT count(*) n FROM account_balances').get().n,3);
assert.equal(read().total,'1950');
assert.throws(()=>cash.preview(db,{...obs,revision:li().revision,request:{...obs.request,asOf:'2026-12-02'}},now),/futura/);
const q={instrumentId:1,depositId:1,accountId:1,operation:'Vendita',settlementDate:'2026-12-03',quantity:'2',price:'30',commission:'0',tobin:'0',fiscal:{mode:'amount',tax:'0',source:'Scenario'}};
const run=b=>sim.simulateCustody(db,b,{now}),frozen=snapshot();db.exec('PRAGMA query_only=ON');
r=run(q);assert.equal(r.positionBefore.qty,'10');assert.equal(r.positionAfter.qty,'8');assert.equal(r.calculation.realized,'40');assert.equal(r.cash.after,'910');assert.equal(r.allocation.before,'450');assert.equal(r.allocation.after,'390');
assert.throws(()=>run({...q,quantity:'11'}),/superiore/);assert.throws(()=>run({...q,accountId:2}),/intermediario/);
assert.equal(run({...q,depositId:2,accountId:2}).calculation.realized,'20');
assert.equal(run({...q,operation:'Acquisto',quantity:null,budget:'65',lot:'1'}).quantity,'2');assert.equal(run({...q,fiscal:null}).cash.after,null);
assert.equal(sim.listCustody(db,{now}).instruments[0].positions.length,2);assert.equal(snapshot(),frozen);db.exec('PRAGMA query_only=OFF');
apply(request(1,'Acquisto','1','10','2026-11-30','2026-12-02'));
r=read();assert.equal(r.total,null);assert.equal(r.pendingSettlement.length,1);assert.equal(run(q).cash.after,null);
db.exec('DELETE FROM market_observations');store.write([{...quote,period:'2026-11-27'}]);assert.equal(read().securities.value,null);
db.exec('DELETE FROM market_observations');store.write([{...quote,metadata:{priceType:'close',splitAdjustment:'adjusted'}}]);assert.equal(read().securities.value,null);
// Test on a synthetic batch only; one bad row must roll back the entire lot.
const doc={sha256:'a'.repeat(64),account:'Synthetic account',sheet:null,rows:[
 {line:10,protocol:'P10',operation:'Versamento',date:'2026-10-01',settlementDate:'2026-10-01',amount:'30'},
 {line:11,protocol:'P11',operation:'Imposta di bollo',date:'2026-10-02',settlementDate:'2026-09-30',amount:'4'}
]};
const batch={revision:li().revision,statementSha256:doc.sha256,statementAccount:doc.account,accountId:1,rows:[10,11],actor:'Synthetic',mappingEvidence:'Synthetic account mapping',reason:'Synthetic documentary import',confirmExternalFunding:true};
const stable=snapshot();
assert.throws(()=>cash.batchPreview(db,{...batch,confirmExternalFunding:false},doc,now),/perimetro/);
assert.throws(()=>cash.batchPreview(db,{...batch,rows:[10,10]},doc,now),/Righe/);
assert.throws(()=>cash.batchPreview(db,batch,{...doc,sha256:'b'.repeat(64)},now),/Estratto/);
const invalid={...doc,rows:[doc.rows[0],{...doc.rows[1],amount:'0'}]};
assert.throws(()=>cash.batchPreview(db,batch,invalid,now),/Importo/);assert.equal(snapshot(),stable);
const preview=cash.batchPreview(db,batch,doc,now);assert.equal(preview.inserted.length,2);assert.equal(snapshot(),stable);
assert.throws(()=>cash.batchCommit(db,batch,doc,'f'.repeat(64),later),/Conferma/);assert.equal(snapshot(),stable);
cash.batchCommit(db,batch,doc,preview.approval,later);
assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE entity='cash_batch_row'").get().n,2);
assert.throws(()=>cash.batchPreview(db,{...batch,revision:li().revision},doc,now),/già registrata/);
assert.ok(li().events.filter(e=>preview.inserted.some(r=>r.id===e.id)).every(e=>!e.editable));
const overlap={...doc,sha256:'b'.repeat(64),rows:[{...doc.rows[0],line:40}]};
assert.throws(()=>cash.batchPreview(db,{...batch,revision:li().revision,statementSha256:overlap.sha256,rows:[40]},overlap,now),/già registrata/);
const pair={...doc,sha256:'c'.repeat(64),rows:[{line:20,protocol:'P20',operation:'Versamento',date:'2026-10-04',settlementDate:'2026-10-04',amount:'7'},{line:21,protocol:'P21',operation:'Versamento',date:'2026-10-04',settlementDate:'2026-10-04',amount:'7.00'}]};
const pairPlan={...batch,revision:li().revision,statementSha256:pair.sha256,rows:[20,21]};
const frozenPair=snapshot();assert.throws(()=>cash.batchPreview(db,pairPlan,pair,now),/protocolli distinti/);assert.equal(snapshot(),frozenPair);
assert.throws(()=>cash.batchPreview(db,pairPlan,{...pair,rows:[pair.rows[0],{...pair.rows[1],protocol:'P20'}]},now),/Protocollo duplicato/);
const confirmed={...pairPlan,confirmDistinctProtocols:true},pp=cash.batchPreview(db,confirmed,pair,now);
cash.batchCommit(db,confirmed,pair,pp.approval,later);assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE entity='cash_batch_row'").get().n,4);
const existingDoc={...doc,sha256:'d'.repeat(64),rows:[{...pair.rows[0],line:50,protocol:'P50'}]};
assert.throws(()=>cash.batchPreview(db,{...confirmed,revision:li().revision,statementSha256:existingDoc.sha256,rows:[50]},existingDoc,now),/duplicato preesistente/);
// A new export cannot remap an already documented external cash account.
const remapDoc={...doc,sha256:'e'.repeat(64),rows:[{...doc.rows[0],line:60,protocol:'P60',amount:'9'}]};
const remapPlan={...batch,revision:li().revision,statementSha256:remapDoc.sha256,accountId:2,rows:[60]};
const beforeRemap=snapshot();
assert.throws(()=>cash.batchPreview(db,remapPlan,remapDoc,now),/altro conto del registro/);
assert.equal(snapshot(),beforeRemap);
const sameMapping={...remapPlan,accountId:1};
assert.equal(cash.batchPreview(db,sameMapping,remapDoc,now).inserted.length,1);
assert.equal(snapshot(),beforeRemap);
// Legacy entries without a statement-account identity cannot authorize a
// different export. They must be reviewed rather than silently remapped.
const legacyId=db.prepare("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)").run(now,'Synthetic','cash_batch_row','legacy','create',JSON.stringify({statementSha256:'0'.repeat(64),line:90,accountId:1})).lastInsertRowid;
assert.throws(()=>cash.batchPreview(db,{...sameMapping,revision:li().revision},remapDoc,now),/Lotto storico senza identità/);
db.prepare('DELETE FROM audit_log WHERE id=?').run(legacyId);
db.exec("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES('2026-12-01T10:00:00Z','Synthetic','production_release','synthetic','authorize','{}')");
assert.throws(()=>cash.batchPreview(db,{...confirmed,revision:li().revision},pair,now),/prima del rilascio/);
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();
console.log('PASS: v3 cash atomic transfer and opening, custody valuation, shared simulation, independent cost, aggregate allocation, pending and stale guards, read-only scenario');
