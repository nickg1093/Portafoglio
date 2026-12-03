'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite'),engine=require('../lib/import-evidence'),custody=require('../lib/custody-ledger');
const now='2026-12-01T10:00:00Z';
const cache=JSON.stringify({Q:'2',R:'0',AK:'1',AM:'1',AB:'0'});
function seed(db){
for(const name of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
db.exec("INSERT INTO instruments(id,ticker,name,instrument_type,quotation,currency) VALUES(1,'SYN','Synthetic','ETF','Unità','EUR'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'Cash','EUR','2000','2025-12-31'); INSERT INTO financial_intermediaries VALUES(1,'Broker',NULL,'Doc'); INSERT INTO fiscal_relationships VALUES(1,1,'Tax','amministrato','Doc'); INSERT INTO securities_deposits VALUES(1,1,1,'Custody','Doc'); INSERT INTO cash_account_relationships VALUES(1,1,1,'Doc'); INSERT INTO import_batches VALUES(1,'"+'a'.repeat(64)+"','"+now+"')");
for(const [id,day,op,qty,price] of [[1,'2026-01-05','Acquisto','10','100'],[2,'2026-02-02','Vendita','2','110']]){
 db.prepare("INSERT INTO import_rows VALUES(1,'Movimenti',?,'{}',?)").run(id+5,cache);
 db.prepare("INSERT INTO movements(id,operation_date,sequence_no,instrument_id,operation,quantity,price,import_batch_id,source_row) VALUES(?,?,1,1,?,?,?,1,?)").run(id,day,op,qty,price,id+5);
}
}
const db=new DatabaseSync(':memory:'),baseline=new DatabaseSync(':memory:');seed(db);seed(baseline);
const snapshot=()=>JSON.stringify(['movements','movement_custody','import_rows','import_batches','audit_log'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY 1').all()));
const before=snapshot(),t=engine.template(db),plan={revision:t.revision,actor:'Synthetic',reason:'Broker statements',rows:t.rows.map((r,i)=>({...r,accountId:1,depositId:1,settlementDate:i?'2026-02-04':'2026-01-07',actualTax:i?'3':'0',source:'Statement '+i}))};
db.exec('PRAGMA query_only=ON');
const draft={revision:t.revision,actor:'',reason:'',rows:t.rows};
const incomplete=engine.review(db,draft,now);
assert.equal(incomplete.readyRows,0);assert.equal(incomplete.unknownTax,2);
assert.deepEqual(incomplete.missingCounts,{accountId:2,depositId:2,settlementDate:2,source:2});
assert.deepEqual(incomplete.headerIssues,['actor','reason']);
assert.equal(incomplete.accountingCheck,'not_run');assert.equal(Object.hasOwn(incomplete,'approval'),false);
const partial=engine.review(db,{...plan,rows:[plan.rows[0],{...plan.rows[1],settlementDate:null,actualTax:null}]},now);
assert.equal(partial.readyRows,1);assert.deepEqual(partial.missingCounts,{settlementDate:1});assert.equal(partial.unknownTax,1);
const invalid=engine.review(db,{...plan,rows:[{...plan.rows[0],settlementDate:'2026-01-01'},{...plan.rows[1],accountId:999}]},now);
assert.equal(invalid.readyRows,0);assert.deepEqual(invalid.rows.map(r=>r.error),['EVIDENCE_SETTLEMENT_DATE','EVIDENCE_RELATIONSHIP']);
assert.throws(()=>engine.review(db,{...plan,rows:plan.rows.slice(0,1)},now),/FULL_HISTORY/);
assert.throws(()=>engine.review(db,{...plan,revision:'old'},now),/STALE/);
const reviewed=engine.review(db,plan,now);assert.equal(reviewed.accountingCheck,'pass');assert.equal(reviewed.status,'preview_available');assert.equal(Object.hasOwn(reviewed,'approval'),false);assert.equal(snapshot(),before);
const p=engine.preview(db,plan,now);assert.equal(p.status,'review_required');assert.equal(p.unknownTax,0);assert.equal(snapshot(),before);db.exec('PRAGMA query_only=OFF');
assert.throws(()=>engine.preview(db,{...plan,rows:plan.rows.slice(0,1)},now),/FULL_HISTORY/);
assert.throws(()=>engine.preview(db,{...plan,rows:[{...plan.rows[0],settlementDate:'2026-01-01'},plan.rows[1]]},now),/SETTLEMENT_DATE/);
assert.throws(()=>engine.commit(db,plan,'0'.repeat(64),now),/APPROVAL/);assert.equal(snapshot(),before);
db.exec("CREATE TRIGGER fail_evidence BEFORE INSERT ON audit_log WHEN NEW.entity='import_evidence' BEGIN SELECT RAISE(ABORT,'forced rollback'); END");
assert.throws(()=>engine.commit(db,plan,p.approval,now),/forced rollback/);db.exec('DROP TRIGGER fail_evidence');assert.equal(snapshot(),before);
assert.equal(engine.commit(db,plan,p.approval,now).enriched,2);
assert.equal(db.prepare('SELECT count(*) n FROM movements WHERE import_batch_id=1 AND source_row IS NOT NULL AND commission_eur IS NULL').get().n,2);
assert.equal(db.prepare("SELECT count(*) n FROM import_rows WHERE cached_json=?").get(cache).n,2);
const r=custody.inspect(db);assert.equal(r.complete,true);assert.equal(r.aggregate[0].qty,'8');assert.equal(r.aggregate[0].cost,'801.6');assert.equal(r.calculations[1].net,'215');assert.equal(r.calculations[1].referenceNet,'215');assert.equal(JSON.parse(db.prepare('SELECT cached_json FROM import_rows WHERE row_no=7').get().cached_json).AB,'0');
assert.throws(()=>engine.preview(db,plan,now),/STALE/);
const verify=require('../tools/reconcile-enrichment').check;
assert.equal(verify(baseline,db).technicalParity,true);
db.exec("UPDATE movements SET price='999' WHERE id=1");assert.throws(()=>verify(baseline,db),/MOVEMENTS_CHANGED/);db.exec("UPDATE movements SET price='100' WHERE id=1");
db.exec("UPDATE import_rows SET input_json='{\"changed\":true}' WHERE row_no=6");assert.throws(()=>verify(baseline,db),/UNRELATED_TABLE_CHANGED/);db.exec("UPDATE import_rows SET input_json='{}' WHERE row_no=6");
assert.equal(verify(baseline,db).technicalParity,true);
const preflight=require('../tools/preflight-production').inspect;
const blocked=preflight(db,'2026-02-04');assert.equal(blocked.technicalPass,false);assert.equal(blocked.checks.find(c=>c.id==='cash-balance-reconciliation').status,'blocked');
// 2000 opening - 1002 purchase + 215 after-tax sale = 1213.
db.exec("INSERT INTO account_balances(account_id,as_of_date,balance,source) VALUES(1,'2026-02-04','1213','Synthetic closing statement')");
const fiscal=require('../lib/custody-fiscal');
assert.equal(preflight(db,'2026-02-04').checks.find(c=>c.id==='fiscal-loss-cutoff').status,'blocked');
const f=fiscal.list(db,{now}).certificates[0];
const closing={action:'scope',id:f.relationshipId,relationshipFingerprint:f.relationshipFingerprint,snapshotFingerprint:f.snapshotFingerprint,revision:null,asOf:'2026-02-04',losses:[],source:'Synthetic loss certificate explicitly zero',reason:'Closing documented',actor:'Synthetic',confirm:true};
fiscal.save(db,closing,now);
assert.equal(preflight(db,'2026-02-04').checks.find(c=>c.id==='fiscal-loss-cutoff').status,'pass');
// The cached Excel balance is not independent evidence even when equal.
db.exec('UPDATE account_balances SET import_batch_id=1');
assert.equal(preflight(db,'2026-02-04').checks.find(c=>c.id==='cash-balance-reconciliation').status,'blocked');
db.exec('UPDATE account_balances SET import_batch_id=NULL');
const ready=preflight(db,'2026-02-04');assert.equal(ready.technicalPass,true);assert.equal(ready.productionReady,false);assert.equal(ready.certified,false);
const rel=require('../lib/production-release');
const manifest={version:1,repo:'owner/portfolio-archive-production',origin:'https://portafoglio-production.onrender.com',cutoff:'2026-02-04',candidateSha256:'b'.repeat(64),workbookSha256:'a'.repeat(64),codeRevision:'c'.repeat(40),reviewedAt:now,evidence:Object.fromEntries(rel.EVIDENCE.map(k=>[k,'d'.repeat(64)]))};
const releaseId=rel.record(db,manifest);assert.equal(rel.releaseId(manifest),releaseId);assert.deepEqual(rel.verify(db,{repo:manifest.repo,origin:manifest.origin,release:releaseId}),rel.validate(manifest));
assert.throws(()=>rel.verify(db,{repo:manifest.repo,origin:manifest.origin,release:'e'.repeat(64)}),/MISMATCH/);assert.throws(()=>rel.record(db,manifest),/EXISTS/);
db.exec("UPDATE account_balances SET balance='1214'");assert.equal(preflight(db,'2026-02-04').technicalPass,false);
baseline.close();
assert.equal(db.prepare('PRAGMA foreign_key_check').get(),undefined);db.close();
console.log('PASS: imported movement evidence batch, exact historical formula references preserved, explicit dates/accounts/tax, full-history gate and atomic rollback');
