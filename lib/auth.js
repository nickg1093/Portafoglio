// Sessioni lato server e limitazione dei tentativi.
'use strict';
const crypto = require('crypto');

// ---------- sessioni (in memoria: un riavvio del server le annulla tutte)
const IDLE = (Number(process.env.SESSION_IDLE_MIN) || 15) * 60 * 1000;
const ABS = (Number(process.env.SESSION_MAX_HOURS) || 12) * 3600 * 1000;
const sessions = new Map();
function createSession(meta) {
  const id = crypto.randomBytes(32).toString('base64url');
  sessions.set(id, { created: Date.now(), last: Date.now(), ...meta });
  return id;
}
function checkSession(id) {
  const s = id && sessions.get(id);
  if (!s) return null;
  const now = Date.now();
  if (now - s.last > IDLE || now - s.created > ABS) { sessions.delete(id); return null; }
  s.last = now;
  return s;
}
const destroySession = (id) => sessions.delete(id);
setInterval(() => { for (const [id] of sessions) checkSession(id); }, 60 * 1000).unref();

// ---------- limitazione tentativi
const perIp = new Map();
let global = { n: 0, t: Date.now() };
function loginAllowed(ip) {
  const now = Date.now();
  if (now - global.t > 3600 * 1000) global = { n: 0, t: now };
  if (global.n >= 30) return false; // blocco totale dopo 30 errori in un'ora, da qualsiasi IP
  const f = perIp.get(ip);
  return !(f && f.n >= 5 && now - f.t < 15 * 60 * 1000);
}
function loginFailed(ip) {
  const f = perIp.get(ip) || { n: 0, t: 0 };
  perIp.set(ip, { n: f.n + 1, t: Date.now() });
  global.n++;
}
const loginOk = (ip) => perIp.delete(ip);

module.exports = { createSession, checkSession, destroySession, loginAllowed, loginFailed, loginOk };
