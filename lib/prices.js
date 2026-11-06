// Prezzi automatici per QUALSIASI strumento, con fonti in cascata:
//  1) Yahoo Finance (azioni, ETF, ETC, cambi)  — simbolo da "Codice borsa" o cercato per ISIN
//  2) Simple Tools for Investors, CSV di fine giornata (titoli di Stato e sovranazionali)
//  3) Borsa Italiana, scheda strumento ("Prezzo di riferimento" / "Prezzo ufficiale") — copre anche BTP e certificati
//  4) Prezzo salvato nell'Excel (ultima riserva)
'use strict';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const TTL = (Number(process.env.PRICE_TTL_MIN) || 5) * 60 * 1000;
const cache = new Map(); // key -> {t, v}

async function cached(key, fn, ttl = TTL) {
  const c = cache.get(key);
  if (c && Date.now() - c.t < ttl) return c.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

async function get(url, as = 'text') {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'it-IT,it;q=0.9' }, signal: ctl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return as === 'json' ? r.json() : r.text();
  } finally {
    clearTimeout(timer);
  }
}

const parseIt = (s) => {
  if (s == null) return null;
  const t = String(s).replace(/\s|€/g, '').replace(/\./g, '').replace(',', '.');
  const n = parseFloat(t);
  return isFinite(n) && n > 0 ? n : null;
};

// ---------- Yahoo
const MIC = { XMIL: '.MI', MTAA: '.MI', ETFP: '.MI', XETR: '.DE', XFRA: '.F', XPAR: '.PA', XAMS: '.AS', XBRU: '.BR', XLON: '.L',
  XSWX: '.SW', XMAD: '.MC', XNAS: '', XNYS: '', ARCX: '', BATS: '', XTSE: '.TO', XHKG: '.HK', XTKS: '.T', XWBO: '.VI', XLIS: '.LS' };

function yahooFromCode(code) {
  if (!code) return null;
  if (!code.includes(':')) return code; // già un simbolo Yahoo (es. SWDA.MI)
  const [mic, sym] = code.split(':');
  const suf = MIC[mic.toUpperCase()];
  return suf === undefined ? null : sym + suf;
}

async function yahooSearch(isin) {
  if (!isin) return null;
  return cached('ysearch:' + isin, async () => {
    const j = await get(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(isin)}&quotesCount=10&newsCount=0`, 'json');
    const q = (j.quotes || []).filter((x) => x.symbol);
    const pick = q.find((x) => x.exchange === 'MIL') || q.find((x) => /\.MI$/.test(x.symbol)) || q[0];
    return pick ? pick.symbol : null;
  }, 24 * 3600 * 1000);
}

async function yahooQuote(sym) {
  return cached('y:' + sym, async () => {
    const j = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`, 'json');
    const r = j.chart && j.chart.result && j.chart.result[0];
    const m = r && r.meta;
    if (!m || !(m.regularMarketPrice > 0)) throw new Error('nessun prezzo');
    // Chiusura precedente = ultima chiusura giornaliera PRIMA della seduta del prezzo attuale
    // (non chartPreviousClose, che con range=5d è la chiusura di 5 sedute fa)
    let prev = null;
    const ts = (r.timestamp || []), cl = (r.indicators && r.indicators.quote && r.indicators.quote[0].close) || [];
    const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
    const today = m.regularMarketTime ? day(m.regularMarketTime) : null;
    for (let i = ts.length - 1; i >= 0; i--) {
      if (cl[i] == null) continue;
      if (today && day(ts[i]) === today) continue;
      prev = cl[i]; break;
    }
    return { prezzo: m.regularMarketPrice, valuta: m.currency, ora: m.regularMarketTime ? new Date(m.regularMarketTime * 1000) : new Date(),
      chiusuraPrec: prev };
  });
}

async function fxEur(val) {
  if (!val || val === 'EUR') return 1;
  const q = await yahooQuote(`EUR${val}=X`);
  return q.prezzo; // unità di valuta per 1 €
}

// ---------- Simple Tools for Investors (CSV ;)
const STFI_URL = process.env.STFI_CSV || 'https://www.simpletoolsforinvestors.eu/data/export/DD7D5A502D2587B755E34522B2277F78.csv';
async function stfiTable() {
  return cached('stfi', async () => {
    const t = await get(STFI_URL);
    const lines = t.split(/\r?\n/).filter(Boolean);
    const h = lines[0].split(';').map((x) => x.trim().toLowerCase());
    const ix = (n) => h.indexOf(n);
    const map = new Map();
    for (const l of lines.slice(1)) {
      const f = l.split(';');
      const v = (n) => (ix(n) >= 0 ? (f[ix(n)] || '').trim() : '');
      const p = parseIt(v('price'));
      if (!v('isincode') || !p) continue;
      const dmy = v('redemptiondate').split('/');
      map.set(v('isincode'), {
        prezzo: p, data: v('referencedate'), descrizione: v('description'), emittente: v('issuerdescription'), codiceEmittente: v('issuercode'),
        valuta: v('currencycode') || 'EUR', scadenza: dmy.length === 3 ? new Date(Date.UTC(+dmy[2], +dmy[1] - 1, +dmy[0])) : null,
        cedola: num(v('currentcouponrate')), frequenza: num(v('couponperiodicity')), lotto: num(v('minimumlot')),
        ytmLordo: num(v('grossytm')), ytmNetto: num(v('netytm')), duration: num(v('grossduration')),
      });
    }
    return map;
  }, 60 * 60 * 1000);
}
function num(s) { if (s == null || s === '') return null; const n = parseFloat(String(s).replace(/\./g, '').replace(',', '.')); return isFinite(n) ? n : null; }
async function stfiInfo(isin) { try { return (await stfiTable()).get(isin) || null; } catch { return null; } }

// Dati di uno strumento qualsiasi a partire dall'ISIN (per simulare l'acquisto di un titolo che non hai ancora)
async function quoteIsin(isin) {
  const out = { isin };
  const st = await stfiInfo(isin);
  if (st) {
    Object.assign(out, { nome: st.descrizione, prezzo: st.prezzo, data: st.data, fonte: 'Simple Tools for Investors', quot: '% nominale',
      valuta: st.valuta, cedola: st.cedola != null ? st.cedola / 100 : null, frequenza: st.frequenza, scadenza: st.scadenza, lotto: st.lotto || 1000,
      ytmLordo: st.ytmLordo, ytmNetto: st.ytmNetto, duration: st.duration,
      tipo: /^GOV_|^EU|ESM|EFSF|EIB|BEI/i.test(st.codiceEmittente || '') ? 'Titolo di Stato' : 'Obbligazione', emittente: st.emittente });
    return out;
  }
  try {
    const sym = await yahooSearch(isin);
    if (sym) {
      const q = await yahooQuote(sym);
      const info = await cached('yinfo:' + isin, async () => {
        const j = await get(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(isin)}&quotesCount=10&newsCount=0`, 'json');
        return (j.quotes || []).find((x) => x.symbol === sym) || {};
      }, 24 * 3600 * 1000);
      const qt = (info.quoteType || '').toUpperCase();
      Object.assign(out, { nome: info.longname || info.shortname || sym, prezzo: q.prezzo, data: q.ora, fonte: `Yahoo (${sym})`, quot: 'Unità',
        valuta: q.valuta === 'GBp' || q.valuta === 'GBX' ? 'GBP' : q.valuta, pence: q.valuta === 'GBp' || q.valuta === 'GBX', simbolo: sym,
        tipo: qt === 'ETF' ? 'ETF' : qt === 'MUTUALFUND' ? 'Fondo' : qt === 'CRYPTOCURRENCY' ? 'Cripto' : 'Azione', borsa: info.exchDisp || info.exchange });
      if (out.pence) out.prezzo = out.prezzo / 100;
      return out;
    }
  } catch (e) { out.errore = e.message; }
  return out;
}
// ---------- Borsa Italiana
function biTokens(html) {
  const TAGS = new Set(['td', 'tr', 'th', 'span', 'strong', 'div', 'p', 'b', 'br', 'li', 'ul', 'table', 'tbody', 'thead', 'em', 'i',
    'label', 'dt', 'dd', 'sup', 'small', 'a', 'h1', 'h2', 'h3', 'section']);
  return html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/&nbsp;|&#160;/g, ' ').split(/[<>]/).map((s) => s.trim())
    .filter((s) => s && !s.includes('=') && !s.startsWith('/') && !TAGS.has(s.toLowerCase()));
}

// Solo pagine di borsaitaliana.it: l'URL viene dall'Excel e il server non deve poter essere usato per altre richieste
function urlBorsaItaliana(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('URL Borsa Italiana non valido'); }
  if (u.protocol !== 'https:' || !/(^|\.)borsaitaliana\.it$/i.test(u.hostname)) throw new Error('URL non di borsaitaliana.it');
  return u.toString();
}
async function biPage(url) {
  const safe = urlBorsaItaliana(url);
  return cached('bitok:' + safe, async () => biTokens(await get(safe)));
}
function biValue(tok, label) {
  const i = tok.findIndex((s) => s.toLowerCase().startsWith(label));
  return i >= 0 && tok[i + 1] ? parseIt(tok[i + 1].split(' - ')[0]) : null;
}
async function borsaItaliana(url) {
  const tok = await biPage(url);
  for (const label of ['prezzo di riferimento', 'prezzo ufficiale', 'prezzo di chiusura']) {
    const p = biValue(tok, label);
    if (p) return { prezzo: p, etichetta: label };
  }
  throw new Error('prezzo non trovato nella pagina');
}
// Rendimenti pubblicati da Borsa Italiana (scheda obbligazioni), per confronto
async function biYields(url) {
  try {
    const tok = await biPage(url);
    const lordo = biValue(tok, 'rendimento effettivo a scadenza lordo'), netto = biValue(tok, 'rendimento effettivo a scadenza netto');
    const neg = (lab) => { const i = tok.findIndex((s) => s.toLowerCase().startsWith(lab)); return i >= 0 && /^-/.test(tok[i + 1] || ''); };
    return lordo == null && netto == null ? null : {
      lordo: lordo == null ? null : (neg('rendimento effettivo a scadenza lordo') ? -lordo : lordo),
      netto: netto == null ? null : (neg('rendimento effettivo a scadenza netto') ? -netto : netto) };
  } catch { return null; }
}

// ---------- Cascata per uno strumento
async function priceFor(ins) {
  const tries = [];
  const unit = ins.quot !== '% nominale';
  if (unit) {
    // Yahoo: prima dal codice borsa, poi ricerca per ISIN
    try {
      const sym = yahooFromCode(ins.code) || (await yahooSearch(ins.isinq));
      if (sym) {
        const q = await yahooQuote(sym);
        return { prezzo: q.prezzo, fonte: `Yahoo (${sym})`, ora: q.ora, chiusuraPrec: q.chiusuraPrec, valuta: q.valuta };
      }
    } catch (e) { tries.push('Yahoo: ' + e.message); }
  } else {
    try {
      const m = await stfiTable();
      const r = m.get(ins.isinq) || m.get(ins.isin);
      if (r) return { prezzo: r.prezzo, fonte: 'Simple Tools for Investors', ora: r.data };
    } catch (e) { tries.push('STFI: ' + e.message); }
  }
  if (ins.url) {
    try {
      const b = await borsaItaliana(ins.url);
      return { prezzo: b.prezzo, fonte: 'Borsa Italiana', ora: new Date() };
    } catch (e) { tries.push('Borsa Italiana: ' + e.message); }
  }
  if (ins.prezzoExcel) return { prezzo: ins.prezzoExcel, fonte: 'Excel (ultimo salvataggio)', ora: ins.dman, errori: tries };
  return { prezzo: null, fonte: 'non disponibile', errori: tries };
}

// Storico prezzi (1 anno, giornaliero) per il grafico della scheda strumento — solo strumenti coperti da Yahoo
async function history(ins) {
  if (ins.quot === '% nominale') return null;
  return cached('h:' + ins.tk, async () => {
    const sym = yahooFromCode(ins.code) || (await yahooSearch(ins.isinq));
    if (!sym) return null;
    const j = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1y&interval=1d`, 'json');
    const r = j.chart && j.chart.result && j.chart.result[0];
    if (!r || !r.timestamp) return null;
    const close = r.indicators.quote[0].close;
    const pence = r.meta.currency === 'GBp' || r.meta.currency === 'GBX' ? 0.01 : 1;
    const pts = r.timestamp.map((t, i) => [t * 1000, close[i] != null ? close[i] * pence : null]).filter((x) => x[1] != null);
    return { simbolo: sym, valuta: pence === 1 ? r.meta.currency : 'GBP', punti: pts };
  }, 60 * 60 * 1000);
}

module.exports = { priceFor, fxEur, history, quoteIsin, stfiInfo, biYields, _test: { biTokens, parseIt, yahooFromCode } };
