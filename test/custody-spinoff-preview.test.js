'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),custody=require('../lib/custody-ledger'),{context}=require('../lib/custody-accounting'),{preview}=require('../lib/custody-spinoff-preview');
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
assert.equal(snapshot(),before);db.close();
console.log('PASS: read-only spinoff allocation, preserved parent quantity, existing target holdings, exact total cost, documentary coverage, bounds, stale revision, pending settlement and no writes');
