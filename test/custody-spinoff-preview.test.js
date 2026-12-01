'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),custody=require('../lib/custody-ledger'),{context}=require('../lib/custody-accounting'),{preview,commit}=require('../lib/custody-spinoff-preview');
const db=new DatabaseSync(':memory:'),now='2026-12-01T10:00:00Z';
for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
db.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(1,'OLD','Synthetic old','IE00B4L5Y983','ETF','Unità','EUR'),(2,'NEW','Synthetic new','IE00B3RBWM25','ETF','Unità','EUR'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'A','EUR','10000','2026-11-24'); INSERT INTO financial_intermediaries VALUES(1,'Broker',NULL,'Doc'); INSERT INTO fiscal_relationships VALUES(1,1,'A','amministrato','Doc'); INSERT INTO securities_deposits VALUES(1,1,1,'A','Doc'),(2,1,1,'B','Doc'); INSERT INTO cash_account_relationships VALUES(1,1,1,'Doc'); INSERT INTO movements(id,operation_date,sequence_no,settlement_date,instrument_id,account_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES(1,'2026-11-25',1,'2026-11-25',1,1,'Acquisto','10','100','0','0','0'),(2,'2026-11-25',2,'2026-11-25',1,1,'Acquisto','4','200','0','0','0'),(3,'2026-11-25',3,'2026-11-25',2,1,'Acquisto','3','10','0','0','0')");
for(const e of custody.load(db).entries)db.prepare("INSERT INTO movement_custody VALUES(?,?,?,?,?)").run(e.movement.id,e.movement.id===2?2:1,e.revision,'Doc',now);
const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
const snapshot=()=>JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM "'+t+'" ORDER BY 1').all()));
const b={revision:context(db).revision,fromInstrumentId:1,toInstrumentId:2,date:'2026-11-27',numerator:1,denominator:2,source:'Synthetic document',reference:'Spin-off',confirmNoCash:true,confirmCostContinuity:true,confirmSourceQuantityUnchanged:true,deposits:[{depositId:1,receivedQuantity:'5',sourceCostAfter:'700',allocatedCost:'300',documentRef:'A'},{depositId:2,receivedQuantity:'2',sourceCostAfter:'600',allocatedCost:'200',documentRef:'B'}]};
const before=snapshot();db.exec('PRAGMA query_only=ON');
const p=preview(db,b,now);
assert.equal(p.status,'preview_only');assert.equal(p.writeSupported,false);assert.equal(p.replayVerified,true);assert.deepEqual(p.positionsAfter.map(x=>[x.instrumentId,x.depositId,x.qty,x.cost]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]),[[1,1,'10','700'],[1,2,'4','600'],[2,1,'8','330'],[2,2,'2','200']]);assert.equal(p.taxStatus,'not_determined');assert.equal(p.performanceStatus,'not_determined');assert.equal(p.expectedCashDelta,'0');
assert.deepEqual(p.legs.map(l=>[l.depositId,l.sourceQuantityAfter,l.sourceCostAfter,l.receivedQuantity,l.allocatedCost,l.targetQuantityAfter,l.targetCostAfter]),[[1,'10','700','5','300','8','330'],[2,'4','600','2','200','2','200']]);
assert.equal(p.costBefore,'1830');assert.equal(p.costAfter,'1830');assert.equal(p.costAllocated,'500');
assert.throws(()=>preview(db,{...b,revision:'stale'},now),/Archivio cambiato/);
assert.throws(()=>preview(db,{...b,confirmSourceQuantityUnchanged:false},now),/Conferme/);
assert.throws(()=>preview(db,{...b,confirmNoCash:false},now),/Conferme/);
assert.throws(()=>preview(db,{...b,toInstrumentId:1},now),/distinti/);
assert.throws(()=>preview(db,{...b,date:'2026-12-02'},now),/futuro/);
assert.throws(()=>preview(db,{...b,date:'2026-11-25'},now),/contestuali/);
assert.throws(()=>preview(db,{...b,deposits:[b.deposits[0]]},now),/tutti i depositi/);
assert.throws(()=>preview(db,{...b,deposits:[b.deposits[0],b.deposits[0]]},now),/duplicato/);
assert.throws(()=>preview(db,{...b,denominator:3},now),/18 decimali/);
for(const [field,value,pattern] of [['receivedQuantity','4',/Quantità/],['sourceCostAfter','701',/Ripartizione/],['allocatedCost','301',/Ripartizione/],['allocatedCost','-1',/Decimale/],['documentRef','',/Evidenza/],['allocatedCost','0.0000000000000000001',/Decimale/]]){
 assert.throws(()=>preview(db,{...b,deposits:[{...b.deposits[0],[field]:value},b.deposits[1]]},now),pattern);
}
const edge=preview(db,{...b,deposits:[{...b.deposits[0],allocatedCost:'0',sourceCostAfter:'1000'},{...b.deposits[1],allocatedCost:'800',sourceCostAfter:'0'}]},now);
assert.equal(edge.costAllocated,'800');assert.equal(edge.costBefore,edge.costAfter);
const evidence=b.deposits.map(x=>({depositId:x.depositId,relationshipId:1,documentRef:'Fiscale '+x.depositId,sourceFiscalCost:x.depositId===1?'1000':'800',sourceFiscalCostAfter:x.sourceCostAfter,receivedFiscalCost:x.allocatedCost,taxWithheld:'0',realizedTaxable:'0',lossCreated:'0',lossUsed:'0',confirmContinuity:true,confirmSameHolders:true}));
const fp=preview(db,{...b,fiscalEvidence:evidence},now);assert.equal(fp.taxStatus,'documented_restricted_case');assert.equal(fp.fiscal.ready,true);assert.equal(fp.fiscal.projection.length,4);assert.ok(fp.fiscal.projection.every(r=>r.effective==='0'&&r.netEffective==='0'&&r.components.length===0));
assert.equal(fp.performanceReview.internalLegs,4);assert.equal(fp.performanceStatus,'scope_reviewed');assert.ok(fp.performanceReview.blockedScopes.some(x=>x.scope==='instrument:1'));assert.ok(!fp.performanceReview.blockedScopes.some(x=>x.scope==='securities'));assert.equal(fp.writeSupported,false);
for(const [field,value,pattern] of [['relationshipId',2,/Continuità fiscale/],['sourceFiscalCost','999',/Base fiscale/],['sourceFiscalCostAfter','699',/Base fiscale/],['receivedFiscalCost','301',/Base fiscale/],['taxWithheld','1',/non neutro/],['lossCreated','1',/non neutro/],['lossUsed','1',/non neutro/],['realizedTaxable','1',/non neutro/],['confirmSameHolders',false,/Continuità fiscale/],['documentRef','',/Documento fiscale/]])assert.throws(()=>preview(db,{...b,fiscalEvidence:[{...evidence[0],[field]:value},evidence[1]]},now),pattern);
assert.throws(()=>preview(db,{...b,fiscalEvidence:[evidence[0]]},now),/tutti i depositi/);assert.throws(()=>preview(db,{...b,fiscalEvidence:[evidence[0],evidence[0]]},now),/duplicata/);
assert.equal(snapshot(),before);db.exec('PRAGMA query_only=OFF');
const original=db.prepare('SELECT * FROM movements WHERE id=1').get(),mapping=db.prepare('SELECT * FROM movement_custody WHERE movement_id=1').get();
try{
 db.prepare("UPDATE movements SET settlement_date='2026-11-28' WHERE id=1").run();
 const row=db.prepare('SELECT * FROM movements WHERE id=1').get();db.prepare('UPDATE movement_custody SET movement_revision=? WHERE movement_id=1').run(custody.revision(row));
 assert.throws(()=>preview(db,{...b,revision:context(db).revision},now),/Regolamenti/);
 assert.equal(db.isTransaction,false);
}finally{
 db.prepare('UPDATE movements SET settlement_date=? WHERE id=1').run(original.settlement_date);
 db.prepare('UPDATE movement_custody SET movement_revision=? WHERE movement_id=1').run(mapping.movement_revision);
}
assert.equal(snapshot(),before);
const plan={...b,fiscalEvidence:evidence,actor:'Operatore sintetico',reason:'Scissione documentata'};
const approved=preview(db,plan,now);assert.equal(approved.writeSupported,true);
assert.throws(()=>commit(db,{...plan,reason:'Altro'},approved.approval,now),/conferma/);
db.exec("CREATE TRIGGER fail_spinoff BEFORE INSERT ON movements WHEN NEW.operation='Scissione titoli entrata' BEGIN SELECT RAISE(ABORT,'forced rollback'); END");
assert.throws(()=>commit(db,plan,approved.approval,now),/forced rollback/);assert.equal(snapshot(),before);db.exec('DROP TRIGGER fail_spinoff');
const saved=commit(db,plan,approved.approval,now);assert.equal(saved.status,'staged');const r=custody.inspect(db);
assert.deepEqual(r.aggregate.map(p=>[p.qty,p.cost]),[['14','1300'],['10','530']]);
assert.throws(()=>commit(db,plan,approved.approval,now),/Archivio cambiato/);
assert.throws(()=>preview(db,{...plan,revision:context(db).revision},now),/già registrato/);
const fiscalRows=require('../lib/custody-fiscal').list(db,{now}).rows.filter(r=>r.operation.startsWith('Scissione'));assert.equal(fiscalRows.length,4);assert.ok(fiscalRows.every(r=>r.effective==='0'&&r.evidenceStatus==='documented'));
const inv=require('../lib/custody-register').inventory(db),leg=inv.movements.find(m=>m.id===saved.id);assert.equal(leg.spinoffId,saved.id);
assert.throws(()=>require('../lib/custody-register').preview(db,{revision:inv.revision,actor:'A',reason:'R',changes:[{kind:'mapping',action:'upsert',record:{movement_id:leg.id,deposit_id:2,movement_revision:leg.revision,source:'Altro'}}]},now),/protette/);
db.exec('BEGIN');db.prepare('DELETE FROM audit_log WHERE entity=?').run(custody.SPINOFF);assert.throws(()=>custody.inspect(db),/PREVIEW_ONLY/);db.exec('ROLLBACK');
db.exec('BEGIN');db.prepare("UPDATE movements SET quantity='999' WHERE id=?").run(saved.id);assert.throws(()=>custody.inspect(db),/AUDIT/);db.exec('ROLLBACK');
db.exec("UPDATE instruments SET isin_quote=isin_held,asset_class='A',market_url='https://www.borsaitaliana.it/borsa/etf/scheda/'||isin_held||'-ETFP.html'");
const {createStore}=require('../lib/market-store'),{reportCustody}=require('../lib/portfolio-history'),store=createStore(db),prices={kind:'price',source:'AUTHORIZED_HISTORY',unit:'unit',fetched_at:now,quality:'verified',metadata:{priceType:'close',splitAdjustment:'raw'}};
for(const [isin,period,value] of [['IE00B4L5Y983','2026-11-25','100'],['IE00B3RBWM25','2026-11-25','10'],['IE00B4L5Y983','2026-11-27','80'],['IE00B3RBWM25','2026-11-27','32'],['IE00B4L5Y983','2026-11-30','80'],['IE00B3RBWM25','2026-11-30','32']])store.write([{...prices,series_key:isin+':ETFP:EUR:unit',period,value}]);
const read=scope=>reportCustody(db,{now,from:'2026-11-25',to:'2026-11-30',frequency:'daily',scope});
const s0=snapshot();db.exec('PRAGMA query_only=ON');const h=read('securities');assert.equal(h.points[0].value,'1430');assert.equal(h.points.at(-1).value,'1440');assert.equal(h.performance.net.profit,'10');
assert.equal(read('deposit:1').performance.net.profit,'26');assert.equal(read('deposit:2').performance.net.profit,'-16');assert.equal(read('class:A').performance.net.profit,'10');assert.equal(read('instrument:1').performance.net.profit,null);assert.equal(read('instrument:2').performance.net.profit,null);assert.equal(read('position:2:1').performance.net.profit,null);assert.equal(read('portfolio').performance.net.profit,'10');assert.equal(snapshot(),s0);db.exec('PRAGMA query_only=OFF');
{
 const baseline=snapshot(),engine=require('../lib/custody-event-impact');
 db.exec('PRAGMA query_only=ON');
 const sim=engine.simulate(db,{revision:context(db).revision,movementId:saved.id},now);
 assert.equal(sim.status,'counterfactual_only');assert.equal(sim.event.kind,'spinoff');assert.equal(sim.writeSupported,false);assert.equal(sim.approval,null);assert.equal(sim.performanceStatus,'not_determined');
 assert.deepEqual(sim.hypothetical.aggregate.map(x=>[x.qty,x.cost]),[['14','1800'],['3','30']]);assert.equal(sim.fiscalReady,false);
 assert.equal(snapshot(),baseline);db.exec('PRAGMA query_only=OFF');
}
// The parent's documented residual basis must survive a later pending capital credit and receipt.
{
 const capital=require('../lib/custody-capital-preview'),ac=require('../lib/custody-accounting'),tax=require('../lib/custody-fiscal');
 const baseline=snapshot(),child=custody.inspect(db).aggregate.find(x=>x.id===2);
 const fiscalBaseline=tax.list(db,{now}).rows.filter(r=>r.operation.startsWith('Scissione')); // after market catalogue setup
 const legs=[{depositId:1,accountId:1,gross:'70',tax:'0',net:'70',costAfter:'630',documentRef:'Capitale A',claimRef:'Credito A'},{depositId:2,accountId:1,gross:'60',tax:'0',net:'60',costAfter:'540',documentRef:'Capitale B',claimRef:'Credito B'}];
 const cp={revision:context(db).revision,instrumentId:1,date:'2026-11-29',confirmPending:true,source:'Emittente',reference:'Capitale dopo scissione',confirmQuantityUnchanged:true,confirmCapitalReduction:true,actor:'Operatore sintetico',reason:'Riconciliazione scissione',confirmNotPreviouslyRecorded:true,deposits:legs,fiscalEvidence:legs.map((l,j)=>({depositId:l.depositId,relationshipId:1,documentRef:l.documentRef,sourceFiscalCost:j?'600':'700',residualFiscalCost:l.costAfter,capitalReturned:l.gross,taxWithheld:'0',taxableCapital:'0',taxableOther:'0',lossCreated:'0',lossUsed:'0',confirmSameHolders:true,confirmCapitalOnly:true}))};
 db.exec('PRAGMA query_only=ON');const p2=capital.preview(db,cp,now);assert.equal(p2.writeSupported,true);assert.equal(p2.creditStatus,'pending');assert.equal(snapshot(),baseline);db.exec('PRAGMA query_only=OFF');
 const credit=capital.commit(db,cp,p2.approval,now);assert.equal(credit.event.status,'pending');
 const c=context(db),pending=ac.at(db,c,'2026-11-30');assert.equal(pending.liquidity.value,'8170');assert.equal(pending.unknownSettlement.length,2);
 assert.deepEqual(custody.inspect(db).aggregate.find(x=>x.id===2),child);assert.equal(custody.inspect(db).aggregate.find(x=>x.id===1).cost,'1170');
 const receipt={kind:'receive',revision:c.revision,eventId:credit.id,date:'2026-12-01',source:'Estratto',reason:'Accredito effettivo',actor:'Operatore sintetico',confirmReceipt:true,receipts:legs.map(l=>({depositId:l.depositId,net:l.net,tax:'0',creditRef:'Ricezione '+l.depositId}))};
 const beforeReceipt=snapshot(),rp=capital.preview(db,receipt,now);assert.equal(rp.writeSupported,true);assert.equal(snapshot(),beforeReceipt);
 db.exec("CREATE TRIGGER fail_cross_receipt BEFORE INSERT ON audit_log WHEN NEW.action='receive' BEGIN SELECT RAISE(ABORT,'forced cross-event rollback'); END");
 assert.throws(()=>capital.commit(db,receipt,rp.approval,now),/forced cross-event rollback/);db.exec('DROP TRIGGER fail_cross_receipt');assert.equal(snapshot(),beforeReceipt);
 const received=capital.commit(db,receipt,rp.approval,now);assert.equal(received.event.status,'received');
 const current=context(db);assert.equal(ac.at(db,current,'2026-11-30').liquidity.value,'8170');assert.equal(ac.at(db,current,'2026-11-30').pendingSettlement.length,2);assert.equal(ac.at(db,current,'2026-12-01').liquidity.value,'8300');
 assert.deepEqual(tax.list(db,{now}).rows.filter(r=>r.operation.startsWith('Scissione')),fiscalBaseline);
 assert.deepEqual(custody.inspect(db).aggregate.find(x=>x.id===2),child);
 assert.equal(db.prepare('PRAGMA foreign_key_check').get(),undefined);
 console.log('PASS: spin-off followed by capital claim and receipt, inherited basis, unchanged child holdings and tax history, atomic rollback');
}
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();
console.log('PASS: read-only spinoff allocation, preserved parent quantity, existing target holdings, exact total cost, documentary coverage, bounds, stale revision, pending settlement and no writes');
