'use strict';
// Credentials are public WebAuthn keys; persist them before acknowledging
// enrollment. Never persist private authenticators, invitations or setup codes.
const crypto=require('node:crypto');
const actor=id=>'passkey:'+crypto.createHash('sha256').update(id).digest('hex');
function fail(code){throw Error(code);}
function createStore(archive,{recoveryEnabled=false,clock=Date.now}={}){
 const recovery=require('./device-recovery');
 if(!archive||typeof archive.read!=='function'||typeof archive.mutate!=='function')fail('DEVICE_ARCHIVE_REQUIRED');
 const active=db=>db.prepare('SELECT credential_id,public_key,sign_count,name,metadata_json FROM devices WHERE revoked_at IS NULL ORDER BY created_at,credential_id LIMIT 21').all();
 function decode(r){
  const metadata=JSON.parse(r.metadata_json??'{}');
  if(!/^[A-Za-z0-9_-]{1,2048}$/.test(r.credential_id)||!r.public_key?.length||r.public_key.length>4096||!Number.isSafeInteger(r.sign_count)||r.sign_count<0||typeof r.name!=='string'||r.name.length>40||!Array.isArray(metadata.transports)||metadata.transports.some(t=>!['usb','nfc','ble','internal','hybrid','smart-card','cable'].includes(t)))fail('DEVICE_INVALID_RECORD');
  return {id:r.credential_id,publicKey:Buffer.from(r.public_key),counter:r.sign_count,name:r.name,transports:metadata.transports};
 }
 async function list(){return archive.read(db=>{const rows=active(db);if(rows.length>20)fail('DEVICE_LIMIT');return rows.map(decode);});}
 async function enroll(c,issuer=null,authorization=null){
  const row=decode({credential_id:c.id,public_key:c.publicKey,sign_count:c.counter,name:c.name,metadata_json:JSON.stringify({transports:c.transports??[]})});
  return archive.mutate(db=>{
   // Even if all devices have been revoked, never reopen bootstrap.
   const rows=active(db);
   const nowMs=clock();
   let grant=null;
   if(authorization){if(!recoveryEnabled)fail('RECOVERY_DISABLED');grant=recovery.check(db,authorization,nowMs);}
   else if(issuer===null){if(db.prepare('SELECT count(*) n FROM devices').get().n!==0)fail('DEVICE_BOOTSTRAP_CLOSED');}
   else if(!rows.some(r=>actor(r.credential_id)===issuer))fail('DEVICE_ISSUER_REVOKED');
   if(rows.length>=20)fail('DEVICE_LIMIT');
   if(db.prepare('SELECT 1 FROM devices WHERE credential_id=?').get(row.id))fail('DEVICE_DUPLICATE');
   const now=new Date(nowMs).toISOString();
   db.exec('BEGIN IMMEDIATE');
   try{
    if(grant)grant=recovery.check(db,authorization,clock());
    db.prepare('INSERT INTO devices(credential_id,public_key,sign_count,name,created_at,metadata_json) VALUES(?,?,?,?,?,?)').run(row.id,row.publicKey,row.counter,row.name,now,JSON.stringify({transports:row.transports}));
    db.prepare("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,'device',?,'enroll',?)").run(now,actor(row.id),actor(row.id),JSON.stringify({enrolled:true,issuer,...(grant?{recovery:grant.id}:{})}));
    if(grant)recovery.consume(db,grant,actor(row.id),clock());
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
 async function revoke(target,issuer){
  if(typeof target!=='string'||!/^passkey:[a-f0-9]{64}$/.test(target)||target===issuer)fail('DEVICE_REVOCATION_INVALID');
  return archive.mutate(db=>{
   const rows=active(db),victim=rows.find(r=>actor(r.credential_id)===target);
   if(rows.length<2||!victim||!rows.some(r=>actor(r.credential_id)===issuer))fail('DEVICE_REVOCATION_INVALID');
   const now=new Date().toISOString();
   db.exec('BEGIN IMMEDIATE');
   try{
    if(db.prepare('UPDATE devices SET revoked_at=? WHERE credential_id=? AND revoked_at IS NULL').run(now,victim.credential_id).changes!==1)fail('DEVICE_REVOCATION_INVALID');
    db.prepare("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,'device',?,'revoke',?)").run(now,issuer,target,JSON.stringify({revoked:true}));
    db.exec('COMMIT');
   }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
  });
 }
 async function mayBootstrap(){return archive.read(db=>db.prepare('SELECT count(*) n FROM devices').get().n===0);}
 async function recoveryAuthorization(){return recoveryEnabled?archive.read(db=>recovery.pending(db,clock())):null;}
 return {list,enrollFirst:c=>enroll(c),enrollInvited:(c,issuer)=>enroll(c,issuer),enrollRecovery:(c,authorization)=>enroll(c,null,authorization),recoveryAuthorization,advanceCounter,mayBootstrap,revoke};
}
module.exports={createStore};
