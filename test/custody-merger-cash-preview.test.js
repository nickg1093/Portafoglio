'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),custody=require('../lib/custody-ledger'),{context}=require('../lib/custody-accounting'),{preview,commit}=require('../lib/custody-merger-cash-preview');
const db=new DatabaseSync(':memory:'),now='2026-12-01T10:00:00Z';
for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
db.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(1,'OLD','Synthetic old','IE00B4L5Y983','ETF','Unità','EUR'),(2,'NEW','Synthetic new','IE00B3RBWM25','ETF','Unità','EUR'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'A','EUR','10000','2026-11-24'); INSERT INTO financial_intermediaries VALUES(1,'Broker',NULL,'Doc'); INSERT INTO fiscal_relationships VALUES(1,1,'A','amministrato','Doc'); INSERT INTO securities_deposits VALUES(1,1,1,'A','Doc'),(2,1,1,'B','Doc'); INSERT INTO cash_account_relationships VALUES(1,1,1,'Doc'); INSERT INTO movements(id,operation_date,sequence_no,settlement_date,instrument_id,account_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES(1,'2026-11-25',1,'2026-11-25',1,1,'Acquisto','10','100','0','0','0'),(2,'2026-11-25',2,'2026-11-25',1,1,'Acquisto','4','200','0','0','0'),(3,'2026-11-25',3,'2026-11-25',2,1,'Acquisto','3','10','0','0','0')");
for(const e of custody.load(db).entries)db.prepare("INSERT INTO movement_custody VALUES(?,?,?,?,?)").run(e.movement.id,e.movement.id===2?2:1,e.revision,'Doc',now);
const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
const snapshot=()=>JSON.stringify(tables.map(t=>db.prepare('SELECT * FROM "'+t+'" ORDER BY 1').all()));
db.exec("UPDATE instruments SET instrument_type='Azione'");
const cashA={accountId:1,settlementDate:'2026-11-27',proceeds:'111',fees:'1',tax:'2.6',net:'107.4',creditRef:'A'};
const cashB={accountId:1,settlementDate:'2026-11-27',proceeds:'45',fees:'1',tax:'0',net:'44',creditRef:'B'};
const b={revision:context(db).revision,fromInstrumentId:1,toInstrumentId:2,date:'2026-11-27',numerator:3,denominator:2,source:'Emittente',reference:'Concambio sintetico',confirmDocumentedAllocation:true,deposits:[{depositId:1,receivedQuantity:'15',transferredCost:'900',cashBasis:'100',documentRef:'A',cash:cashA},{depositId:2,receivedQuantity:'6',transferredCost:'720',cashBasis:'80',documentRef:'B',cash:cashB}]};
const before=snapshot();db.exec('PRAGMA query_only=ON');
const p=preview(db,b,now);assert.equal(p.replayVerified,true);assert.equal(p.writeSupported,false);assert.equal(p.taxStatus,'not_determined');assert.deepEqual(p.positionsAfter.map(x=>[x.instrumentId,x.depositId,x.qty,x.cost,x.realized]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]),[[1,1,'0','0','10'],[1,2,'0','0','-36'],[2,1,'18','930','0'],[2,2,'6','720','0']]);assert.equal(p.removedCost,'180');assert.equal(p.gross,'154');assert.equal(p.net,'151.4');assert.equal(p.economicResult,'-26');assert.deepEqual(p.accountCredits,[{accountId:1,gross:'154',net:'151.4'}]);
const mix={...b,deposits:[b.deposits[0],{...b.deposits[1],transferredCost:'800',cashBasis:'0',cash:null}]};assert.equal(preview(db,mix,now).net,'107.4');
for(const [field,value,pattern] of [['receivedQuantity','14',/divergente/],['transferredCost','899',/divergente/],['cashBasis','101',/divergente/],['cash',{...cashA,net:'108'},/non quadrato/],['cash',{...cashA,accountId:99},/Conto/],['cash',{...cashA,settlementDate:'2026-11-28'},/differito/],['cash',null,/senza conguaglio/],['cash',{...cashA,creditRef:'B'},/duplicato/]])assert.throws(()=>preview(db,{...b,deposits:[{...b.deposits[0],[field]:value},b.deposits[1]]},now),pattern);
assert.throws(()=>preview(db,{...b,revision:'stale'},now),/Archivio cambiato/);assert.throws(()=>preview(db,{...b,denominator:7},now),/18 decimali/);assert.throws(()=>preview(db,{...b,confirmDocumentedAllocation:false},now),/Conferma/);assert.throws(()=>preview(db,{...b,deposits:[b.deposits[0]]},now),/tutti i depositi/);assert.throws(()=>preview(db,{...b,date:'2026-11-25'},now),/contestuali/);
assert.throws(()=>custody.replayCustody(context(db).instruments,[...context(db).entries,{movement:{id:99,instrument_id:1,operation:'Concambio con conguaglio uscita'}}],context(db)),/PREVIEW_ONLY/);
assert.equal(snapshot(),before);assert.equal(db.isTransaction,false);db.exec('PRAGMA query_only=OFF');
const fiscal=require('../lib/custody-fiscal');
const evidence=b.deposits.map((x,j)=>({depositId:x.depositId,relationshipId:1,sequence:j+1,documentRef:'Fiscale '+x.depositId,sourceFiscalCost:j?'800':'1000',removedFiscalCost:x.cashBasis,residualFiscalCost:x.transferredCost,taxableOther:j?'-36':'10',taxWithheld:j?'0':'2.6',lossCreated:j?'36':'0',lossUsed:'0',treatment:'ordinary_other',confirmSameHolders:true,confirmDocumentedTreatment:true}));
const plan={...b,fiscalEvidence:evidence,actor:'Operatore sintetico',reason:'Concambio documentato',confirmNotPreviouslyRecorded:true};
assert.throws(()=>preview(db,plan,now),/Zainetto fiscale/);
const cert=fiscal.list(db,{now}).certificates[0];fiscal.save(db,{action:'scope',id:1,relationshipFingerprint:cert.relationshipFingerprint,snapshotFingerprint:cert.snapshotFingerprint,revision:null,asOf:'2026-11-26',losses:[],source:'Documento sintetico',reason:'Saldo iniziale',actor:'Operatore',confirm:true},now);
const deferred=process.argv.includes('--deferred'),settled=deferred?'2026-11-30':b.date;
 const input={...plan,revision:context(db).revision,...(deferred?{confirmSettlement:true,deposits:plan.deposits.map(l=>({...l,cash:l.cash?{...l.cash,settlementDate:settled}:null}))}:{})},beforeTax=snapshot();db.exec('PRAGMA query_only=ON');
const approved=preview(db,input,now);assert.equal(approved.writeSupported,true);assert.equal(approved.cashReady,true);assert.equal(approved.performanceReview.securityNet,'151.4');assert.deepEqual(approved.fiscal.projection.filter(r=>r.operation==='Concambio con conguaglio uscita').map(r=>[r.actual,r.used,r.created]),[['0','0','36'],['2.6','0','0']]);assert.equal(approved.fiscal.projection.filter(r=>r.operation==='Concambio con conguaglio entrata'&&r.effective==='0'&&r.created==='0').length,2);
if(deferred){assert.equal(approved.settlementDate,settled);assert.equal(approved.temporalReady,true);assert.throws(()=>preview(db,{...input,confirmSettlement:false},now),/differito/);assert.throws(()=>preview(db,{...input,deposits:input.deposits.map((l,j)=>({...l,cash:{...l.cash,settlementDate:j?settled:'2026-12-02'}}))},now),/differito/);assert.throws(()=>preview(db,{...input,deposits:input.deposits.map((l,j)=>({...l,cash:{...l.cash,settlementDate:j?settled:'2026-11-28'}}))},now),/differito/);}
assert.throws(()=>preview(db,{...input,fiscalEvidence:[evidence[0],{...evidence[1],sequence:1}]},now),/Ordine fiscale/);assert.equal(snapshot(),beforeTax);db.exec('PRAGMA query_only=OFF');
assert.throws(()=>commit(db,{...input,reason:'Altro'},approved.approval,now),/conferma/);
db.exec("CREATE TRIGGER fail_boot BEFORE INSERT ON movements WHEN NEW.operation='Concambio con conguaglio entrata' BEGIN SELECT RAISE(ABORT,'forced rollback'); END");
assert.throws(()=>commit(db,input,approved.approval,now),/forced rollback/);db.exec('DROP TRIGGER fail_boot');assert.equal(snapshot(),beforeTax);
const saved=commit(db,input,approved.approval,now);assert.equal(saved.status,'staged');assert.deepEqual(custody.inspect(db).aggregate.map(x=>[x.qty,x.cost,x.realized]),[['0','0','-26'],['24','1650','0']]);assert.equal(require('../lib/custody-accounting').list(db,{now}).liquidity.value,'8321.4');
if(deferred){const accounting=require('../lib/custody-accounting'),ctx=context(db),between=accounting.at(db,ctx,'2026-11-28'),after=accounting.at(db,ctx,settled);assert.equal(between.liquidity.value,'8170');assert.equal(between.pendingSettlement.length,2);assert.equal(after.pendingSettlement.length,0);assert.equal(saved.event.settlementDate,settled);assert.ok(fiscal.list(db,{now,asOf:'2026-11-28'}).rows.filter(r=>r.operation==="Concambio con conguaglio uscita").every(r=>r.deferred&&r.fiscalDate===settled));}
const out=fiscal.list(db,{now});assert.equal(out.certificates[0].status,'calculated');assert.deepEqual(out.certificates[0].losses,[{year:2026,expires:2030,remaining:'36'}]);
assert.throws(()=>preview(db,{...input,revision:context(db).revision},now),/già registrato/);
const inv=require('../lib/custody-register').inventory(db),leg=inv.movements.find(m=>m.id===saved.id);assert.equal(leg.bootId,saved.id);
assert.throws(()=>require('../lib/custody-register').preview(db,{revision:inv.revision,actor:'A',reason:'R',changes:[{kind:'mapping',action:'upsert',record:{movement_id:leg.id,deposit_id:2,movement_revision:leg.revision,source:'Altro'}}]},now),/protette/);
db.exec('BEGIN');db.prepare('DELETE FROM audit_log WHERE entity=?').run(custody.BOOT);assert.throws(()=>custody.inspect(db),/PREVIEW_ONLY/);db.exec('ROLLBACK');
db.exec('BEGIN');db.prepare("UPDATE movements SET amount_eur='999' WHERE id=?").run(saved.id);assert.throws(()=>custody.inspect(db),/AUDIT/);db.exec('ROLLBACK');
db.exec('BEGIN');db.exec("INSERT INTO movements(operation_date,sequence_no,settlement_date,account_id,operation,amount_eur) VALUES('"+settled+"',99,'"+settled+"',1,'Versamento','151.4')");assert.throws(()=>custody.inspect(db),/DUPLICATE_CREDIT/);db.exec('ROLLBACK');
{
 const baseline=snapshot(),engine=require('../lib/custody-event-impact');
 db.exec('PRAGMA query_only=ON');
 const sim=engine.simulate(db,{revision:context(db).revision,movementId:saved.id},now);
 assert.equal(sim.status,'counterfactual_only');assert.equal(sim.event.kind,'cash_merger');assert.equal(sim.writeSupported,false);assert.equal(sim.approval,null);assert.equal(sim.performanceStatus,'not_determined');
 assert.deepEqual(sim.hypothetical.aggregate.map(x=>[x.qty,x.cost]),[['14','1800'],['3','30']]);assert.deepEqual(sim.hypothetical.fiscalPools,[{relationshipId:1,status:'calculated',losses:[]}]);assert.equal(sim.fiscalReady,true);
 assert.equal(snapshot(),baseline);db.exec('PRAGMA query_only=OFF');
}
// Follow the merger into a subsequent documented reverse split, preserving tax and cash history.
if(deferred){
 const fraction=require('../lib/custody-fraction-preview'),ac=require('../lib/custody-accounting');
 const ctx=context(db),baseline=snapshot(),mergerRows=out.rows.filter(r=>r.operation.startsWith('Concambio'));
 const legs=[
 {depositId:1,quantityAfter:'3',fractionNumerator:3,fractionDenominator:5,removedCost:'155',costAfter:'775',documentRef:'Frazione A',cash:{accountId:1,settlementDate:'2026-12-01',proceeds:'166',fees:'1',tax:'0',net:'165',creditRef:'Frazione A'}},
 {depositId:2,quantityAfter:'1',fractionNumerator:1,fractionDenominator:5,removedCost:'120',costAfter:'600',documentRef:'Frazione B',cash:{accountId:1,settlementDate:'2026-12-01',proceeds:'111',fees:'1',tax:'0',net:'110',creditRef:'Frazione B'}}];
 const fp={revision:ctx.revision,instrumentId:2,date:'2026-12-01',numerator:1,denominator:5,source:'Emittente',reference:'Raggruppamento successivo',confirmSameIdentity:true,confirmWholeUnits:true,deposits:legs,actor:'Operatore sintetico',reason:'Riconciliazione concatenata',confirmNotPreviouslyRecorded:true,fiscalEvidence:legs.map((l,j)=>({depositId:l.depositId,relationshipId:1,sequence:j+1,documentRef:l.documentRef,sourceFiscalCost:j?'720':'930',removedFiscalCost:l.removedCost,residualFiscalCost:l.costAfter,taxableOther:j?'-10':'10',taxWithheld:'0',lossCreated:j?'10':'0',lossUsed:j?'0':'10',treatment:'ordinary_other',confirmSameHolders:true,confirmDocumentedTreatment:true}))};
 db.exec('PRAGMA query_only=ON');const p2=fraction.preview(db,fp,now);assert.equal(p2.writeSupported,true);assert.equal(p2.net,'275');assert.equal(snapshot(),baseline);db.exec('PRAGMA query_only=OFF');
 db.exec("CREATE TRIGGER fail_cross_fraction BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'forced cross-event rollback'); END");
 assert.throws(()=>fraction.commit(db,fp,p2.approval,now),/forced cross-event rollback/);db.exec('DROP TRIGGER fail_cross_fraction');assert.equal(snapshot(),baseline);
 const f=fraction.commit(db,fp,p2.approval,now);assert.equal(f.status,'staged');
 const current=context(db);assert.equal(ac.at(db,current,'2026-11-28').liquidity.value,'8170');assert.equal(ac.at(db,current,'2026-11-30').liquidity.value,'8321.4');assert.equal(ac.at(db,current,'2026-12-01').liquidity.value,'8596.4');
 assert.deepEqual(custody.inspect(db).aggregate.map(x=>[x.qty,x.cost,x.realized]),[['0','0','-26'],['4','1375','0']]);

 const correction=require('../lib/custody-event-impact'),beforeImpact=snapshot();
 db.exec('PRAGMA query_only=ON');
 const impact=correction.preview(db,{revision:current.revision,movementId:saved.id+1});
 assert.equal(impact.status,'review_required');assert.equal(impact.writeSupported,false);assert.equal(impact.approval,null);
 assert.equal(impact.event.kind,'cash_merger');assert.equal(impact.event.id,saved.id);
 assert.equal(impact.legs.length,4);assert.deepEqual(impact.instruments,[1,2]);
 assert.ok(impact.candidates.some(x=>x.movementId===f.id&&x.reasons.includes('instrument')));
 assert.throws(()=>correction.preview(db,{revision:'stale',movementId:saved.id}),/Archivio cambiato/);
 assert.throws(()=>correction.preview(db,{revision:current.revision,movementId:1}),/non appartiene/);
 const blocked=correction.simulate(db,{revision:current.revision,movementId:saved.id},now);assert.equal(blocked.status,'simulation_blocked');assert.equal(blocked.writeSupported,false);
 const hypothetical=correction.simulate(db,{revision:current.revision,movementId:f.id},now);
 assert.equal(hypothetical.status,'counterfactual_only');assert.equal(hypothetical.writeSupported,false);assert.equal(hypothetical.approval,null);assert.equal(hypothetical.fiscalReady,true);
 assert.deepEqual(hypothetical.removedMovementIds,[f.id,f.id+1]);assert.deepEqual(hypothetical.hypothetical.aggregate.map(x=>[x.qty,x.cost,x.realized]),[['0','0','-26'],['24','1650','0']]);
 assert.deepEqual(hypothetical.hypothetical.fiscalPools,[{relationshipId:1,status:'calculated',losses:[{year:2026,expires:2030,remaining:'36'}]}]);
 assert.equal(hypothetical.before.accountFlows[0].net,'-1403.6');assert.equal(hypothetical.hypothetical.accountFlows[0].net,'-1678.6');
 assert.equal(snapshot(),beforeImpact);db.exec('PRAGMA query_only=OFF');
 const taxes=fiscal.list(db,{now});assert.deepEqual(taxes.certificates[0].losses,[{year:2026,expires:2030,remaining:'36'}]);
 assert.deepEqual(taxes.rows.filter(r=>r.operation.startsWith('Concambio')),mergerRows);
 assert.equal(taxes.rows.find(r=>r.movementId===f.id).used,'10');assert.equal(taxes.rows.find(r=>r.movementId===f.id+1).created,'10');
 assert.throws(()=>fraction.preview(db,{...fp,revision:current.revision},now),/già registrato/);assert.equal(db.prepare('PRAGMA foreign_key_check').get(),undefined);
 console.log('PASS: successive merger and reverse split, inherited cost basis, tax pool conservation, historical cash and rollback');
}
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();
console.log('PASS: mixed cash/share merger, destination existing holdings, documented basis allocation, partial cash coverage and read-only atomic replay');
