'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),custody=require('../lib/custody-ledger'),{context}=require('../lib/custody-accounting'),{preview,commit}=require('../lib/custody-rights-preview');
const db=new DatabaseSync(':memory:'),now='2026-12-01T10:00:00Z';
for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
db.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(1,'OLD','Synthetic old','IE00B4L5Y983','ETF','Unità','EUR'),(2,'NEW','Synthetic new','IE00B3RBWM25','ETF','Unità','EUR'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'A','EUR','10000','2026-11-24'); INSERT INTO financial_intermediaries VALUES(1,'Broker',NULL,'Doc'); INSERT INTO fiscal_relationships VALUES(1,1,'A','amministrato','Doc'); INSERT INTO securities_deposits VALUES(1,1,1,'A','Doc'),(2,1,1,'B','Doc'); INSERT INTO cash_account_relationships VALUES(1,1,1,'Doc'); INSERT INTO movements(id,operation_date,sequence_no,settlement_date,instrument_id,account_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES(1,'2026-11-25',1,'2026-11-25',1,1,'Acquisto','10','100','0','0','0'),(2,'2026-11-25',2,'2026-11-25',1,1,'Acquisto','4','200','0','0','0'),(3,'2026-11-25',3,'2026-11-25',2,1,'Acquisto','3','10','0','0','0')");
for(const e of custody.load(db).entries)db.prepare("INSERT INTO movement_custody VALUES(?,?,?,?,?)").run(e.movement.id,e.movement.id===2?2:1,e.revision,'Doc',now);
const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
const snapshot=()=>JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM "'+t+'" ORDER BY 1').all()));
db.exec("UPDATE instruments SET instrument_type='Azione' WHERE id=1; INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency,maturity_date) VALUES(3,'RIGHT','Synthetic right','IT0000000001','Diritto di opzione','Unità','EUR','2026-11-30')");
const exercise={type:'exercise',date:'2026-11-28',settlementDate:'2026-11-28',sequence:1,quantity:'4',documentRef:'Sottoscrizione',reference:'E1',accountId:1,sharesReceived:'2',subscriptionAmount:'100',fees:'1',netDebit:'101'};
const sale={type:'sale',date:'2026-11-29',settlementDate:'2026-11-29',sequence:1,quantity:'2',documentRef:'Vendita',reference:'S1',accountId:1,grossProceeds:'30',fees:'1',tax:'2',netCredit:'27'};
const expiry={type:'expiry',date:'2026-11-30',sequence:1,quantity:'4',documentRef:'Scadenza',reference:'X1'};
const b={revision:context(db).revision,instrumentId:1,rightsInstrumentId:3,allocationDate:'2026-11-27',expiryDate:'2026-11-30',allocationNumerator:1,allocationDenominator:1,exerciseNumerator:1,exerciseDenominator:2,subscriptionPrice:'50',source:'Emittente',reference:'Aumento sintetico',confirmFreeAllocation:true,confirmSameShare:true,deposits:[{depositId:1,rightsReceived:'10',retainedCost:'900',rightsCost:'100',documentRef:'A',actions:[exercise,sale,expiry]},{depositId:2,rightsReceived:'4',retainedCost:'800',rightsCost:'0',documentRef:'B',actions:[{...exercise,reference:'E2',fees:'0',netDebit:'100'}]}]};
const fiscal=require('../lib/custody-fiscal'),zero={taxWithheld:'0',taxableCapital:'0',taxableOther:'0',lossCreated:'0',lossUsed:'0'};
const deferred=process.argv.includes('--deferred'),actual=deferred?'0':'1.04',net=deferred?'29':'27.96',used=deferred?'9':'5',remaining=deferred?'36':'40';
const savedSale={...sale,tax:actual,netCredit:net,...(deferred?{settlementDate:'2026-12-01'}:{})};
const deposits=[{...b.deposits[0],actions:[exercise,savedSale,expiry]},b.deposits[1]];
const evidence=deposits.map(x=>({depositId:x.depositId,relationshipId:1,documentRef:'Fiscale '+x.depositId,sourceFiscalCost:x.depositId===1?'1000':'800',retainedFiscalCost:x.retainedCost,rightsFiscalCost:x.rightsCost,confirmSameHolders:true,confirmDocumentedTreatment:true,...zero,actions:x.actions.map(a=>({reference:a.reference,documentRef:'Documento '+a.reference,costRemoved:x.depositId===2?'0':a.type==='sale'?'20':'40',costAdded:a.type==='exercise'?(x.depositId===1?'141':'100'):'0',...zero,...(a.type==='sale'?{taxableOther:'9',taxWithheld:actual,lossUsed:used,treatment:'ordinary_other'}:a.type==='expiry'?{taxableOther:'-40',lossCreated:'40',treatment:'ordinary_other'}:{})}))}));
const plan={...b,...(deferred?{confirmSettlement:true}:{}),deposits,fiscalEvidence:evidence,actor:'Operatore sintetico',reason:'Riconciliazione',confirmNotPreviouslyRecorded:true};
assert.throws(()=>preview(db,plan,now),/Zainetto fiscale/);
const cert=fiscal.list(db,{now}).certificates[0];
fiscal.save(db,{action:'scope',id:1,relationshipFingerprint:cert.relationshipFingerprint,snapshotFingerprint:cert.snapshotFingerprint,revision:null,asOf:'2026-11-26',losses:[{year:2025,remaining:'5'}],source:'Documento sintetico',reason:'Saldo iniziale',actor:'Operatore',confirm:true},now);
const input={...plan,revision:context(db).revision},before=snapshot();db.exec('PRAGMA query_only=ON');
const p=preview(db,input,now);assert.equal(p.writeSupported,true);assert.equal(p.fiscal.ready,true);assert.deepEqual(p.fiscal.projection.filter(r=>r.components.length).map(r=>[r.operation,r.actual,r.used,r.created]),(deferred?[['Vendita diritti','0','9','0'],['Scadenza diritti','0','0','40']]:[['Scadenza diritti','0','0','40'],['Vendita diritti','1.04','5','0']]));assert.deepEqual(p.fiscal.reconciliation.pools,[[1,'calculated',[{year:2026,expires:2030,remaining}]]]);assert.equal(snapshot(),before);
const bad={...input,fiscalEvidence:[{...evidence[0],actions:[evidence[0].actions[0],{...evidence[0].actions[1],lossUsed:'4'},evidence[0].actions[2]]},evidence[1]]};assert.throws(()=>preview(db,bad,now),/Proiezione fiscale/);
db.exec('PRAGMA query_only=OFF');
db.exec("CREATE TRIGGER fail_tax_rights BEFORE INSERT ON movements WHEN NEW.operation='Vendita diritti' BEGIN SELECT RAISE(ABORT,'forced rollback'); END");assert.throws(()=>commit(db,input,p.approval,now),/forced rollback/);db.exec('DROP TRIGGER fail_tax_rights');assert.equal(snapshot(),before);
const saved=commit(db,input,p.approval,now);assert.equal(saved.status,'staged');const out=fiscal.list(db,{now});assert.equal(out.certificates[0].status,'calculated');assert.deepEqual(out.certificates[0].losses,[{year:2026,expires:2030,remaining}]);assert.equal(out.rows.find(r=>r.operation==='Vendita diritti').netEffective,net);assert.equal(out.rows.find(r=>r.operation==='Vendita diritti').estimated,actual);assert.equal(out.rows.find(r=>r.operation==='Scadenza diritti').created,'40');assert.equal(custody.inspect(db).aggregate.find(x=>x.id===3).realized,'-31');
if(deferred){const ac=require('../lib/custody-accounting'),ctx=context(db),mid=ac.at(db,ctx,'2026-11-30');assert.equal(mid.liquidity.value,'7969');assert.equal(mid.pendingSettlement.length,1);assert.equal(ac.at(db,ctx,'2026-12-01').liquidity.value,'7998');const historical=fiscal.list(db,{now,asOf:'2026-11-30'}).rows.find(r=>r.operation==='Vendita diritti');assert.equal(historical.deferred,true);assert.equal(historical.fiscalDate,'2026-12-01');}
{
 const baseline=snapshot(),engine=require('../lib/custody-event-impact');
 db.exec('PRAGMA query_only=ON');
 const sim=engine.simulate(db,{revision:context(db).revision,movementId:saved.id},now);
 assert.equal(sim.status,'counterfactual_only');assert.equal(sim.event.kind,'rights');assert.equal(sim.writeSupported,false);assert.equal(sim.approval,null);assert.equal(sim.performanceStatus,'not_determined');
 assert.deepEqual(sim.hypothetical.aggregate.map(x=>[x.id,x.qty,x.cost,x.realized]),[[1,'14','1800','0'],[2,'3','30','0'],[3,'0','0','0']]);assert.deepEqual(sim.hypothetical.fiscalPools,[{relationshipId:1,status:'calculated',losses:[{year:2025,expires:2029,remaining:'5'}]}]);assert.equal(sim.fiscalReady,true);
 assert.equal(snapshot(),baseline);db.exec('PRAGMA query_only=OFF');
}
// Cross-event reconciliation: independent capital credit on the same cash account and tax relationship.
if(deferred){
 const ac=require('../lib/custody-accounting'),capital=require('../lib/custody-capital-preview');
 const ctx=context(db),baseline=snapshot(),rightsBefore=custody.inspect(db).aggregate.find(x=>x.id===3);
 const capitalPlan={revision:ctx.revision,instrumentId:2,date:'2026-11-28',settlementDate:'2026-12-01',confirmSettlement:true,source:'Emittente',reference:'Rimborso incrociato',confirmQuantityUnchanged:true,confirmCapitalReduction:true,actor:'Operatore sintetico',reason:'Riconciliazione incrociata',confirmNotPreviouslyRecorded:true,deposits:[{depositId:1,accountId:1,gross:'10',tax:'0',net:'10',costAfter:'20',documentRef:'Capitale',creditRef:'Ricezione capitale'}],fiscalEvidence:[{depositId:1,relationshipId:1,documentRef:'Fiscale capitale',sourceFiscalCost:'30',residualFiscalCost:'20',capitalReturned:'10',...zero,confirmSameHolders:true,confirmCapitalOnly:true}]};
 db.exec('PRAGMA query_only=ON');
 const p2=capital.preview(db,capitalPlan,now);assert.equal(p2.writeSupported,true);assert.equal(p2.cashReady,true);assert.equal(snapshot(),baseline);
 db.exec('PRAGMA query_only=OFF');
 assert.throws(()=>capital.commit(db,{...capitalPlan,reason:'Modificato'},p2.approval,now),/conferma/i);
 assert.equal(snapshot(),baseline);
 db.exec("CREATE TRIGGER fail_cross_event BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'forced cross-event rollback'); END");
 assert.throws(()=>capital.commit(db,capitalPlan,p2.approval,now),/forced cross-event rollback/);
 db.exec('DROP TRIGGER fail_cross_event');assert.equal(snapshot(),baseline);
 const savedCapital=capital.commit(db,capitalPlan,p2.approval,now);assert.equal(savedCapital.status,'staged');
 const current=context(db),mid=ac.at(db,current,'2026-11-30'),end=ac.at(db,current,'2026-12-01');
 assert.equal(mid.liquidity.value,'7969');assert.equal(mid.pendingSettlement.length,2);
 assert.equal(end.liquidity.value,'8008');assert.equal(end.pendingSettlement.length,0);
 const positions=custody.inspect(db).aggregate;
 assert.deepEqual(positions.find(x=>x.id===3),rightsBefore);
 assert.equal(positions.find(x=>x.id===2).qty,'3');assert.equal(positions.find(x=>x.id===2).cost,'20');
 const taxes=fiscal.list(db,{now});
 assert.deepEqual(taxes.certificates[0].losses,[{year:2026,expires:2030,remaining:'36'}]);
 assert.equal(taxes.rows.find(x=>x.movementId===savedCapital.id).netEffective,'10');
 assert.equal(taxes.rows.find(x=>x.operation==='Vendita diritti').netEffective,'29');
 assert.throws(()=>capital.preview(db,{...capitalPlan,revision:current.revision},now),/già registrato/);
 assert.equal(db.prepare('PRAGMA foreign_key_check').get(),undefined);
 console.log('PASS: cross-event rights and capital reconciliation, shared cash and tax scope, historical settlement, stale approval and atomic rollback');
}
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();console.log('PASS: rights documented gains/losses, actual tax, existing pool, loss consumption/creation, read-only and atomic rollback');
