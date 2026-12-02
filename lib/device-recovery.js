'use strict';
// Offline recovery only, with the separately held archive key and dedicated
// repository credentials. No permanent recovery password and no API to arm.
const crypto=require('node:crypto');
const MAX_TTL=60*60*1000;
const hashCode=code=>crypto.createHash('sha256').update('portafoglio-device-recovery-v1\0').update(code).digest('hex');
const validCode=code=>typeof code==='string'&&/^[a-f0-9]{64}$/.test(code);
const nowIso=now=>new Date(now).toISOString();
function pending(db,now=Date.now()){
 const row=db.prepare("SELECT entity_id,action,after_json,occurred_at FROM audit_log WHERE entity='device_recovery' ORDER BY id DESC LIMIT 1").get();
 if(!row||row.action==='consume')return null;
 if(row.action!=='arm')throw Error('RECOVERY_AUDIT_INVALID');
 const p=JSON.parse(row.after_json);
 if(!/^[a-f0-9]{64}$/.test(row.entity_id)||!p||!validCode(p.codeHash)||!Number.isFinite(Date.parse(p.expiresAt))||Date.parse(p.expiresAt)-Date.parse(row.occurred_at)!==MAX_TTL||!Number.isFinite(Date.parse(row.occurred_at)))throw Error('RECOVERY_AUDIT_INVALID');
 if(Date.parse(row.occurred_at)>now||Date.parse(p.expiresAt)<=now)return null;
 return {id:row.entity_id,codeHash:p.codeHash,expiresAt:p.expiresAt};
}
function authorize(p,code,now=Date.now()){
 if(typeof code==='string')code=code.toLowerCase(); // mobile keyboards may capitalize hex
 if(!p||!validCode(code)||Date.parse(p.expiresAt)<=now||!validCode(p.codeHash))return false;
 return crypto.timingSafeEqual(Buffer.from(hashCode(code),'hex'),Buffer.from(p.codeHash,'hex'))?{recoveryId:p.id,codeHash:p.codeHash}:false;
}
function arm(db,code,now=Date.now()){
 if(!validCode(code)||!Number.isSafeInteger(now))throw Error('RECOVERY_CODE_REQUIRED');
 if(db.isTransaction!==true)throw Error('RECOVERY_TRANSACTION_REQUIRED');
 if(!db.prepare('SELECT count(*) n FROM devices').get().n)throw Error('RECOVERY_INITIAL_ENROLLMENT_ONLY');
 if(pending(db,now))throw Error('RECOVERY_ALREADY_ARMED');
 const id=crypto.randomBytes(32).toString('hex'),at=nowIso(now),expiresAt=nowIso(now+MAX_TTL);
 const active=db.prepare('SELECT credential_id FROM devices WHERE revoked_at IS NULL ORDER BY credential_id').all();
 const revoked=active.map(r=>'passkey:'+crypto.createHash('sha256').update(r.credential_id).digest('hex'));
 db.prepare('UPDATE devices SET revoked_at=? WHERE revoked_at IS NULL').run(at);
 db.prepare("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,'offline-recovery','device_recovery',?,'arm',?)").run(at,id,JSON.stringify({codeHash:hashCode(code),expiresAt,revoked}));
 return {id,expiresAt,revoked:revoked.length};
}
function check(db,authorization,now=Date.now()){
 const p=pending(db,now);
 if(!p||authorization?.recoveryId!==p.id||authorization?.codeHash!==p.codeHash||db.prepare('SELECT count(*) n FROM devices WHERE revoked_at IS NULL').get().n)throw Error('RECOVERY_AUTHORIZATION_INVALID');
 return p;
}
function consume(db,p,actor,now=Date.now()){
 if(db.isTransaction!==true)throw Error('RECOVERY_TRANSACTION_REQUIRED');
 db.prepare("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,'device_recovery',?,'consume',?)").run(nowIso(now),actor,p.id,JSON.stringify({enrolled:true}));
}
module.exports={pending,authorize,arm,check,consume,hashCode,MAX_TTL};
