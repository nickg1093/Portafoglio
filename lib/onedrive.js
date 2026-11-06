// Download di un file da un link di condivisione OneDrive personale ("Chiunque abbia il collegamento").
// Microsoft dal 2024 ha cambiato formato dei link (1drv.ms/x/c/...) e chiude l'accesso anonimo alla vecchia API:
// si provano più metodi, dal più affidabile al più vecchio. Nei log finiscono solo esiti e codici, mai link o contenuti.
'use strict';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const BADGER_APP = '5cbed6ac-a083-4e14-b191-b4ba07653de2'; // app id pubblico usato dal visualizzatore web di OneDrive
const TIMEOUT = 20000;
const MAX = 40 * 1024 * 1024;

const b64share = (s) => 'u!' + Buffer.from(s).toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
const isOffice = (buf) => { const h = buf.slice(0, 4).toString('hex'); return h.startsWith('504b') || h === 'd0cf11e0'; }; // xlsx o xlsx cifrato

async function req(url, opts = {}) {
  return fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) }, signal: AbortSignal.timeout(TIMEOUT) });
}
async function codice(r) { // codice di errore dell'API, senza contenuti
  try { const j = await r.json(); return (j.error && (j.error.code || j.error.message)) || ''; } catch { return ''; }
}
async function scarica(url, headers = {}) {
  const r = await req(url, { redirect: 'follow', headers });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const len = Number(r.headers.get('content-length') || 0);
  if (len > MAX) throw new Error('file troppo grande');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX) throw new Error('file troppo grande');
  if (!isOffice(buf)) throw new Error(`risposta non Excel (${(r.headers.get('content-type') || '?').split(';')[0]})`);
  return buf;
}

// Segue i reindirizzamenti del link breve e raccoglie i parametri (cid, resid/id, authkey, redeem)
async function risolvi(link) {
  let url = link;
  const params = {};
  for (let i = 0; i < 8; i++) {
    const u = new URL(url);
    for (const [k, v] of u.searchParams) if (['cid', 'resid', 'id', 'authkey', 'redeem', 'e'].includes(k.toLowerCase())) params[k.toLowerCase()] = v;
    const r = await req(url, { redirect: 'manual' });
    const loc = r.headers.get('location');
    if (!(r.status >= 300 && r.status < 400 && loc)) break;
    url = new URL(loc, url).toString();
  }
  if (!params.cid && params.resid && params.resid.includes('!')) params.cid = params.resid.split('!')[0];
  return params;
}

let badger = { token: null, scade: 0 };
async function badgerToken() {
  if (badger.token && Date.now() < badger.scade) return badger.token;
  const r = await req('https://api-badgerp.svc.ms/v1.0/token', {
    method: 'POST', headers: { 'Content-Type': 'application/json', AppId: BADGER_APP }, body: JSON.stringify({ appId: BADGER_APP }),
  });
  if (!r.ok) throw new Error(`token HTTP ${r.status}`);
  const j = await r.json();
  if (!j.token) throw new Error('token assente');
  const exp = j.expiryTimeUtc ? Date.parse(j.expiryTimeUtc) : NaN;
  badger = { token: j.token, scade: (Number.isFinite(exp) ? exp : Date.now() + 24 * 3600e3) - 3600e3 };
  return badger.token;
}

async function viaDriveItem(url, headers) {
  const r = await req(url, { headers: { Accept: 'application/json', ...headers } });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${await codice(r)}`.trim());
  const j = await r.json();
  const dl = j['@content.downloadUrl'] || j['@microsoft.graph.downloadUrl'];
  if (!dl) throw new Error('downloadUrl assente');
  return scarica(dl);
}

function metodi(link) {
  const clean = link.trim();
  const list = [
    ['API condivisioni (token anonimo)', async () => {
      const t = await badgerToken();
      const h = { Authorization: `Badger ${t}`, Prefer: 'autoredeem' };
      try { return await viaDriveItem(`https://api.onedrive.com/v1.0/shares/${b64share(clean)}/driveItem`, h); } catch (e1) {
        const p = await risolvi(clean);
        if (!p.redeem) throw e1;
        return viaDriveItem(`https://api.onedrive.com/v1.0/shares/u!${p.redeem}/driveItem`, h);
      }
    }],
    ['API elementi con authkey', async () => {
      const p = await risolvi(clean);
      const id = p.resid || p.id;
      if (!(p.cid && id && p.authkey)) throw new Error('link senza cid/resid/authkey');
      return viaDriveItem(`https://api.onedrive.com/v1.0/drives/${encodeURIComponent(p.cid)}/items/${encodeURIComponent(id)}?authkey=${encodeURIComponent(p.authkey)}`, {});
    }],
    ['download diretto onedrive.live.com', async () => {
      const p = await risolvi(clean);
      const id = p.resid || p.id;
      if (!id) throw new Error('link senza resid');
      const q = new URLSearchParams({ resid: id });
      if (p.cid) q.set('cid', p.cid);
      if (p.authkey) q.set('authkey', p.authkey);
      return scarica(`https://onedrive.live.com/download?${q}`);
    }],
    ['API condivisioni senza token', () => scarica(`https://api.onedrive.com/v1.0/shares/${b64share(clean)}/root/content`)],
    ['link con download=1', () => scarica(clean + (clean.includes('?') ? '&' : '?') + 'download=1')],
  ];
  if (/\/embed\?/i.test(clean)) list.unshift(['link di incorporamento', () => scarica(clean.replace(/\/embed\?/i, '/download?'))]);
  return list;
}

/** Scarica il file; onLog riceve solo "metodo: esito". Restituisce { buf, metodo }. */
async function downloadOneDrive(link, onLog = () => {}) {
  let u;
  try { u = new URL(String(link || '').trim()); } catch { throw new Error('ONEDRIVE_URL non è un indirizzo valido'); }
  if (u.protocol !== 'https:' || !/(^|\.)(1drv\.ms|onedrive\.live\.com|onedrive\.com|sharepoint\.com)$/i.test(u.hostname)) {
    throw new Error('ONEDRIVE_URL deve essere un link di condivisione OneDrive (1drv.ms o onedrive.live.com)');
  }
  for (const [nome, fn] of metodi(u.toString())) {
    try {
      const buf = await fn();
      onLog(`${nome}: OK (${Math.round(buf.length / 1024)} KB)`);
      return { buf, metodo: nome };
    } catch (e) { onLog(`${nome}: ${e.message === 'fetch failed' && e.cause ? 'rete non raggiungibile (' + (e.cause.code || e.cause.message) + ')' : e.message}`); }
  }
  throw new Error('Impossibile scaricare il file da OneDrive (dettagli nei log del server).');
}

module.exports = { downloadOneDrive, isOffice };
