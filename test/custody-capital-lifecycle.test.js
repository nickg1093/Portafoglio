'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),custody=require('../lib/custody-ledger'),{context}=require('../lib/custody-accounting'),{preview,commit}=require('../lib/custody-capital-preview');
const db=new DatabaseSync(':memory:'),now='2026-12-01T10:00:00Z';
for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
db.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(1,'OLD','Synthetic old','IE00B4L5Y983','ETF','Unità','EUR'),(2,'NEW','Synthetic new','IE00B3RBWM25','ETF','Unità','EUR'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'A','EUR','10000','2026-11-24'); INSERT INTO financial_intermediaries VALUES(1,'Broker',NULL,'Doc'); INSERT INTO fiscal_relationships VALUES(1,1,'A','amministrato','Doc'); INSERT INTO securities_deposits VALUES(1,1,1,'A','Doc'),(2,1,1,'B','Doc'); INSERT INTO cash_account_relationships VALUES(1,1,1,'Doc'); INSERT INTO movements(id,operation_date,sequence_no,settlement_date,instrument_id,account_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES(1,'2026-11-25',1,'2026-11-25',1,1,'Acquisto','10','100','0','0','0'),(2,'2026-11-25',2,'2026-11-25',1,1,'Acquisto','4','200','0','0','0'),(3,'2026-11-25',3,'2026-11-25',2,1,'Acquisto','3','10','0','0','0')");
for(const e of custody.load(db).entries)db.prepare("INSERT INTO movement_custody VALUES(?,?,?,?,?)").run(e.movement.id,e.movement.id===2?2:1,e.revision,'Doc',now);
const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
const snapshot=()=>JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM "'+t+'" ORDER BY 1').all()));
const b={revision:context(db).revision,instrumentId:1,date:'2026-11-27',source:'Emittente',reference:'Rimborso sintetico',confirmQuantityUnchanged:true,confirmCapitalReduction:true,deposits:[{depositId:1,accountId:1,gross:'100',tax:'0',net:'100',costAfter:'900',documentRef:'A',creditRef:'Estratto A'},{depositId:2,accountId:1,gross:'80',tax:'2',net:'78',costAfter:'720',documentRef:'B',creditRef:'Estratto B'}]};
const acc=require('../lib/custody-accounting'),tax=require('../lib/custody-fiscal');
const pending={...b,confirmPending:true,deposits:b.deposits.map(({creditRef,...x})=>({...x,claimRef:creditRef,tax:'0',net:x.gross}))};
const evidence=pending.deposits.map(x=>({depositId:x.depositId,relationshipId:1,documentRef:'Fiscale '+x.depositId,sourceFiscalCost:x.depositId===1?'1000':'800',residualFiscalCost:x.costAfter,capitalReturned:x.gross,taxWithheld:'0',taxableCapital:'0',taxableOther:'0',lossCreated:'0',lossUsed:'0',confirmSameHolders:true,confirmCapitalOnly:true}));
const plan={...pending,fiscalEvidence:evidence,actor:'Operatore sintetico',reason:'Credito documentato',confirmNotPreviouslyRecorded:true};
const before=snapshot();db.exec('PRAGMA query_only=ON');const p=preview(db,plan,now);assert.equal(p.writeSupported,true);assert.equal(p.creditStatus,'pending');assert.equal(p.net,null);assert.equal(p.taxRecorded,null);assert.deepEqual(p.accountCredits,[]);assert.equal(snapshot(),before);db.exec('PRAGMA query_only=OFF');
assert.throws(()=>preview(db,{...plan,settlementDate:'2026-12-01'},now),/Stato/);
const saved=commit(db,plan,p.approval,now);assert.equal(saved.event.status,'pending');let c=context(db),a=acc.at(db,c,'2026-12-01');assert.equal(a.aggregate[0].cost,'1620');assert.equal(a.liquidity.value,'8170');assert.equal(a.unknownSettlement.length,2);
assert.ok(c.entries.filter(e=>e.capital).every(e=>e.movement.settlement_date===null&&e.movement.actual_tax_eur===null));
const rows=tax.list(db,{now}).rows.filter(r=>r.operation==='Rimborso parziale capitale');assert.equal(rows.length,2);assert.ok(rows.every(r=>r.effective===null&&r.status==='pending'&&r.cashDateConfirmed===false));
{const sim=require('../lib/custody-event-impact').simulate(db,{revision:c.revision,movementId:saved.id},now);assert.equal(sim.status,'simulation_blocked');assert.equal(sim.writeSupported,false);}
const buy={revision:c.revision,depositId:1,source:'Eseguito',reason:'Test',actor:'Operatore',fields:{operation_date:'2026-12-01',settlement_date:'2026-12-01',instrument_id:1,account_id:1,operation:'Acquisto',quantity:'1',price:'100',commission_eur:'0',tobin_eur:'0',actual_tax_eur:'0'}};
assert.throws(()=>acc.preview(db,buy,now),/Replay/);
const receipt={kind:'receive',revision:c.revision,eventId:saved.id,date:'2026-12-01',source:'Estratto',reason:'Accredito effettivo',actor:'Altro operatore',confirmReceipt:true,receipts:pending.deposits.map(x=>({depositId:x.depositId,net:x.net,tax:'0',creditRef:'Ricezione '+x.depositId}))};
const snap=snapshot();assert.throws(()=>preview(db,{...receipt,receipts:[{...receipt.receipts[0],net:'99'},receipt.receipts[1]]},now),/divergente/);assert.throws(()=>preview(db,{...receipt,date:'2026-12-02'},now),/Data accredito/);
const rp=preview(db,receipt,now);assert.equal(rp.writeSupported,true);assert.equal(rp.cashChecks[0].after,'8350');assert.equal(snapshot(),snap);
db.exec("CREATE TRIGGER fail_received BEFORE INSERT ON audit_log WHEN NEW.action='receive' BEGIN SELECT RAISE(ABORT,'forced rollback'); END");assert.throws(()=>commit(db,receipt,rp.approval,now),/forced rollback/);db.exec('DROP TRIGGER fail_received');assert.equal(snapshot(),snap);
const result=commit(db,receipt,rp.approval,'2026-12-01T10:01:00Z');assert.equal(result.event.status,'received');c=context(db);assert.equal(acc.at(db,c,'2026-11-30').liquidity.value,'8170');assert.equal(acc.at(db,c,'2026-11-30').pendingSettlement.length,2);assert.equal(acc.at(db,c,'2026-12-01').liquidity.value,'8350');assert.equal(acc.at(db,c,'2026-12-01').unknownSettlement.length,0);
{
 const baseline=snapshot(),engine=require('../lib/custody-event-impact');
 db.exec('PRAGMA query_only=ON');
 const sim=engine.simulate(db,{revision:context(db).revision,movementId:saved.id},now);
 assert.equal(sim.status,'counterfactual_only');assert.equal(sim.event.kind,'capital');assert.equal(sim.writeSupported,false);assert.equal(sim.approval,null);assert.equal(sim.performanceStatus,'not_determined');
 assert.equal(sim.hypothetical.aggregate[0].cost,'1800');assert.equal(sim.hypothetical.accountFlows[0].net,'-1830');assert.equal(sim.before.accountFlows[0].net,'-1650');assert.equal(sim.fiscalReady,false);
 assert.equal(snapshot(),baseline);db.exec('PRAGMA query_only=OFF');
}
assert.throws(()=>preview(db,{...receipt,revision:c.revision},now),/non più pendente/);
db.exec('BEGIN');db.prepare("DELETE FROM audit_log WHERE entity=? AND action='open'").run(custody.CAPITAL);assert.throws(()=>custody.inspect(db),/LIFECYCLE/);db.exec('ROLLBACK');
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();console.log('PASS: pending capital claim, no premature cash or tax, immutable receipt audit, rollback and historical settlement');
