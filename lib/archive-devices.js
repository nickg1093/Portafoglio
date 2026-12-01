'use strict';
// Credentials are public WebAuthn keys; persist them before acknowledging
// enrollment. Never persist private authenticators, invitations or setup codes.
const crypto=require('node:crypto');
const actor=id=>'passkey:'+crypto.createHash('sha256').update(id).digest('hex');
function fail(code){throw Error(code);}
function createStore(archive){
 if(!archive||typeof archive.read!=='function'||typeof archive.mutate!=='function')fail('DEVICE_ARCHIVE_REQUIRED');
 const active=db=>db.prepare('SELECT credential_id,public_key,sign_count,name,metadata_json FROM devices WHERE revoked_at IS NULL ORDER BY created_at,credential_id LIMIT 21').all();
 function decode(r){
  const metadata=JSON.parse(r.metadata_json??'{}');
  if(!/^[A-Za-z0-9_-]{1,2048}$/.test(r.credential_id)||!r.public_key?.length||r.public_key.length>4096||!Number.isSafeInteger(r.sign_count)||r.sign_count<0||typeof r.name!=='string'||r.name.length>40||!Array.isArray(metadata.transports)||metadata.transports.some(t=>!['usb','nfc','ble','internal','hybrid','smart-card','cable'].includes(t)))fail('DEVICE_INVALID_RECORD');
  return {id:r.credential_id,publicKey:Buffer.from(r.public_key),counter:r.sign_count,name:r.name,transports:metadata.transports};
 }
 async function list(){return archive.read(db=>{const rows=active(db);if(rows.length>20)fail('DEVICE_LIMIT');return rows.map(decode);});}
 async function enrollFirst(c){
  const row=decode({credential_id:c.id,public_key:c.publicKey,sign_count:c.counter,name:c.name,metadata_json:JSON.stringify({transports:c.transports??[]})});
  return archive.mutate(db=>{
   // Even if all devices have been revoked, never reopen bootstrap.
   if(db.prepare('SELECT count(*) n FROM devices').get().n!==0)fail('DEVICE_BOOTSTRAP_CLOSED');
   const now=new Date().toISOString();
   db.exec('BEGIN IMMEDIATE');
   try{
    db.prepare('INSERT INTO devices(credential_id,public_key,sign_count,name,created_at,metadata_json) VALUES(?,?,?,?,?,?)').run(row.id,row.publicKey,row.counter,row.name,now,JSON.stringify({transports:row.transports}));
    db.prepare("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,'device',?,'enroll',?)").run(now,actor(row.id),actor(row.id),JSON.stringify({enrolled:true}));
    db.exec('COMMIT');
   }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
  });
 }
 async function advanceCounter(id,previous,next){
  if(!Number.isSafeInteger(previous)||!Number.isSafeInteger(next)||previous<0||next<=previous)fail('DEVICE_COUNTER_INVALID');
  return archive.mutate(db=>{
   const r=db.prepare('UPDATE devices SET sign_count=? WHERE credential_id=? AND revoked_at IS NULL AND sign_count=?').run(next,id,previous);
   if(r.changes!==1)fail('DEVICE_COUNTER_CONFLICT');
  });
 }
 async function mayBootstrap(){return archive.read(db=>db.prepare('SELECT count(*) n FROM devices').get().n===0);}
 return {list,enrollFirst,advanceCounter,mayBootstrap};
}
module.exports={createStore};
