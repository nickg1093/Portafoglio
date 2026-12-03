'use strict';
// Private v3 archive snapshot. No network access, no implicit activation.
// Remote CAS, durability acknowledgment and startup restore are separate gates.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {DatabaseSync,backup}=require('node:sqlite');
const MAGIC=Buffer.from('PORTAFOGLIO-DB-AESGCM-V1\n','ascii'),MAX=32*1024*1024,OVERHEAD=MAGIC.length+12+16;
// Report the actual uncompressed SQLite size: ciphertext and base64
// overhead are separate, and free pages still count toward the snapshot.
function capacity(bytes){
 if(!Number.isSafeInteger(bytes)||bytes<0)throw Error('ARCHIVE_CAPACITY_SIZE');
 return {bytes,limit:MAX,remaining:Math.max(0,MAX-bytes),status:bytes>MAX?'exceeded':bytes>=MAX*0.8?'near_limit':'ok'};
}
const sidecars=p=>[p+'-wal',p+'-shm',p+'-journal'];
function key(hex){if(typeof hex!=='string'||!/^[a-f0-9]{64}$/i.test(hex))throw Error('ARCHIVE_KEY_REQUIRED');return Buffer.from(hex,'hex');}
function aad(id){if(typeof id!=='string'||! /^[a-zA-Z0-9_-]{1,80}$/.test(id))throw Error('ARCHIVE_ID_REQUIRED');return Buffer.concat([MAGIC,Buffer.from(id,'ascii')]);}
function check(file){
 const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size<100||stat.size>MAX)throw Error('ARCHIVE_FILE_LIMIT');
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec('PRAGMA trusted_schema=OFF;PRAGMA query_only=ON;PRAGMA foreign_keys=ON');
  if(db.prepare('PRAGMA user_version').get().user_version!==3)throw Error('ARCHIVE_SCHEMA');
  if(db.prepare('PRAGMA integrity_check(1)').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())throw Error('ARCHIVE_INTEGRITY');
  // Schema and audit invariants, not a financial certification.
  require('./custody-ledger').inspect(db);
 }finally{db.close();}
}
function seal(bytes,hex,id){
 if(!Buffer.isBuffer(bytes)||bytes.length<100||bytes.length>MAX)throw Error('ARCHIVE_SIZE');
 const k=key(hex),context=aad(id),iv=crypto.randomBytes(12);
 try{const c=crypto.createCipheriv('aes-256-gcm',k,iv);c.setAAD(context);const data=Buffer.concat([c.update(bytes),c.final()]);return Buffer.concat([MAGIC,iv,c.getAuthTag(),data]);}
 finally{k.fill(0);}
}
function open(bytes,hex,id){
 if(!Buffer.isBuffer(bytes)||bytes.length<OVERHEAD+100||bytes.length>MAX+OVERHEAD||!bytes.subarray(0,MAGIC.length).equals(MAGIC))throw Error('ARCHIVE_FORMAT');
 const k=key(hex),context=aad(id),off=MAGIC.length;
 try{const d=crypto.createDecipheriv('aes-256-gcm',k,bytes.subarray(off,off+12));d.setAAD(context);d.setAuthTag(bytes.subarray(off+12,off+28));return Buffer.concat([d.update(bytes.subarray(off+28)),d.final()]);}
 catch{throw Error('ARCHIVE_AUTHENTICATION_FAILED');}
 finally{k.fill(0);}
}
async function capture(source,hex,id){
 key(hex).fill(0);aad(id);
 const src=path.resolve(source),st=fs.lstatSync(src);
 if(!st.isFile()||st.isSymbolicLink()||st.size>MAX)throw Error('ARCHIVE_FILE_LIMIT');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'portafoglio-snapshot-')),copy=path.join(dir,'archive.db');
 let db,plain;
 try{
  db=new DatabaseSync(src,{readOnly:true});db.exec('PRAGMA trusted_schema=OFF;PRAGMA query_only=ON;PRAGMA busy_timeout=1000');
  if(db.prepare('PRAGMA user_version').get().user_version!==3)throw Error('ARCHIVE_SCHEMA');
  if(db.prepare('PRAGMA page_count').get().page_count*db.prepare('PRAGMA page_size').get().page_size>MAX)throw Error('ARCHIVE_FILE_LIMIT');
  fs.closeSync(fs.openSync(copy,'wx',0o600));
  await backup(db,copy);db.close();db=null;
  check(copy);plain=fs.readFileSync(copy);return seal(plain,hex,id);
 }finally{plain?.fill(0);db?.close();fs.rmSync(dir,{recursive:true,force:true});}
}
function restore(bytes,destination,hex,id){
 const dst=path.resolve(destination),parent=fs.realpathSync(path.dirname(dst));
 if(parent!==path.dirname(dst))throw Error('ARCHIVE_DESTINATION_UNSAFE');
 for(const p of [dst,...sidecars(dst)]){try{fs.lstatSync(p);throw Error('ARCHIVE_DESTINATION_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}}
 const plain=open(bytes,hex,id),dir=fs.mkdtempSync(path.join(parent,'.portafoglio-restore-')),tmp=path.join(dir,'archive.db');
 try{
  fs.writeFileSync(tmp,plain,{flag:'wx',mode:0o600});check(tmp);
  // Publish only after authentication and integrity validation; hard link is
  // exclusive and atomic on the same filesystem, no replacement of old data.
  // Windows requires a writable handle to flush the validated file.
  const fd=fs.openSync(tmp,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  fs.linkSync(tmp,dst);
  return {status:'restored',schema:3,certified:false,productionReady:false};
 }finally{plain.fill(0);fs.rmSync(dir,{recursive:true,force:true});}
}
module.exports={capture,restore,MAX,capacity};
