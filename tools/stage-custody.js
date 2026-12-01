'use strict';
// Migrate a consistent SQLite copy, never the active archive. No personal data in stdout.
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync,backup}=require('node:sqlite');
const {createHash}=require('node:crypto');
const {inspect}=require('../lib/custody-ledger');
const migration=path.join(__dirname,'../db/migrations/003_custody.sql');
function check(db,version){
 if(db.prepare('PRAGMA user_version').get().user_version!==version)throw Error('UNSUPPORTED_SCHEMA');
 if(db.prepare('PRAGMA integrity_check(1)').get().integrity_check!=='ok')throw Error('INTEGRITY_CHECK_FAILED');
 if(db.prepare('PRAGMA foreign_key_check').get())throw Error('FOREIGN_KEY_CHECK_FAILED');
}
function tableDigests(db,tables){
 const out={};
 for(const name of tables){
  const q='"'+name.replace(/"/g,'""')+'"',columns=db.prepare('PRAGMA table_info('+q+')').all();
  const order=columns.map(c=>'"'+c.name.replace(/"/g,'""')+'"').join(',');
  const h=createHash('sha256');let n=0;
  for(const row of db.prepare('SELECT * FROM '+q+' ORDER BY '+order).iterate()){h.update(JSON.stringify(row));h.update('\n');n++;}
  out[name]={count:n,digest:h.digest('hex')};
 }
 return out;
}
async function stage(source,target){
 const src=path.resolve(source),dst=path.resolve(target);
 if(!fs.statSync(src).isFile()||src===dst)throw Error('INVALID_PATH');
 const sourceDb=new DatabaseSync(src,{readOnly:true});let db,created=false;
 try{
  check(sourceDb,2);
  // Exclusive file creation; never overwrite existing archive or backup.
  if(fs.existsSync(dst+'-wal')||fs.existsSync(dst+'-shm')||fs.existsSync(dst+'-journal'))throw Error('TARGET_SIDECAR_EXISTS');
  fs.closeSync(fs.openSync(dst,'wx',0o600));created=true;
  await backup(sourceDb,dst);
  db=new DatabaseSync(dst);db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=1000');
  check(db,2);
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
  const before=tableDigests(db,tables);
  db.exec(fs.readFileSync(migration,'utf8'));check(db,3);
  const after=tableDigests(db,tables);
  if(JSON.stringify(before)!==JSON.stringify(after))throw Error('LEGACY_DATA_CHANGED');
  const r=inspect(db);
  return {status:'staged',schema:3,legacyTablesPreserved:tables.length,movements:r.calculations.length,unmapped:r.issues.filter(i=>i.code==='CUSTODY_UNKNOWN').length,certified:false,productionReady:false};
 }catch(e){if(db){try{db.close();}catch{}db=null;}if(created)for(const p of [dst,dst+'-wal',dst+'-shm',dst+'-journal'])try{fs.unlinkSync(p);}catch{}throw e;}
 finally{db?.close();sourceDb.close();}
}
if(require.main===module){
 if(process.argv.length!==4){console.error('Uso: node tools/stage-custody.js archivio-v2.db nuova-copia-v3.db');process.exitCode=2;}
 else stage(process.argv[2],process.argv[3]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('Migrazione di prova non riuscita. Archivio originale non modificato.');process.exitCode=1;});
}
module.exports={stage,tableDigests};
