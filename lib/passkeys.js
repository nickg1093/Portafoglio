// Accesso solo da dispositivi registrati (passkey / WebAuthn): impronta, Face ID, Windows Hello (anche solo PIN), Touch ID.
// Sul server ci sono SOLO le chiavi pubbliche dei dispositivi: rubarle non serve a entrare.
'use strict';
const crypto = require('crypto');
const { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } = require('@simplewebauthn/server');

// Elenco dispositivi: variabile PASSKEYS = "nome|id|chiavePubblica|transports;nome|id|..."
function parseList(s) {
  // tollera il valore incollato con il prefisso "PASSKEYS=", tra virgolette o con spazi/andate a capo
  const v = String(s || '').trim().replace(/^PASSKEYS\s*=\s*/i, '').replace(/^["']|["']$/g, '').replace(/[\r\n\t]+/g, '');
  return v.split(';').map((x) => x.trim()).filter(Boolean).map((x) => {
    const [name, id, pk, tr] = x.split('|');
    return { name, id, publicKey: Buffer.from(pk, 'base64url'), transports: tr ? tr.split(',') : undefined, counter: 0 };
  }).filter((c) => c.id && c.publicKey.length);
}
const serialize = (list) => list.map((c) => [c.name, c.id, Buffer.from(c.publicKey).toString('base64url'), (c.transports || []).join(',')].join('|')).join(';');
const cleanName = (s) => String(s || 'Dispositivo').replace(/[|;\r\n]/g, ' ').trim().slice(0, 40) || 'Dispositivo';

const fromEnv = parseList(process.env.PASSKEYS);
if ((process.env.PASSKEYS || '').trim() && !fromEnv.length) console.error('[dispositivi] ATTENZIONE: PASSKEYS è impostata ma non contiene dispositivi validi: ricopiala dalla pagina.');
console.log(`[dispositivi] ${fromEnv.length} dispositivo/i salvati in PASSKEYS${fromEnv.length ? ': ' + fromEnv.map((c) => c.name).join(', ') : ''}`);
const creds = [...fromEnv]; // legacy only; pilot uses the encrypted archive.
let durableStore=null,bootstrapOpen=false,recoveryGrant=null;
async function configureDurable(store){
 if(durableStore||fromEnv.length||creds.length)throw Error('DEVICE_DURABLE_CONFIGURATION_CONFLICT');
 const rows=await store.list();bootstrapOpen=await store.mayBootstrap();recoveryGrant=await store.recoveryAuthorization?.()??null;creds.push(...rows);durableStore=store;
}

// Codici di registrazione: SETUP_CODE (solo se non c'è ancora nessun dispositivo) oppure inviti monouso da 10 minuti
const invites = new Map();
const actorOf=id=>'passkey:'+crypto.createHash('sha256').update(id).digest('hex');
const isActiveActor=actor=>creds.some(c=>actorOf(c.id)===actor);
function newInvite(issuer) {
  if(durableStore&&!isActiveActor(issuer))throw Error('Dispositivo non autorizzato.');
  if(invites.size>=20)throw Error('Troppi inviti pendenti.');
  const code = crypto.randomBytes(6).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, '7').slice(0, 8);
  invites.set(code, {expires:Date.now()+10*60*1000,issuer:durableStore?issuer:null});
  return code;
}
function useCode(code) {
  code = String(code || '').trim();
  if (!code) return false;
  const invite=invites.get(code.toUpperCase());
  if(invite&&invite.expires>Date.now()){invites.delete(code.toUpperCase());return durableStore?(isActiveActor(invite.issuer)?{issuer:invite.issuer}:false):true;}
  if(durableStore&&!creds.length&&recoveryGrant){const authorization=require('./device-recovery').authorize(recoveryGrant,code);if(authorization)return authorization;}
  const setup = process.env.SETUP_CODE || '';
  if (setup.length >= 16 && creds.length === 0 && (!durableStore||bootstrapOpen)) {
    const a = crypto.createHash('sha256').update(code).digest(), b = crypto.createHash('sha256').update(setup).digest();
    return crypto.timingSafeEqual(a,b)?(durableStore?{issuer:null}:true):false;
  }
  return false;
}

// Sfide in attesa (5 minuti)
const pending = new Map();
const putChallenge = (kind, challenge, extra = {}) => { const k = crypto.randomBytes(24).toString('base64url'); pending.set(k, { kind, challenge, t: Date.now(), ...extra }); return k; };
const takeChallenge = (k, kind) => { const p = pending.get(k); pending.delete(k); return p && p.kind === kind && Date.now() - p.t < 5 * 60 * 1000 ? p : null; };
setInterval(() => { const now = Date.now(); for (const [k, p] of pending) if (now - p.t > 5 * 60 * 1000) pending.delete(k); for (const [c, e] of invites) if (e.expires < now) invites.delete(c); }, 60000).unref();

async function registrationOptions(rpID, name, authorization) {
  if(durableStore&&(!authorization||typeof authorization!=='object'))throw Error('Autorizzazione registrazione mancante.');
  const opts = await generateRegistrationOptions({
    rpName: 'Portafoglio', rpID, userName: 'proprietario', userDisplayName: 'Proprietario', userID: Buffer.from('portafoglio-owner'),
    attestationType: 'none',
    excludeCredentials: creds.map((c) => ({ id: c.id, transports: c.transports })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  return { opts, key: putChallenge('reg', opts.challenge, { name: cleanName(name), authorization: durableStore?authorization:null }) };
}
async function registrationVerify(key, response, rpID, origin) {
  const p = takeChallenge(key, 'reg');
  if (!p) throw new Error('Richiesta scaduta: riprova.');
  const v = await verifyRegistrationResponse({ response, expectedChallenge: p.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
  if (!v.verified) throw new Error('Registrazione non riuscita.');
  const c = v.registrationInfo.credential;
  const record={name:p.name,id:c.id,publicKey:Buffer.from(c.publicKey),transports:c.transports,counter:c.counter||0};
  if(durableStore){
    const issuer=p.authorization?.issuer;
    if(p.authorization?.recoveryId){await durableStore.enrollRecovery(record,p.authorization);recoveryGrant=null;bootstrapOpen=false;}
    else if(issuer===null){if(!bootstrapOpen)throw Error('Registrazione iniziale già conclusa.');await durableStore.enrollFirst(record);bootstrapOpen=false;}
    else{if(!isActiveActor(issuer))throw Error('Invito non più autorizzato.');await durableStore.enrollInvited(record,issuer);}
  }
  creds.push(record);
  return {name:p.name,credentialId:c.id,...(durableStore?{persisted:true}:{passkeysValue:serialize(creds)})};
}
async function authenticationOptions(rpID) {
  const opts = await generateAuthenticationOptions({ rpID, userVerification: 'required', allowCredentials: [] });
  return { opts, key: putChallenge('auth', opts.challenge) };
}
async function authenticationVerify(key, response, rpID, origin) {
  const p = takeChallenge(key, 'auth');
  if (!p) throw new Error('Richiesta scaduta: riprova.');
  const c = creds.find((x) => x.id === response.id);
  if (!c) throw new Error('Dispositivo non registrato.');
  const v = await verifyAuthenticationResponse({ response, expectedChallenge: p.challenge, expectedOrigin: origin, expectedRPID: rpID,
    credential: { id: c.id, publicKey: c.publicKey, counter: c.counter, transports: c.transports }, requireUserVerification: true });
  if (!v.verified || !v.authenticationInfo.userVerified) throw new Error('Accesso non verificato.');
  if(durableStore&&!isActiveActor(actorOf(c.id)))throw Error('Dispositivo non autorizzato.');
  if(durableStore&&v.authenticationInfo.newCounter!==c.counter)await durableStore.advanceCounter(c.id,c.counter,v.authenticationInfo.newCounter);
  if(durableStore&&!isActiveActor(actorOf(c.id)))throw Error('Dispositivo non autorizzato.');
  c.counter = v.authenticationInfo.newCounter;
  return c.name;
}

async function revokeDurable(target,issuer){
 if(!durableStore||!isActiveActor(issuer)||target===issuer||!isActiveActor(target))throw Error('Revoca non consentita.');
 await durableStore.revoke(target,issuer);
 const i=creds.findIndex(c=>actorOf(c.id)===target);if(i>=0)creds.splice(i,1);
 for(const [code,invite] of invites)if(invite.issuer===target)invites.delete(code);
 for(const [key,p] of pending)if(p.authorization?.issuer===target)pending.delete(key);
}
const durableDevices=()=>creds.map(c=>({name:c.name,actor:actorOf(c.id)}));
const devices = () => creds.map((c) => ({ name: c.name, salvato: !!durableStore||fromEnv.some((e) => e.id === c.id) }));
const valueWithout = (i) => serialize(creds.filter((_, j) => j !== i));
const currentValue = () => serialize(creds);

module.exports = { configureDurable, requiresSetupCode:()=>durableStore?bootstrapOpen:creds.length===0, isActiveActor, durableDevices, revokeDurable, newInvite, useCode, registrationOptions, registrationVerify, authenticationOptions, authenticationVerify, devices, valueWithout, currentValue, count: () => creds.length };
