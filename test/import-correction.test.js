'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite'),engine=require('../lib/import-correction'),enrich=require('../lib/import-evidence');
const now='2026-12-03T20:00:00Z',cache=JSON.stringify({Q:'5',R:'0',AK:'1',AM:'1',AB:'0'});
function seed(db){
 for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
 db.exec("INSERT INTO instruments(id,ticker,name,instrument_type,quotation,currency) VALUES(1,'SYN','Synthetic','ETF','Unità','EUR'); INSERT INTO accounts(id,name,currency) VALUES(1,'Synthetic','EUR'); INSERT INTO import_batches VALUES(1,'"+'a'.repeat(64)+"','"+now+"')");
 for(const [id,day,op,qty,price] of [[1,'2026-01-05','Acquisto','10','100'],[2,'2026-02-02','Vendita','2','110'],[3,'2026-03-02','Acquisto','3','120']]){
  db.prepare("INSERT INTO import_rows VALUES(1,'Movimenti',?,'{}',?)").run(id+5,cache);
  db.prepare("INSERT INTO movements(id,operation_date,sequence_no,instrument_id,operation,quantity,price,import_batch_id,source_row) VALUES(?,?,1,1,?,?,?,1,?)").run(id,day,op,qty,price,id+5);
 }
 db.exec('PRAGMA foreign_keys=ON');
}
const db=new DatabaseSync(':memory:'),baseline=new DatabaseSync(':memory:');seed(db);seed(baseline);
try{
 const before=JSON.stringify(db.prepare('SELECT * FROM movements ORDER BY id').all()),cells=JSON.stringify(db.prepare('SELECT * FROM import_rows ORDER BY row_no').all()),t=engine.template(db),oldEnrichment=enrich.template(db);
 const change=(row,fields)=>({movementId:row.movementId,revision:row.revision,fields,source:'Synthetic execution statement',documentSha256:'b'.repeat(64)});
 const p={revision:t.revision,actor:'Synthetic',reason:'Correct documented price and commission',changes:[change(t.rows[0],{price:'99',commission_eur:'2'}),change(t.rows[2],{operation_date:'2026-03-03',sequence_no:1})]};
 db.exec('PRAGMA query_only=ON');const preview=engine.preview(db,p,now);db.exec('PRAGMA query_only=OFF');
 assert.equal(preview.before.aggregate[0].qty,'11');assert.equal(preview.after.aggregate[0].qty,'11');assert.notEqual(preview.before.aggregate[0].cost,preview.after.aggregate[0].cost);assert.equal(preview.fiscalReviewRequired,true);
 assert.equal(JSON.stringify(db.prepare('SELECT * FROM movements ORDER BY id').all()),before);
 assert.throws(()=>engine.preview(db,{...p,changes:[change(t.rows[0],{quantity:'11'})]},now),/FIELDS/);
 assert.throws(()=>engine.preview(db,{...p,changes:[change(t.rows[0],{operation_date:'2026-03-04'})]},now),/SEQUENCE_REQUIRED/);
 assert.throws(()=>engine.preview(db,{...p,changes:[change(t.rows[0],{operation_date:'2026-02-02',sequence_no:1})]},now),/SEQUENCE_CONFLICT/);
 assert.throws(()=>engine.preview(db,{...p,changes:[change(t.rows[0],{operation_date:'2026-02-03',sequence_no:1})]},now),/Quantità superiore alla posizione/);
 assert.throws(()=>engine.commit(db,p,'0'.repeat(64),now),/APPROVAL/);
 db.exec("CREATE TRIGGER reject_correction BEFORE INSERT ON audit_log WHEN NEW.entity='import_correction' AND NEW.entity_id='3' BEGIN SELECT RAISE(ABORT,'forced rollback'); END");
 assert.throws(()=>engine.commit(db,p,preview.approval,now),/forced rollback/);db.exec('DROP TRIGGER reject_correction');
 assert.equal(JSON.stringify(db.prepare('SELECT * FROM movements ORDER BY id').all()),before);
 assert.equal(db.prepare('SELECT count(*) n FROM audit_log').get().n,0);
 const committed=engine.commit(db,p,preview.approval,now);assert.equal(committed.corrected,2);
 assert.equal(JSON.stringify(db.prepare('SELECT * FROM import_rows ORDER BY row_no').all()),cells);
 assert.equal(db.prepare('SELECT price FROM movements WHERE id=1').get().price,'99');
 assert.equal(db.prepare('SELECT commission_eur FROM movements WHERE id=1').get().commission_eur,'2');
 assert.equal(engine.verify(baseline,db,p,now,preview.approval).technicalParity,true);
 assert.throws(()=>engine.preview(db,p,now),/STALE/);
 assert.throws(()=>enrich.review(db,{revision:oldEnrichment.revision,actor:'Synthetic',reason:'Old plan',rows:oldEnrichment.rows},now),/STALE/);
 db.exec("UPDATE movements SET price='98' WHERE id=1");assert.throws(()=>engine.verify(baseline,db,p,now,preview.approval),/MOVEMENT_MISMATCH/);db.exec("UPDATE movements SET price='99' WHERE id=1");
 db.exec("UPDATE import_rows SET input_json='{\"tampered\":true}' WHERE row_no=6");assert.throws(()=>engine.verify(baseline,db,p,now,preview.approval),/UNRELATED_TABLE_CHANGED/);db.exec("UPDATE import_rows SET input_json='{}' WHERE row_no=6");
 assert.equal(engine.verify(baseline,db,p,now,preview.approval).technicalParity,true);
 db.exec("UPDATE movements SET settlement_date='2026-01-07' WHERE id=1");assert.throws(()=>engine.template(db),/INITIAL_UNMAPPED_ONLY/);
 console.log('PASS: document-bound offline historical corrections, chronology replay, original import cells and audit preserved, atomic rollback and independent verification');
}finally{db.close();baseline.close();}
