'use strict';
const express = require('express');
const cookieParser = require('cookie-parser');
const fs = require('fs');
const path = require('path');
const officeCrypto = require('officecrypto-tool');
const { parseWorkbook } = require('./lib/excel');
const { compute, historyFor } = require('./lib/calc');
const { simulateBuy, simulateSell, ISIN_RE } = require('./lib/simulate');
const { quoteIsin } = require('./lib/prices');
const auth = require('./lib/auth');
const pk = require('./lib/passkeys');

const PORT = process.env.PORT || 3000;
// Modalità prova in locale (http://localhost, solo da questo computer): "npm run locale" su Windows, Mac e Linux
const DEV = process.env.DEV_INSECURE === '1' || process.argv.includes('--locale');
if (DEV && process.env.RENDER) { console.error('Modalità prova non consentita su Render.'); process.exit(1); }
if (DEV) {
  if (!process.env.SETUP_CODE) process.env.SETUP_CODE = require('crypto').randomBytes(12).toString('hex');
  if (!process.env.LOCAL_XLSX) process.env.LOCAL_XLSX = path.join(__dirname, 'Investimenti_Pro.xlsx');
}
const COOKIE = DEV ? 'sess' : '__Host-sess';
const XLSX_TTL = (Number(process.env.XLSX_TTL_MIN) || 3) * 60 * 1000;
const PRIVATE = path.join(__dirname, 'private');

// Dominio a cui sono legate le passkey: su Render è automatico (RENDER_EXTERNAL_HOSTNAME)
const RP_ID = process.env.RP_ID || process.env.RENDER_EXTERNAL_HOSTNAME || 'localhost';
const ORIGIN = process.env.ORIGIN || (DEV ? `http://localhost:${PORT}` : `https://${RP_ID}`);
if (pk.count() === 0 && (process.env.SETUP_CODE || '').length < 16) {
  console.error('Nessun dispositivo registrato e SETUP_CODE assente o troppo corto (min 16 caratteri): il server non parte.');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1); // Render: IP reale e HTTPS dal proxy
app.disable('x-powered-by');
app.use(cookieParser());

// ---------- intestazioni di sicurezza su ogni risposta
app.use((req, res, next) => {
  if (!DEV && req.headers['x-forwarded-proto'] && req.headers['x-forwarded-proto'] !== 'https') {
    return res.redirect(301, 'https://' + req.headers.host + req.originalUrl);
  }
  res.set({
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
    'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cache-Control': 'no-store, max-age=0', Pragma: 'no-cache', 'X-Robots-Tag': 'noindex, nofollow',
  });
  next();
});

// richieste che modificano qualcosa: solo dalla stessa origine (anti-CSRF, oltre a SameSite=Strict)
function sameOrigin(req, res, next) {
  const o = req.headers.origin;
  if (o && o !== `${req.protocol}://${req.headers.host}`) return res.status(403).send('Origine non consentita');
  next();
}

const session = (req) => auth.checkSession(req.cookies[COOKIE]);
function requireAuth(req, res, next) {
  if (session(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ errore: 'Sessione scaduta: accedi di nuovo.' });
  return res.redirect('/');
}

// ---------- pagine pubbliche: SOLO login e risorse neutre (icone, font)
const pub = (f) => (req, res) => res.sendFile(path.join(__dirname, 'public', f));
app.get('/login.css', pub('login.css'));
app.get('/login.js', pub('login.js'));
app.get('/webauthn.js', (req, res) => res.sendFile(path.join(__dirname, 'node_modules', '@simplewebauthn', 'browser', 'dist', 'bundle', 'index.umd.min.js')));
app.get(['/icon.svg', '/icon-180.png', '/icon-512.png', '/manifest.webmanifest'], (req, res) => res.sendFile(path.join(__dirname, 'public', req.path)));
app.get('/font.woff2', (req, res) => res.sendFile(require.resolve('@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2')));
app.get('/healthz', (req, res) => res.send('ok'));

app.get('/', (req, res) => {
  if (session(req)) return res.sendFile(path.join(PRIVATE, 'app.html'));
  const html = fs.readFileSync(path.join(__dirname, 'public', 'login.html'), 'utf8')
    .replace('<!--FIRST-->', pk.count() === 0 ? ' open' : '');
  res.type('html').send(html);
});

// ---------- accesso con passkey (solo dispositivi registrati)
const json = express.json({ limit: '20kb' });
const CH = DEV ? 'chal' : '__Host-chal';
const chalCookie = (res, v) => res.cookie(CH, v, { httpOnly: true, secure: !DEV, sameSite: 'strict', path: '/', maxAge: 5 * 60 * 1000 });
function startSession(req, res, name) {
  auth.loginOk(req.ip);
  const id = auth.createSession({ ip: req.ip, ua: req.headers['user-agent'] || '', device: name });
  console.log(`[accesso] ${name} da ${req.ip}`);
  res.cookie(COOKIE, id, { httpOnly: true, secure: !DEV, sameSite: 'strict', path: '/' });
}
const slow = () => new Promise((r) => setTimeout(r, 600 + Math.random() * 600));

app.post('/auth/login/options', sameOrigin, async (req, res) => {
  if (!auth.loginAllowed(req.ip)) return res.status(429).json({ errore: 'Troppi tentativi. Riprova più tardi.' });
  const { opts, key } = await pk.authenticationOptions(RP_ID);
  chalCookie(res, key);
  res.json(opts);
});
app.post('/auth/login/verify', sameOrigin, json, async (req, res) => {
  if (!auth.loginAllowed(req.ip)) return res.status(429).json({ errore: 'Troppi tentativi. Riprova più tardi.' });
  try {
    const name = await pk.authenticationVerify(req.cookies[CH], req.body, RP_ID, ORIGIN);
    res.clearCookie(CH, { path: '/' });
    startSession(req, res, name);
    res.json({ ok: true });
  } catch (e) {
    auth.loginFailed(req.ip);
    console.warn(`[accesso] rifiutato da ${req.ip}: ${e.message}`);
    await slow();
    res.status(401).json({ errore: 'Accesso non riuscito: questo dispositivo non è registrato o la verifica è stata annullata.' });
  }
});
app.post('/auth/register/options', sameOrigin, json, async (req, res) => {
  if (!auth.loginAllowed(req.ip)) return res.status(429).json({ errore: 'Troppi tentativi. Riprova più tardi.' });
  if (!pk.useCode(req.body.code)) {
    auth.loginFailed(req.ip);
    console.warn(`[registrazione] codice errato da ${req.ip}`);
    await slow();
    return res.status(403).json({ errore: 'Codice non valido o scaduto.' });
  }
  const { opts, key } = await pk.registrationOptions(RP_ID, req.body.name);
  chalCookie(res, key);
  res.json(opts);
});
app.post('/auth/register/verify', sameOrigin, json, async (req, res) => {
  try {
    const r = await pk.registrationVerify(req.cookies[CH], req.body, RP_ID, ORIGIN);
    res.clearCookie(CH, { path: '/' });
    console.log(`[registrazione] nuovo dispositivo "${r.name}" da ${req.ip}`);
    startSession(req, res, r.name);
    res.json({ ok: true, name: r.name, passkeys: r.passkeysValue });
  } catch (e) {
    auth.loginFailed(req.ip);
    res.status(400).json({ errore: 'Registrazione non riuscita: ' + e.message });
  }
});

app.post('/logout', sameOrigin, (req, res) => {
  auth.destroySession(req.cookies[COOKIE]);
  res.clearCookie(COOKIE, { httpOnly: true, secure: !DEV, sameSite: 'strict', path: '/' });
  res.redirect(303, '/');
});

// ---------- risorse dell'app: solo con sessione valida
app.get('/app.js', requireAuth, (req, res) => res.sendFile(path.join(PRIVATE, 'app.js')));
app.get('/app.css', requireAuth, (req, res) => res.sendFile(path.join(PRIVATE, 'app.css')));

// ---------- lettura del file Excel (link OneDrive solo lato server, file facoltativamente cifrato)
function oneDriveCandidates(link) {
  const b64 = Buffer.from(link).toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
  const sep = link.includes('?') ? '&' : '?';
  return [`https://api.onedrive.com/v1.0/shares/u!${b64}/root/content`, link + sep + 'download=1', link];
}
async function downloadXlsx(link) {
  for (const [i, url] of oneDriveCandidates(link).entries()) {
    try {
      const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      const head = buf.slice(0, 4).toString('hex');
      if (head.startsWith('504b') || head === 'd0cf11e0') return buf; // xlsx normale o cifrato
      throw new Error('risposta non riconosciuta');
    } catch (e) { console.error(`[onedrive] metodo ${i + 1}: ${e.message}`); }
  }
  throw new Error('Impossibile scaricare il file da OneDrive (dettagli nei log del server).');
}
async function decryptIfNeeded(buf) {
  if (!officeCrypto.isEncrypted(buf)) return buf;
  if (!process.env.XLSX_PASSWORD) throw new Error('Il file Excel è protetto da password: imposta XLSX_PASSWORD sul server.');
  try { return await officeCrypto.decrypt(buf, { password: process.env.XLSX_PASSWORD }); } catch { throw new Error('XLSX_PASSWORD non corretta.'); }
}

let wbCache = { t: 0, model: null, origine: '' };
let uploaded = null; // solo in memoria: niente file su disco
async function loadModel(force) {
  if (!force && wbCache.model && Date.now() - wbCache.t < XLSX_TTL) return wbCache;
  let buf = null, origine = '';
  if (process.env.ONEDRIVE_URL) {
    try { buf = await downloadXlsx(process.env.ONEDRIVE_URL); origine = 'OneDrive'; } catch (e) { if (!uploaded && !process.env.LOCAL_XLSX) throw e; }
  }
  if (!buf && uploaded) { buf = uploaded; origine = 'file caricato'; }
  if (!buf && process.env.LOCAL_XLSX && fs.existsSync(process.env.LOCAL_XLSX)) { buf = fs.readFileSync(process.env.LOCAL_XLSX); origine = 'file locale'; }
  if (!buf) throw new Error('Nessun file: imposta ONEDRIVE_URL oppure carica il file dalla pagina.');
  wbCache = { t: Date.now(), model: await parseWorkbook(await decryptIfNeeded(buf)), origine };
  return wbCache;
}

app.get('/api/devices', requireAuth, (req, res) => res.json({ dispositivi: pk.devices(), passkeys: pk.currentValue() }));
app.post('/api/invite', requireAuth, sameOrigin, (req, res) => res.json({ codice: pk.newInvite(), scade: 10 }));
app.post('/api/devices/remove', requireAuth, sameOrigin, json, (req, res) => res.json({ passkeys: pk.valueWithout(Number(req.body.index)) }));

app.get('/api/history', requireAuth, async (req, res) => {
  try {
    const { model } = await loadModel(false);
    res.json(await historyFor(model, String(req.query.tk || '')) || { punti: [] });
  } catch (e) { res.status(500).json({ errore: e.message }); }
});

// ---------- simulazioni (sola lettura: nulla viene salvato)
app.get('/api/quote', requireAuth, async (req, res) => {
  const isin = String(req.query.isin || '').trim().toUpperCase();
  if (!ISIN_RE.test(isin)) return res.status(400).json({ errore: 'ISIN non valido.' });
  try { res.json(await quoteIsin(isin)); } catch (e) { res.status(502).json({ errore: 'Dati non disponibili per questo ISIN.' }); }
});
app.post('/api/simula', requireAuth, sameOrigin, json, async (req, res) => {
  try {
    const { model } = await loadModel(false);
    const summary = await compute(model);
    const b = req.body || {};
    const out = b.tipo === 'vendita' ? await simulateSell(model, summary, b) : await simulateBuy(model, summary, b);
    res.json(out);
  } catch (e) { res.status(400).json({ errore: e.message }); }
});

app.get('/api/data', requireAuth, async (req, res) => {
  try {
    const { model, origine } = await loadModel(req.query.ricarica === '1');
    const out = await compute(model);
    out.origine = origine;
    res.json(out);
  } catch (e) {
    console.error('[dati]', e.message);
    res.status(500).json({ errore: e.message });
  }
});
app.post('/api/upload', requireAuth, sameOrigin, express.raw({ type: '*/*', limit: '30mb' }), async (req, res) => {
  try {
    const plain = await decryptIfNeeded(req.body);
    if (plain.slice(0, 2).toString() !== 'PK') throw new Error('Il file non è un .xlsx');
    await parseWorkbook(plain);
    uploaded = req.body;
    wbCache.t = 0;
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ errore: e.message }); }
});

app.use((req, res) => res.status(404).send('Non trovato'));
if (DEV) {
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`\nMODALITÀ PROVA (solo da questo computer): apri http://localhost:${PORT}`);
    if (pk.count() === 0) console.log(`Codice per registrare il dispositivo: ${process.env.SETUP_CODE}`);
    console.log(`File Excel: ${process.env.ONEDRIVE_URL ? 'link OneDrive' : process.env.LOCAL_XLSX + (fs.existsSync(process.env.LOCAL_XLSX) ? '' : '  ⚠ NON TROVATO: copialo in questa cartella')}\n`);
  });
} else app.listen(PORT, () => console.log('Portafoglio in ascolto sulla porta ' + PORT));
