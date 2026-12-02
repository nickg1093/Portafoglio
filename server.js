'use strict';
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const fs = require('fs');
const path = require('path');
const officeCrypto = require('officecrypto-tool');
const { parseWorkbook } = require('./lib/excel');
const { downloadOneDrive } = require('./lib/onedrive');
const { compute, historyFor } = require('./lib/calc');
const { simulateBuy, simulateSell, ISIN_RE } = require('./lib/simulate');
const { quoteIsin, infoIsin } = require('./lib/prices');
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
const pilotConfig=require('./lib/archive-pilot').config(process.env);
if (!pilotConfig && pk.count() === 0 && (process.env.SETUP_CODE || '').length < 16) {
  console.error('Nessun dispositivo registrato e SETUP_CODE assente o troppo corto (min 16 caratteri): il server non parte.');
  process.exit(1);
}
 
let pilotArchive=null,pilotMarket=null;
const app = express();
app.set('trust proxy', 1); // Render: IP reale e HTTPS dal proxy
app.disable('x-powered-by');
app.use(cookieParser());
// A synthetic pilot cannot reach the workbook or legacy database APIs.
if(pilotConfig)app.use((req,res,next)=>{
 const host=new URL(pilotConfig.origin).host;
 if(req.path==='/healthz')return next();
 if(req.headers.host!==host||!req.secure||req.get('sec-fetch-site')==='cross-site')return res.status(403).end();
 const publicPaths=new Set(['/','/ui-tokens.css','/ui-icons.svg','/theme-init.js','/ui-feedback.js','/ui-controls.js','/login.css','/login.js','/webauthn.js','/icon.svg','/icon-180.png','/icon-512.png','/manifest.webmanifest','/font.woff2','/app.css','/v3','/v3.js','/v3.css','/v3-operations.js','/v3-analysis.js','/v3-settings.js','/v3-events.js','/auth/login/options','/auth/login/verify','/auth/register/options','/auth/register/verify','/logout']);
 if(!publicPaths.has(req.path)&&!req.path.startsWith('/api/v3/'))return res.status(404).end();
 if(req.method==='POST'&&req.headers.origin!==pilotConfig.origin)return res.status(403).end();
 next();
});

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

const session = req=>{const s=auth.checkSession(req.cookies[COOKIE]);if(!pilotConfig)return s;return pilotArchive?.state().status!=='recovery_required'&&s&&pk.isActiveActor(s.actor)?s:null;};
function requireAuth(req, res, next) {
  if (session(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ errore: 'Sessione scaduta: accedi di nuovo.' });
  return res.redirect('/');
}

// ---------- pagine pubbliche: SOLO login e risorse neutre (icone, font)
const pub = (f) => (req, res) => res.sendFile(path.join(__dirname, 'public', f));
// Public design assets only; the app HTML, JS, CSS and API remain authenticated.
app.get('/ui-tokens.css', pub('ui-tokens.css'));
app.get('/ui-icons.svg', pub('ui-icons.svg'));
app.get('/theme-init.js', pub('theme-init.js'));
app.get('/ui-feedback.js', pub('ui-feedback.js'));
app.get('/ui-controls.js', pub('ui-controls.js'));
app.get('/login.css', pub('login.css'));
app.get('/login.js', pub('login.js'));
app.get('/webauthn.js', (req, res) => res.sendFile(path.join(__dirname, 'node_modules', '@simplewebauthn', 'browser', 'dist', 'bundle', 'index.umd.min.js')));
app.get(['/icon.svg', '/icon-180.png', '/icon-512.png', '/manifest.webmanifest'], (req, res) => res.sendFile(path.join(__dirname, 'public', req.path)));
app.get('/font.woff2', (req, res) => res.sendFile(require.resolve('@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2')));
app.get('/healthz', (req, res) => pilotConfig&&pilotArchive?.state().status!=='ready'&&pilotArchive?.state().status!=='busy'?res.status(503).send('unavailable'):res.send('ok'));

app.get('/', (req, res) => {
  if (session(req)) {
    if(pilotConfig)return res.redirect('/v3');
    if(process.env.PORTAFOGLIO_V3_STAGE_DB&&DEV) return res.type('html').send(fs.readFileSync(path.join(PRIVATE,'app.html'),'utf8').replace('<!--STAGE_LINK-->','<a class="btn" href="/v3">Prova v3</a>'));
    return res.sendFile(path.join(PRIVATE, 'app.html'));
  }
  const html = fs.readFileSync(path.join(__dirname, 'public', 'login.html'), 'utf8')
    .replace('<!--FIRST-->', pk.count() === 0 ? ' open' : '');
  res.type('html').send(html);
});

// ---------- accesso con passkey (solo dispositivi registrati)
const json = express.json({ limit: '20kb' });
const CH = DEV ? 'chal' : '__Host-chal';
const chalCookie = (res, v) => res.cookie(CH, v, { httpOnly: true, secure: !DEV, sameSite: 'strict', path: '/', maxAge: 5 * 60 * 1000 });
function startSession(req, res, name, credentialId) {
  const actor = 'passkey:' + crypto.createHash('sha256').update(credentialId).digest('hex');
  auth.loginOk(req.ip);
  const id = auth.createSession({ ip: req.ip, ua: req.headers['user-agent'] || '', device: name, actor });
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
    startSession(req, res, name, req.body.id);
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
  const authorization=pk.useCode(req.body.code);
  if (!authorization) {
    auth.loginFailed(req.ip);
    console.warn(`[registrazione] codice errato da ${req.ip}`);
    await slow();
    return res.status(403).json({ errore: 'Codice non valido o scaduto.' });
  }
  const { opts, key } = await pk.registrationOptions(RP_ID, req.body.name, authorization);
  chalCookie(res, key);
  res.json(opts);
});
app.post('/auth/register/verify', sameOrigin, json, async (req, res) => {
  try {
    const r = await pk.registrationVerify(req.cookies[CH], req.body, RP_ID, ORIGIN);
    res.clearCookie(CH, { path: '/' });
    console.log(`[registrazione] nuovo dispositivo "${r.name}" da ${req.ip}`);
    startSession(req, res, r.name, r.credentialId);
    res.json({ ok: true, name: r.name, ...(r.persisted?{persisted:true}:{passkeys:r.passkeysValue}) });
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
async function downloadXlsx(link) {
  const { buf } = await downloadOneDrive(link, (m) => console.log('[onedrive] ' + m));
  return buf;
}
async function decryptIfNeeded(buf) {
  if (!officeCrypto.isEncrypted(buf)) return buf;
  if (!process.env.XLSX_PASSWORD) throw new Error('Il file Excel è protetto da password: imposta XLSX_PASSWORD sul server.');
  try { return await officeCrypto.decrypt(buf, { password: process.env.XLSX_PASSWORD }); } catch { throw new Error('XLSX_PASSWORD non corretta.'); }
}

let wbCache = { t: 0, model: null, origine: '' };
let uploaded = null; // solo in memoria: niente file su disco
// Una sola lettura alla volta (la pagina fa più richieste insieme); dopo un errore OneDrive si riprova dopo 2 minuti
let inCorso = null, erroreOneDrive = { t: 0, msg: '' };
function loadModel(force) {
  if (!force && wbCache.model && Date.now() - wbCache.t < XLSX_TTL) return Promise.resolve(wbCache);
  if (!inCorso) inCorso = caricaModello(force).finally(() => { inCorso = null; });
  return inCorso;
}
async function caricaModello(force) {
  let buf = null, origine = '';
  if (process.env.ONEDRIVE_URL && (force || Date.now() - erroreOneDrive.t > 120e3)) {
    try { buf = await downloadXlsx(process.env.ONEDRIVE_URL); origine = 'OneDrive'; erroreOneDrive = { t: 0, msg: '' }; } catch (e) { erroreOneDrive = { t: Date.now(), msg: e.message }; }
  }
  if (!buf && uploaded) { buf = uploaded; origine = 'file caricato'; }
  if (!buf && process.env.LOCAL_XLSX && fs.existsSync(process.env.LOCAL_XLSX)) { buf = fs.readFileSync(process.env.LOCAL_XLSX); origine = 'file locale'; }
  if (!buf && wbCache.model && wbCache.origine === 'OneDrive') { wbCache.t = Date.now(); wbCache.vecchio = true; return wbCache; } // ultima copia valida
  if (!buf) throw new Error(erroreOneDrive.msg || 'Nessun file: imposta ONEDRIVE_URL oppure carica il file dalla pagina.');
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
// ---- Dati di mercato per la Power Query dell'Excel (Dati → Aggiorna tutto).
// Solo dati PUBBLICI degli ISIN richiesti (prezzi, cedole, scadenze, rendimenti): nessuna quantità o dato personale.
// Accesso con il token EXCEL_TOKEN (almeno 32 caratteri) nell'intestazione Authorization; senza token la rotta non esiste.
const EXCEL_TOKEN = process.env.EXCEL_TOKEN || '';
const excelHits = new Map();
function tokenOk(req) {
  if (EXCEL_TOKEN.length < 32) return false;
  const h = String(req.get('authorization') || '');
  const t = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  const a = crypto.createHash('sha256').update(t).digest(), b = crypto.createHash('sha256').update(EXCEL_TOKEN).digest();
  return t.length > 0 && crypto.timingSafeEqual(a, b);
}
app.get('/api/excel/mercato', async (req, res) => {
  if (EXCEL_TOKEN.length < 32) return res.status(404).end();
  const ip = req.ip, now = Date.now();
  const h = (excelHits.get(ip) || []).filter((t) => now - t < 60e3);
  if (h.length >= 20) return res.status(429).type('text/plain').send('Troppe richieste: riprova tra un minuto.');
  h.push(now); excelHits.set(ip, h);
  if (!tokenOk(req)) { console.warn('[excel] token non valido da', ip); return res.status(401).type('text/plain').send('Token non valido.'); }
  const isins = [...new Set(String(req.query.isin || '').toUpperCase().split(/[,;\s]+/).filter((x) => ISIN_RE.test(x)))].slice(0, 80);
  const righe = await Promise.all(isins.map((i) => infoIsin(i).catch(() => ({ isin: i, errore: 'non disponibile' }))));
  const d = (x) => (x instanceof Date && !isNaN(x) ? x.toISOString().slice(0, 10) : '');
  const n = (x, k = 1) => (typeof x === 'number' && isFinite(x) ? String(+(x * k).toFixed(8)) : '');
  const t = (x) => (x == null ? '' : '"' + String(x).replace(/"/g, '""').replace(/[\r\n;]+/g, ' ') + '"');
  const cols = ['isin', 'prezzo', 'fonte', 'aggiornato', 'cedola_pct', 'cedole_anno', 'scadenza', 'rend_lordo_pct', 'rend_netto_pct', 'nome', 'tipo', 'struttura',
    'godimento', 'lotto', 'ter_pct', 'emittente', 'valuta', 'chiusura_prec', 'quotazione', 'rend_lordo_stfi_pct', 'rend_netto_stfi_pct', 'url'];
  const out = [cols.join(';')];
  for (const q of righe) {
    const st = q.stfi || {};
    out.push([q.isin, n(q.prezzo), t(q.fonte ? q.fonte + (q.etichettaPrezzo ? ' (' + q.etichettaPrezzo + ')' : '') : q.errore || 'non trovato'), new Date().toISOString().slice(0, 19),
      n(q.cedola, 100), n(q.frequenza), d(q.scadenza), n(q.rendLordoBI ?? st.ytmLordo), n(q.rendNettoBI ?? st.ytmNetto), t(q.nome), t(q.tipo), t(q.struttura),
      d(q.godimento), n(q.lotto), n(q.ter, 100), t(q.emittente), t(q.valuta), n(q.chiusuraPrec), t(q.quot), n(st.ytmLordo), n(st.ytmNetto), t(q.url)].join(';'));
  }
  console.log(`[excel] dati di mercato per ${isins.length} ISIN`);
  res.set('Cache-Control', 'no-store').type('text/csv; charset=utf-8').send(out.join('\r\n'));
});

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

// Phase 9.2: opt-in, read-only SQLite; no automatic migration or Excel fallback.
// A missing database is an explicit state, never an empty portfolio.
// Catalogue; only the configured local database, never the workbook or public cache.
function instrumentDb(req,res,write){
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename)){res.status(write?409:200).json(write?{errore:'Archivio gestionale non collegato.'}:{status:'unconfigured'});return;}
 if(process.memoryUsage.rss()>350*1024*1024){res.status(503).json({errore:'Archivio temporaneamente non disponibile.'});return;}
 let db;
 try{
  const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(filename,{readOnly:!write});
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=1000');
  if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
  const catalogue=require('./lib/instrument-catalogue');
  if(!write)db.exec('PRAGMA query_only=ON;BEGIN');
  const result=write?catalogue.save(db,req.body):catalogue.list(db);
  if(!write)db.exec('COMMIT');
  res.json(result);
 }catch(e){res.status([400,404,409].includes(e.status)?e.status:503).json({errore:[400,404,409].includes(e.status)?e.message:'Anagrafica non disponibile.'});}
 finally{db?.close();}
}
app.get('/api/instruments',requireAuth,(req,res)=>instrumentDb(req,res,false));
app.post('/api/instruments',requireAuth,sameOrigin,json,(req,res)=>{
 if(req.headers.origin!==req.protocol+'://'+req.headers.host)return res.status(403).json({errore:'Origine non consentita.'});
 instrumentDb(req,res,true);
});

// Phase 9.4: isolated authenticated SQLite register, no Excel writes.
function movementDb(req,res,write){
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename))return res.status(write?409:200).json(write?{errore:'Archivio gestionale non collegato.'}:{status:'unconfigured'});
 if(process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Archivio temporaneamente non disponibile.'});
 let db;
 try{
  const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(filename,{readOnly:!write});
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=1000');
  if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
  const register=require('./lib/movement-register');
  if(!write)db.exec('PRAGMA query_only=ON;BEGIN');
  const result=write?register.save(db,req.body):register.list(db);
  if(!write)db.exec('COMMIT');
  res.json(result);
 }catch(e){const safe=[400,404,409].includes(e.status);res.status(safe?e.status:503).json({errore:safe?e.message:'Registro movimenti non disponibile.'});}
 finally{db?.close();}
}
app.get('/api/movements',requireAuth,(req,res)=>movementDb(req,res,false));
app.post('/api/movements',requireAuth,sameOrigin,json,(req,res)=>{
 if(req.headers.origin!==req.protocol+'://'+req.headers.host)return res.status(403).json({errore:'Origine non consentita.'});
 movementDb(req,res,true);
});
// Phase 9.5: cash accounts and movements share the SQLite ledger.
function liquidityDb(req,res,write){
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename))return res.status(write?409:200).json(write?{errore:'Archivio gestionale non collegato.'}:{status:'unconfigured'});
 if(process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Archivio temporaneamente non disponibile.'});
 let db;
 try{
  const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(filename,{readOnly:!write});
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=1000');
  if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
  const cash=require('./lib/liquidity');
  if(!write)db.exec('PRAGMA query_only=ON;BEGIN');
  const result=write?cash.save(db,req.body):cash.list(db);
  if(!write)db.exec('COMMIT');
  res.json(result);
 }catch(e){const safe=[400,404,409].includes(e.status);res.status(safe?e.status:503).json({errore:safe?e.message:'Liquidità non disponibile.'});}
 finally{db?.close();}
}
app.get('/api/liquidity',requireAuth,(req,res)=>liquidityDb(req,res,false));
app.post('/api/liquidity',requireAuth,sameOrigin,json,(req,res)=>{
 if(req.headers.origin!==req.protocol+'://'+req.headers.host)return res.status(403).json({errore:'Origine non consentita.'});
 liquidityDb(req,res,true);
});
// Phase 9.6: projection and recorded cash events from the SQLite archive.
function calendarDb(req,res,write){
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename))return res.status(write?409:200).json(write?{errore:'Archivio gestionale non collegato.'}:{status:'unconfigured'});
 if(process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Archivio temporaneamente non disponibile.'});
 let db;
 try{
  const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(filename,{readOnly:!write});
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=1000');
  if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
  const calendar=require('./lib/financial-calendar');
  if(!write)db.exec('PRAGMA query_only=ON;BEGIN');
  const result=write?calendar.save(db,req.body):calendar.list(db,{from:req.query.from??null,to:req.query.to??null});
  if(!write)db.exec('COMMIT');
  res.json(result);
 }catch(e){const safe=[400,404,409].includes(e.status);res.status(safe?e.status:503).json({errore:safe?e.message:'Calendario non disponibile.'});}
 finally{db?.close();}
}
app.get('/api/calendar',requireAuth,(req,res)=>calendarDb(req,res,false));
app.post('/api/calendar',requireAuth,sameOrigin,json,(req,res)=>{
 if(req.headers.origin!==req.protocol+'://'+req.headers.host)return res.status(403).json({errore:'Origine non consentita.'});
 calendarDb(req,res,true);
});
// Phase 9.7: simulations are strictly read-only, even for POST.
function simulationDb(req,res,calculate){
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename))return res.status(calculate?409:200).json(calculate?{errore:'Archivio gestionale non collegato.'}:{status:'unconfigured'});
 if(process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Simulazione temporaneamente non disponibile.'});
 let db;
 try{
  const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(filename,{readOnly:true});
  db.exec('PRAGMA query_only=ON;PRAGMA busy_timeout=1000;BEGIN');
  if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
  const sim=require('./lib/portfolio-simulation');
  const result=calculate?sim.simulate(db,req.body):sim.list(db);
  db.exec('COMMIT');res.json(result);
 }catch(e){const safe=[400,404,409].includes(e.status);res.status(safe?e.status:503).json({errore:safe?e.message:'Simulazione non disponibile. Verificare i dati.'});}
 finally{db?.close();}
}
app.get('/api/simulation',requireAuth,(req,res)=>simulationDb(req,res,false));
app.post('/api/simulation',requireAuth,sameOrigin,json,(req,res)=>{
 if(req.headers.origin!==req.protocol+'://'+req.headers.host)return res.status(403).json({errore:'Origine non consentita.'});
 simulationDb(req,res,true);
});
// Phase 9.8: fiscal evidence, separate from actual accounting movements.
function fiscalDb(req,res,write){
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename))return res.status(write?409:200).json(write?{errore:'Archivio gestionale non collegato.'}:{status:'unconfigured'});
 if(process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Archivio fiscale temporaneamente non disponibile.'});
 let db;
 try{
  const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(filename,{readOnly:!write});
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=1000');
  if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
  const fiscal=require('./lib/fiscal-register');
  if(!write)db.exec('PRAGMA query_only=ON;BEGIN');
  const result=write?fiscal.save(db,req.body):fiscal.dashboard(db,req.query.asOf?{asOf:req.query.asOf}:{});
  if(!write)db.exec('COMMIT');
  res.json(result);
 }catch(e){const safe=[400,404,409].includes(e.status);res.status(safe?e.status:503).json({errore:safe?e.message:'Archivio fiscale non disponibile. Verificare i dati.'});}
 finally{db?.close();}
}
app.get('/api/fiscal',requireAuth,(req,res)=>fiscalDb(req,res,false));
app.post('/api/fiscal',requireAuth,sameOrigin,json,(req,res)=>{
 if(req.headers.origin!==req.protocol+'://'+req.headers.host)return res.status(403).json({errore:'Origine non consentita.'});
 fiscalDb(req,res,true);
});
// Phase 9.9: exact-date history, read-only and bounded.
app.get('/api/portfolio-history',requireAuth,(req,res)=>{
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename))return res.json({status:'unconfigured'});
 if(process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Storico temporaneamente non disponibile.'});
 let db;
 try{
  const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(filename,{readOnly:true});
  db.exec('PRAGMA query_only=ON;PRAGMA busy_timeout=1000;BEGIN');
  if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
  const q=req.query;for(const k of ['from','to','scope','frequency','reference'])if(q[k]!=null&&typeof q[k]!=='string')return res.status(400).json({errore:'Parametri non validi.'});
  const result=require('./lib/portfolio-history').report(db,{from:q.from??null,to:q.to??null,scope:q.scope??'securities',frequency:q.frequency??'monthly',reference:q.reference||null});
  db.exec('COMMIT');res.json(result);
 }catch(e){const safe=[400,404,409].includes(e.status);res.status(safe?e.status:503).json({errore:safe?e.message:'Storico non disponibile. Verificare i dati.'});}
 finally{db?.close();}
});
// Phase 9.10: versioned management settings, not tax or ledger edits.
function settingsDb(req,res,write){
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename))return res.status(write?409:200).json(write?{errore:'Archivio gestionale non collegato.'}:{status:'unconfigured'});
 if(process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Impostazioni temporaneamente non disponibili.'});
 let db;
 try{
  const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(filename,{readOnly:!write});
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=1000');
  if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
  const settings=require('./lib/management-settings');
  if(!write)db.exec('PRAGMA query_only=ON;BEGIN');
  const result=write?settings.save(db,req.body):settings.list(db);
  if(!write)db.exec('COMMIT');res.json(result);
 }catch(e){const safe=[400,404,409].includes(e.status);res.status(safe?e.status:503).json({errore:safe?e.message:'Impostazioni non disponibili. Verificare i dati.'});}
 finally{db?.close();}
}
app.get('/api/settings',requireAuth,(req,res)=>settingsDb(req,res,false));
app.post('/api/settings',requireAuth,sameOrigin,json,(req,res)=>{
 if(req.headers.origin!==req.protocol+'://'+req.headers.host)return res.status(403).json({errore:'Origine non consentita.'});
 settingsDb(req,res,true);
});
// Phase 9.11: bounded import preview and explicit atomic commit.
let importBusy=false;
async function exchangeDb(req,res,action){
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename))return action==='info'?res.json({status:'unconfigured'}):res.status(409).json({errore:'Archivio gestionale non collegato.'});
 if(importBusy||process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Import/export temporaneamente non disponibile.'});
 let db;importBusy=true;
 try{
  const exchange=require('./lib/portfolio-exchange');
  let file=null;
  if(action==='preview'||action==='commit'){
   const b=req.body;
   if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['format','data','revision','confirm'].includes(k)))return res.status(400).json({errore:'Richiesta non valida.'});
   if(action==='commit'&&b.confirm!==true)return res.status(400).json({errore:'Conferma esplicita obbligatoria.'});
   file=await exchange.decode(b.format,b.data);
  }
  const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(filename,{readOnly:action!=='commit'});
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=1000');
  if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
  if(action!=='commit')db.exec('PRAGMA query_only=ON;BEGIN');
  if(action==='export'){
   const kind=req.params.kind;
   const content=kind==='template-xlsx'?await exchange.templateXlsx():exchange.exportCsv(db,kind);
   db.exec('COMMIT');
   return res.set('Content-Disposition','attachment; filename="portafoglio-'+(kind==='template-xlsx'?'modello.xlsx':kind+'.csv')+'"').type(kind==='template-xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv; charset=utf-8').send(content);
  }
  const result=action==='info'?exchange.info(db):action==='preview'?exchange.plan(db,file):exchange.commit(db,file,req.body.revision);
  if(action!=='commit')db.exec('COMMIT');res.json(result);
 }catch(e){const safe=[400,404,409].includes(e.status);res.status(safe?e.status:503).json({errore:safe?e.message:'Import/export non disponibile. Verificare il file e i dati.'});}
 finally{db?.close();importBusy=false;}
}
app.get('/api/exchange',requireAuth,(req,res)=>exchangeDb(req,res,'info'));
app.get('/api/exchange/export/:kind',requireAuth,(req,res)=>exchangeDb(req,res,'export'));
const exchangeJson=express.json({limit:'750kb',inflate:false});
for(const action of ['preview','commit'])app.post('/api/exchange/'+action,requireAuth,sameOrigin,exchangeJson,(req,res)=>{
 if(req.headers.origin!==req.protocol+'://'+req.headers.host)return res.status(403).json({errore:'Origine non consentita.'});
 return exchangeDb(req,res,action);
});
// Phase 9.12: bounded, read-only diagnostic snapshot. No repair, network
// requests, credential disclosure or automatic changes to the archive.
app.get('/api/quality',requireAuth,(req,res)=>{
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename))return res.json({status:'unconfigured',certified:false});
 if(process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Diagnostica temporaneamente non disponibile.'});
 let db;
 try{
  const {DatabaseSync}=require('node:sqlite');db=new DatabaseSync(filename,{readOnly:true});
  db.exec('PRAGMA query_only=ON;PRAGMA busy_timeout=1000;BEGIN');
  const result=require('./lib/data-quality').inspect(db);
  db.exec('COMMIT');res.json(result);
 }catch{res.status(503).json({errore:'Diagnostica non disponibile. Nessun dato modificato.'});}
 finally{db?.close();}
});
app.get('/api/summary', requireAuth, (req,res)=>{
 const filename=process.env.PORTAFOGLIO_DB;
 if(!filename||!fs.existsSync(filename))return res.json({status:'unconfigured'});
 if(process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Riepilogo temporaneamente non disponibile.'});
 let db;
 try{
  const {DatabaseSync}=require('node:sqlite');
  db=new DatabaseSync(filename,{readOnly:true});db.exec('PRAGMA query_only=ON;PRAGMA busy_timeout=1000;BEGIN');
  const result=require('./lib/portfolio-summary').querySummary(db);
  db.exec('COMMIT');res.json(result);
 }catch(e){console.error('[summary]',/^[A-Z_0-9]+$/.test(e.message)?e.message:'SUMMARY_ERROR');res.status(503).json({errore:'Riepilogo non disponibile. Verifica il database.'});}
 finally{db?.close();}
});
app.get('/api/data', requireAuth, async (req, res) => {
  try {
    const { model, origine } = await loadModel(req.query.ricarica === '1');
    const out = await compute(model);
    out.origine = origine;
    out.dispositiviNonSalvati = pk.devices().filter((d) => !d.salvato).length;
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

// Phase 9.R.2f.1: strictly local, opt-in v3 API. Never use PORTAFOGLIO_DB.
const stagingV3 = process.env.PORTAFOGLIO_V3_STAGE_DB;
if(stagingV3){
 if(!DEV || process.env.RENDER || ORIGIN !== 'http://localhost:'+PORT || RP_ID!=='localhost')throw Error('V3_STAGE_LOCAL_ONLY');
 const {createRouter}=require('./lib/custody-api');
 app.use('/api/v3',createRouter({filename:stagingV3,activeFilename:process.env.PORTAFOGLIO_DB,origin:ORIGIN,session:req=>session(req)}));
 for(const [url,file] of [['/v3','v3.html'],['/v3.js','v3.js'],['/v3.css','v3.css'],['/v3-operations.js','v3-operations.js'],['/v3-analysis.js','v3-analysis.js'],['/v3-settings.js','v3-settings.js'],['/v3-events.js','v3-events.js']])app.get(url,requireAuth,(req,res)=>{
  if(req.headers.host!==new URL(ORIGIN).host||req.get('sec-fetch-site')==='cross-site')return res.status(403).end();
  if(!/^passkey:[a-f0-9]{64}$/.test(session(req)?.actor??''))return res.redirect('/');
  res.sendFile(path.join(PRIVATE,file));
 });
}
async function finishStartup(){
 if(pilotConfig){
  pilotArchive=await require('./lib/archive-pilot').boot(pilotConfig);
  await pk.configureDurable(require('./lib/archive-devices').createStore(pilotArchive,{recoveryEnabled:pilotConfig.mode==='production'}));
  if(pk.requiresSetupCode()&&(process.env.SETUP_CODE||'').length<16)throw Error('ARCHIVE_INITIAL_SETUP_CODE_REQUIRED');
  if(pilotConfig.market||pilotConfig.projection)pilotMarket=await require('./lib/archive-market-overlay').createOverlay(pilotArchive,{remote:pilotConfig.market,projection:pilotConfig.projection});
  const {createRouter}=require('./lib/custody-api');
  app.get('/api/v3/devices',requireAuth,(req,res)=>{if(Object.keys(req.query).length)return res.status(400).json({errore:'Parametri non validi.'});res.json({devices:pk.durableDevices(),current:session(req).actor});});
  app.post('/api/v3/devices/invite',requireAuth,json,(req,res)=>{if(Object.keys(req.query).length||!req.is('application/json')||!req.body||Array.isArray(req.body)||Object.keys(req.body).length)return res.status(400).json({errore:'Richiesta non valida.'});try{res.json({code:pk.newInvite(session(req).actor),expiresMinutes:10});}catch{res.status(409).json({errore:'Invito non disponibile.'});}});
  app.post('/api/v3/devices/revoke',requireAuth,json,async(req,res)=>{
   const s=session(req),b=req.body;
   if(Object.keys(req.query).length||!req.is('application/json')||!b||Array.isArray(b)||Object.keys(b).some(k=>!['actor','confirm'].includes(k))||b.confirm!==true||!/^passkey:[a-f0-9]{64}$/.test(b.actor??'')||b.actor===s.actor)return res.status(400).json({errore:'Revoca non valida.'});
   try{await pk.revokeDurable(b.actor,s.actor);auth.destroyActorSessions(b.actor);res.json({ok:true});}
   catch{res.status(503).json({errore:'Revoca non confermata. Verificare lo stato prima di ripetere.'});}
  });
  app.use('/api/v3',createRouter({durable:pilotArchive,hostedPilot:pilotConfig.mode==='pilot',hostedProduction:pilotConfig.mode==='production',origin:pilotConfig.origin,session:req=>session(req),marketStatus:()=>pilotMarket?.state()??{status:'disabled'}}));
  for(const [url,file] of [['/v3','v3.html'],['/v3.js','v3.js'],['/v3.css','v3.css'],['/v3-operations.js','v3-operations.js'],['/v3-analysis.js','v3-analysis.js'],['/v3-settings.js','v3-settings.js'],['/v3-events.js','v3-events.js']])app.get(url,requireAuth,(req,res)=>{
   if(!/^passkey:[a-f0-9]{64}$/.test(session(req)?.actor??''))return res.redirect('/');
   if(url==='/v3')return res.type('html').send(fs.readFileSync(path.join(PRIVATE,file),'utf8').replace('<a class="btn" href="/">V2</a>','<a class="btn" href="#/dispositivi">Dispositivi</a><form method="post" action="/logout"><button type="submit" class="btn">Esci</button></form>'));
   res.sendFile(path.join(PRIVATE,file));
  });
 }
 app.use((req, res) => res.status(404).send('Non trovato'));
 if (DEV) {
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`\nMODALITÀ PROVA (solo da questo computer): apri http://localhost:${PORT}`);
    if (pk.count() === 0) console.log(`Codice per registrare il dispositivo: ${process.env.SETUP_CODE}`);
    console.log(`File Excel: ${process.env.ONEDRIVE_URL ? 'link OneDrive' : process.env.LOCAL_XLSX + (fs.existsSync(process.env.LOCAL_XLSX) ? '' : '  ⚠ NON TROVATO: copialo in questa cartella')}\n`);
  });
 } else app.listen(PORT, () => {console.log('Portafoglio in ascolto sulla porta ' + PORT);if(pilotMarket)pilotMarket.schedule(300000);});
}
finishStartup().catch(e=>{console.error(/^[A-Z_0-9]{3,100}$/.test(e?.message??'')?e.message:'STARTUP_FAILED');process.exitCode=1;});
