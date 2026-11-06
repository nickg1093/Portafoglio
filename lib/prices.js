// Dati di mercato per QUALSIASI strumento, da fonti pubbliche in cascata:
//  1) Borsa Italiana, scheda dello strumento: prezzo (ultimo contratto, di riferimento o ufficiale), variazione,
//     anagrafica (denominazione, emittente, tipologia, struttura, godimento, scadenza, periodicità, cedola,
//     base di calcolo, lotto), rendimenti effettivi, rateo, commissioni totali annue degli ETF.
//     Se l'URL non è in Anagrafica, la scheda si trova dall'ISIN provando i segmenti di mercato.
//  2) Simple Tools for Investors: tabella rendimenti completa (oltre 1.300 titoli: BTP, BTP Italia, BTP Valore/Più,
//     esteri, sovranazionali, corporate) + CSV di fine giornata (cedola in corso, cedole/anno, emittente).
//  3) Yahoo Finance: solo riserva per azioni/ETF fuori da Borsa Italiana, cambi e grafico storico.
//  4) Prezzo salvato nell'Excel (ultima riserva).
'use strict';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const TTL = (Number(process.env.PRICE_TTL_MIN) || 5) * 60 * 1000;
const cache = new Map(); // key -> {t, v}
const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

async function cached(key, fn, ttl = TTL) {
  const c = cache.get(key);
  if (c && Date.now() - c.t < ttl) return c.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return v;
}

async function get(url, as = 'text') {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'it-IT,it;q=0.9' }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (as === 'json') return r.json();
  const t = await r.text();
  if (t.length > 8e6) throw new Error('pagina troppo grande');
  return as === 'resp' ? { text: t, url: r.url } : t;
}

// Numeri all'italiana: "1.013,01" → 1013.01 ; "-1,20%" → -1.2
const parseNum = (s) => {
  if (s == null) return null;
  const t = String(s).replace(/\s|€|%/g, '').replace(/\./g, '').replace(',', '.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(t)) return null;
  const n = parseFloat(t);
  return isFinite(n) ? n : null;
};
const parseIt = (s) => { const n = parseNum(s); return n != null && n > 0 ? n : null; };
// "14/05/30" o "14/05/2030" o "2030-05-14" → Date UTC
function parseData(s) {
  if (!s) return null;
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(String(s).trim());
  if (m) { let y = +m[3]; if (y < 100) y += 2000; return new Date(Date.UTC(y, +m[2] - 1, +m[1])); }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s).trim());
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
}
const decode = (s) => s.replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&agrave;/g, 'à')
  .replace(/&egrave;/g, 'è').replace(/&eacute;/g, 'é').replace(/&igrave;/g, 'ì').replace(/&ograve;/g, 'ò').replace(/&ugrave;/g, 'ù').replace(/&euro;/g, '€');

// ======================================================================== Borsa Italiana
const BI = 'https://www.borsaitaliana.it/borsa/';
// Segmenti in cui cercare la scheda dall'ISIN, nell'ordine più probabile per prefisso
function biCandidati(isin) {
  const s = (p) => `${BI}${p}/scheda/${isin}.html?lang=it`;
  const gov = ['obbligazioni/mot/btp', 'obbligazioni/mot/bot', 'obbligazioni/mot/cct', 'obbligazioni/mot/ctz'];
  const bond = ['obbligazioni/mot/euro-obbligazioni', 'obbligazioni/mot/obbligazioni-in-euro', 'obbligazioni/eurotlx', 'obbligazioni/mot/obbligazioni-in-valuta'];
  const fondi = ['etf', 'etc-etn', 'fondi'];
  const az = ['azioni'];
  const cert = ['cw-e-certificates/eurotlx', 'cw-e-certificates'];
  let ordine;
  // gli ISIN IT0005… sono sia titoli di Stato sia certificati e obbligazioni bancarie: i certificati vanno provati prima delle
  // obbligazioni, altrimenti la scheda "obbligazioni" di EuroTLX li mostra senza sottostante e tipologia
  if (isin.startsWith('IT0005') || isin.startsWith('IT0004') || isin.startsWith('IT0001')) ordine = [...gov, ...cert, ...bond, ...az];
  else if (isin.startsWith('IT')) ordine = [...az, ...cert, ...bond, ...gov];
  else if (/^(IE|LU|JE|GB|DE|FR|NL)/.test(isin)) ordine = [...fondi, ...az, ...bond, ...cert];
  else ordine = [...bond, ...fondi, ...az, ...cert];
  return ordine.map((p) => (p === 'cw-e-certificates/eurotlx' ? `${BI}${p}/scheda/${isin}-ETLX.html?lang=it` : s(p)));
}

function biTokens(html) {
  const TAGS = new Set(['td', 'tr', 'th', 'span', 'strong', 'div', 'p', 'b', 'br', 'li', 'ul', 'table', 'tbody', 'thead', 'em', 'i',
    'label', 'dt', 'dd', 'sup', 'small', 'a', 'h1', 'h2', 'h3', 'h4', 'section', 'article', 'header']);
  return decode(html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, ''))
    .split(/[<>]/).map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s && !s.includes('=') && !s.startsWith('/') && !TAGS.has(s.toLowerCase()));
}

const NUMTOK = /^[+-]?\d{1,3}(\.\d{3})*(,\d+)?$|^[+-]?\d+(,\d+)?$/;
const PCTTOK = /^[+-]\d+(,\d+)?\s?%$/;

/** Analizza la scheda: etichetta → valore (il token che segue l'etichetta), più prezzo e variazione in testata */
// Etichette note delle schede: se il token dopo un'etichetta è un'altra etichetta, il valore è vuoto
const LABELS = new Set(['prezzo', 'variazione', 'fase', 'ultimo contratto', 'venue', 'prezzo ufficiale', 'data pr ufficiale', 'indicizzazione', 'apertura',
  'volume ultimo', 'volume totale', 'numero contratti', 'min oggi', 'max oggi', 'min anno', 'max anno', 'rendimento effettivo a scadenza lordo',
  'rendimento effettivo a scadenza netto', 'rateo lordo', 'rateo netto', 'duration modificata', 'prezzo di riferimento', 'data di riferimento',
  'quantità totale', 'codice isin', 'emittente', 'garante', 'subordinazione', 'tipologia', 'struttura bond', 'ammontare emesso', 'lotto minimo',
  'valuta di negoziazione/ liquidazione', 'valuta di negoziazione/liquidazione', 'mercato', 'clearing/settlement', 'data inizio negoziazione',
  'denominazione', 'codice strumento', 'data godimento', 'data stacco prima cedola', 'scadenza', 'periodicità cedola', 'modalità di negoziazione',
  'base di calcolo', 'tasso cedola periodale', 'tasso cedola su base annua', 'descrizione payout', 'tipo di certificazione', 'rilasciata da',
  'standard & principi', 'tipo strumento', 'classe', 'codice alfanumerico', 'mic', 'commissioni totali annue', 'valuta di denominazione',
  'segmento', 'benchmark', 'stile benchmark', 'area benchmark', 'dividendi', 'sfdr', 'prezzo di chiusura', 'controvalore', 'performance 1 mese',
  'performance 6 mesi', 'performance da inizio anno', 'performance 1 anno', 'mercato/segmento', 'super sector', 'indice', 'studi societari',
  'assemblee', 'internal dealing', 'prezzo ultimo contratto', 'quantità ultimo contratto', 'var %', 'data e ora', 'volume giornaliero',
  'controvalore giornaliero', "massimo dell'anno", "minimo dell'anno", 'descrizione', 'tipologia strumento', 'tipologia acepi', 'direzionalità',
  'target market', 'sottostante', 'strike', 'data di scadenza', 'valuta di negoziazione', 'fase di mercato', 'sospeso', 'liquidity provider']);

function biParse(tok, url, html = '') {
  const low = tok.map((s) => s.toLowerCase().replace(/:$/, '').trim());
  const val = (...labels) => {
    for (const l of labels) {
      const i = low.indexOf(l);
      if (i >= 0 && i + 1 < tok.length) return LABELS.has(low[i + 1]) ? null : tok[i + 1];
    }
    return null;
  };
  const n = (...l) => parseNum((val(...l) || '').split(' - ')[0]);
  // Testata: subito prima di "Fase"/"Ultimo Contratto" c'è il prezzo seguito dalla variazione (es. "25,05" "-1,20%")
  let prezzo = null, varPct = null;
  const anc = [low.indexOf('fase'), low.indexOf('ultimo contratto')].filter((i) => i >= 0);
  if (anc.length) {
    const a = Math.min(...anc);
    // solo nei pochi token subito prima: un testo lungo (es. il nome del titolo) interrompe la ricerca
    for (let i = a - 1; i >= Math.max(1, a - 5); i--) {
      if (PCTTOK.test(tok[i]) && NUMTOK.test(tok[i - 1])) { prezzo = parseIt(tok[i - 1]); varPct = parseNum(tok[i]); break; }
      if (/[A-Za-zÀ-ú]{5,}/.test(tok[i])) break;
    }
  }
  const per = (val('periodicità cedola', 'periodicita cedola') || '').toLowerCase();
  const freq = { annuale: 1, semestrale: 2, trimestrale: 4, mensile: 12, quadrimestrale: 3, bimestrale: 6 }[per] || null;
  const seg = (/\/borsa\/([^?#]+)\/scheda\//.exec(url || '') || [])[1] || '';
  const h1 = (/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html) || [])[1];
  const tt = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1];
  const pulito = (x) => (x ? decode(x.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : null);
  const titolo = val('denominazione') || val('descrizione') || pulito(h1) || (pulito(tt) || '').split('|')[0].replace(/^(Scheda|Quotazione)\s+/i, '').trim() || null;
  const out = {
    url, segmento: seg, nome: titolo,
    isin: (val('codice isin') || '').toUpperCase() || null,
    prezzoUltimo: prezzo, variazionePct: varPct,
    ultimoContratto: val('ultimo contratto', 'data e ora'),
    prezzoUltimoContratto: n('prezzo ultimo contratto'),
    prezzoRiferimento: n('prezzo di riferimento'), prezzoUfficiale: n('prezzo ufficiale'), prezzoChiusura: n('prezzo di chiusura'),
    dataRiferimento: parseData(val('data di riferimento') || (val('prezzo di riferimento') || '').split(' - ')[1]),
    rendLordo: n('rendimento effettivo a scadenza lordo'), rendNetto: n('rendimento effettivo a scadenza netto'),
    rateoLordo: n('rateo lordo'), duration: n('duration modificata'),
    emittente: val('emittente'), tipologia: val('tipologia', 'tipologia strumento', 'tipo strumento'), struttura: val('struttura bond'),
    // valuta in cui è espresso il PREZZO: quella di negoziazione (la "valuta di denominazione" degli ETF è quella del fondo, non del prezzo)
    lotto: n('lotto minimo'), valuta: (val('valuta di negoziazione/ liquidazione', 'valuta di negoziazione/liquidazione', 'valuta di negoziazione') || '').split('/')[0].trim() || 'EUR',
    valutaDenominazione: val('valuta di denominazione'),
    godimento: parseData(val('data godimento')), scadenza: parseData(val('scadenza', 'data di scadenza')),
    frequenza: freq, base: val('base di calcolo'), cedolaAnnua: n('tasso cedola su base annua'), cedolaPeriodale: n('tasso cedola periodale'),
    ter: n('commissioni totali annue'), codice: val('codice alfanumerico'), dividendi: val('dividendi'), sottostante: val('sottostante'),
    classe: val('classe'), payout: val('descrizione payout'), ammontare: n('ammontare emesso'), acepi: val('tipologia acepi'), strike: n('strike'),
  };
  // Prezzo da usare: ultimo contratto in testata; se assente, di riferimento / ufficiale / chiusura
  out.prezzo = out.prezzoUltimo || out.prezzoUltimoContratto || out.prezzoRiferimento || out.prezzoUfficiale || out.prezzoChiusura || null;
  out.etichettaPrezzo = out.prezzoUltimo ? 'ultimo contratto' : out.prezzoUltimoContratto ? 'ultimo contratto' : out.prezzoRiferimento ? 'prezzo di riferimento' : out.prezzoUfficiale ? 'prezzo ufficiale' : out.prezzoChiusura ? 'prezzo di chiusura' : null;
  if (out.prezzoUltimo && varPct != null) out.chiusuraPrec = out.prezzoUltimo / (1 + varPct / 100);
  if (out.cedolaAnnua == null && out.cedolaPeriodale != null && freq) out.cedolaAnnua = out.cedolaPeriodale * freq;
  return out;
}

// Solo pagine di borsaitaliana.it: l'URL viene dall'Excel e il server non deve poter essere usato per altre richieste
function urlBorsaItaliana(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('URL Borsa Italiana non valido'); }
  if (u.protocol !== 'https:' || !/(^|\.)borsaitaliana\.it$/i.test(u.hostname)) throw new Error('URL non di borsaitaliana.it');
  return u.toString();
}

async function biDaUrl(url) {
  const safe = urlBorsaItaliana(url);
  return cached('bi:' + safe, async () => {
    const r = await get(safe, 'resp');
    const d = biParse(biTokens(r.text), r.url, r.text);
    if (!d.isin && !d.prezzo) throw new Error('scheda senza dati');
    return d;
  });
}

/** Scheda Borsa Italiana per ISIN (usa l'URL se noto, altrimenti la cerca nei segmenti) */
async function biScheda(isin, url) {
  if (url) { try { return await biDaUrl(url); } catch (e) { if (!isin) throw e; } }
  if (!isin || !ISIN_RE.test(isin)) throw new Error('ISIN mancante');
  const trovato = await cached('biurl:' + isin, async () => {
    for (const u of biCandidati(isin)) {
      try {
        const d = await biDaUrl(u);
        if (d.isin === isin || (!d.isin && d.prezzo)) return u;
      } catch { /* segmento successivo */ }
    }
    return null;
  }, 7 * 24 * 3600e3);
  if (!trovato) throw new Error('non quotato su Borsa Italiana');
  return biDaUrl(trovato);
}

// ======================================================================== Simple Tools for Investors
const STFI_CSV = process.env.STFI_CSV || 'https://www.simpletoolsforinvestors.eu/data/export/DD7D5A502D2587B755E34522B2277F78.csv';
const STFI_TAB = 'https://www.simpletoolsforinvestors.eu/yieldtable.php?datatype=EOD&volumeRating=0';

async function stfiCsv() {
  return cached('stficsv', async () => {
    const t = await get(STFI_CSV);
    const lines = t.split(/\r?\n/).filter(Boolean);
    const h = lines[0].split(';').map((x) => x.trim().toLowerCase());
    const ix = (n) => h.indexOf(n);
    const map = new Map();
    for (const l of lines.slice(1)) {
      const f = l.split(';');
      const v = (k) => (ix(k) >= 0 ? (f[ix(k)] || '').trim() : '');
      if (!v('isincode')) continue;
      map.set(v('isincode'), {
        prezzo: parseIt(v('price')), data: parseData(v('referencedate')), descrizione: v('description'), emittente: v('issuerdescription'), codiceEmittente: v('issuercode'),
        valuta: v('currencycode') || 'EUR', scadenza: parseData(v('redemptiondate')), cedola: parseNum(v('currentcouponrate')),
        frequenza: parseNum(v('couponperiodicity')), lotto: parseNum(v('minimumlot')), ytmLordo: parseNum(v('grossytm')), ytmNetto: parseNum(v('netytm')),
        duration: parseNum(v('grossduration')), prezzoEmissione: parseNum(v('issueprice')),
      });
    }
    return map;
  }, 3 * 3600e3);
}

// Tabella rendimenti HTML: intestazioni lette dalla pagina, righe <tr> con celle <td>
function parseStfiTabella(html) {
  const pulisci = (s) => decode(s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const righe = html.split(/<tr[\s>]/i).slice(1);
  let idx = null;
  const map = new Map();
  for (const r of righe) {
    const corpo = r.split(/<\/tr>/i)[0];
    if (!idx && /<th/i.test(corpo)) {
      const th = corpo.split(/<th\b/i).slice(1).map((c) => pulisci(c.slice(c.indexOf('>') + 1)).toLowerCase());
      if (th.some((x) => x.includes('isin'))) {
        const f = (...k) => th.findIndex((x) => k.some((kk) => x.includes(kk)));
        idx = { isin: f('isin'), descr: f('descrizione'), divisa: f('divisa'), scad: f('scadenza'), cedola: f('cedola'), lotto: f('lotto'), mercato: f('mercato'),
          prezzo: f('prezzo'), lordo: f('yield (lordo)', 'lordo'), netto: f('yield (netto)', 'netto'), dur: f('duration'), data: f('aggiornamento') };
      }
      continue;
    }
    if (!idx) continue;
    const td = corpo.split(/<td\b/i).slice(1).map((c) => pulisci(c.slice(c.indexOf('>') + 1)));
    const isin = (td[idx.isin] || '').split(' ')[0];
    if (!ISIN_RE.test(isin)) continue;
    const g = (k) => (idx[k] >= 0 ? td[idx[k]] : null);
    map.set(isin, { descrizione: g('descr'), valuta: g('divisa') || 'EUR', scadenza: parseData(g('scad')), cedola: parseNum(g('cedola')), lotto: parseNum(g('lotto')),
      mercato: g('mercato'), prezzo: parseIt(g('prezzo')), ytmLordo: parseNum(g('lordo')), ytmNetto: parseNum(g('netto')), duration: parseNum(g('dur')), data: parseData(g('data')) });
  }
  return map;
}
async function stfiTabella() { return cached('stfitab', async () => parseStfiTabella(await get(STFI_TAB)), 3 * 3600e3); }

/** Dati STFI di un ISIN, unendo tabella rendimenti (copertura completa) e CSV (campi in più) */
async function stfiInfo(isin) {
  if (!isin) return null;
  const [tab, csv] = await Promise.all([stfiTabella().catch(() => new Map()), stfiCsv().catch(() => new Map())]);
  const a = tab.get(isin), b = csv.get(isin);
  if (!a && !b) return null;
  return { ...(b || {}), ...Object.fromEntries(Object.entries(a || {}).filter(([, v]) => v != null && v !== '')), fonte: 'Simple Tools for Investors' };
}

// ======================================================================== Yahoo (riserva)
const MIC = { XMIL: '.MI', MTAA: '.MI', ETFP: '.MI', XETR: '.DE', XFRA: '.F', XPAR: '.PA', XAMS: '.AS', XBRU: '.BR', XLON: '.L',
  XSWX: '.SW', XMAD: '.MC', XNAS: '', XNYS: '', ARCX: '', BATS: '', XTSE: '.TO', XHKG: '.HK', XTKS: '.T', XWBO: '.VI', XLIS: '.LS' };
function yahooFromCode(code) {
  if (!code) return null;
  if (!code.includes(':')) return code;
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
    return pick ? { simbolo: pick.symbol, nome: pick.longname || pick.shortname, tipo: (pick.quoteType || '').toUpperCase(), borsa: pick.exchDisp || pick.exchange } : null;
  }, 24 * 3600e3);
}
async function yahooQuote(sym) {
  return cached('y:' + sym, async () => {
    const j = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5d&interval=1d`, 'json');
    const r = j.chart && j.chart.result && j.chart.result[0];
    const m = r && r.meta;
    if (!m || !(m.regularMarketPrice > 0)) throw new Error('nessun prezzo');
    let prev = null;
    const ts = r.timestamp || [], cl = (r.indicators && r.indicators.quote && r.indicators.quote[0].close) || [];
    const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
    const today = m.regularMarketTime ? day(m.regularMarketTime) : null;
    for (let i = ts.length - 1; i >= 0; i--) { if (cl[i] == null || (today && day(ts[i]) === today)) continue; prev = cl[i]; break; }
    return { prezzo: m.regularMarketPrice, valuta: m.currency, ora: m.regularMarketTime ? new Date(m.regularMarketTime * 1000) : new Date(), chiusuraPrec: prev };
  });
}
async function fxEur(val) {
  if (!val || val === 'EUR') return 1;
  return (await yahooQuote(`EUR${val}=X`)).prezzo; // unità di valuta per 1 €
}

// ======================================================================== Sintesi per ISIN (strumenti nuovi, Excel)
// Emittenti statali o sovranazionali (tassazione 12,5% se white list): riconosciuti dal nome dell'emittente
const STATO_RE = /REPUBLIC|REPUBBLICA|KINGDOM|REGNO|BUNDESREPUBLIK|FEDERAL REPUBLIC|GOVERNMENT|TREASURY|STATE OF|ETAT|ESTADO|EUROPEAN UNION|EUROPEAN INVESTMENT|EUROPEAN STABILITY|EFSF|WORLD BANK|INTERNATIONAL BANK FOR RECONSTRUCTION|COUNCIL OF EUROPE|ASIAN DEVELOPMENT|INTER-AMERICAN|KFW/i;
const TIPO_DA_SEGMENTO = (seg, tipologia) => {
  if (/^azioni/.test(seg)) return 'Azione';
  if (/^etf/.test(seg)) return 'ETF';
  if (/^etc-etn/.test(seg)) return 'ETC';
  if (/^fondi/.test(seg)) return 'Fondo';
  if (/^cw-e-certificates/.test(seg)) return 'Certificato';
  if (/obbligazioni\/mot\/(btp|bot|cct|ctz)/.test(seg) || /titoli di stato/i.test(tipologia || '')) return 'Titolo di Stato';
  if (/^obbligazioni/.test(seg)) return 'Obbligazione';
  return null;
};
function strutturaDa(nome, struttura, cedola) {
  const n = `${nome || ''}`, s = `${struttura || ''}`.toLowerCase();
  if (/btp\s*italia/i.test(n)) return 'BTP Italia';
  if (/indicizzat/.test(s) || /btp\s*€\s*i|btpei/i.test(n)) return /^btp/i.test(n) ? 'BTP€i' : 'BTP€i';
  if (/\bbot\b/i.test(n)) return 'BOT';
  if (/\bcct/i.test(n)) return 'CCTeu';
  if (/step|structured interest|stuctured interest/i.test(s) || /btp\s*(valore|più|piu|futura)/i.test(n)) return 'Step-up';
  if (/variabil|floating/i.test(s)) return 'Variabile';
  if (cedola === 0) return 'Zero coupon';
  return 'Fisso';
}

/** Tutto quello che si trova su un ISIN: Borsa Italiana + STFI (+ Yahoo se non quotato a Milano) */
async function infoIsin(isin, url) {
  const out = { isin, fonti: [] };
  const [bi, st] = await Promise.all([biScheda(isin, url).catch((e) => ({ errore: e.message })), stfiInfo(isin).catch(() => null)]);
  if (bi && !bi.errore) {
    out.fonti.push('Borsa Italiana');
    let tipo = TIPO_DA_SEGMENTO(bi.segmento, bi.tipologia);
    // certificato riconosciuto dal contenuto della scheda (tipologia ACEPI, sottostante, strike, capitale protetto)
    if (bi.acepi || bi.strike != null || /capitale protetto|certificat|investment|leva/i.test(bi.tipologia || '')) tipo = 'Certificato';
    if (tipo === 'Obbligazione' && STATO_RE.test(bi.emittente || '')) tipo = 'Titolo di Stato';
    const bond = tipo === 'Titolo di Stato' || tipo === 'Obbligazione';
    Object.assign(out, {
      nome: bi.nome, prezzo: bi.prezzo, etichettaPrezzo: bi.etichettaPrezzo, chiusuraPrec: bi.chiusuraPrec, variazionePct: bi.variazionePct, ultimoContratto: bi.ultimoContratto,
      fonte: 'Borsa Italiana', url: bi.url, tipo, quot: bond ? '% nominale' : 'Unità', valuta: bi.valuta || 'EUR', emittente: bi.emittente, lotto: bi.lotto,
      scadenza: bi.scadenza, godimento: bi.godimento, frequenza: bi.frequenza, cedola: bi.cedolaAnnua != null ? bi.cedolaAnnua / 100 : null, base: bi.base,
      strutturaBI: bi.struttura, ter: bi.ter != null ? bi.ter / 100 : null, codice: bi.codice, dividendi: bi.dividendi, sottostante: bi.sottostante,
      // Borsa Italiana per i titoli esteri pubblica il netto uguale al lordo (non applica la ritenuta): in quel caso il netto non è usabile
      rendLordoBI: bi.rendLordo, rendNettoBI: bi.rendNetto != null && bi.rendNetto === bi.rendLordo && bi.rendLordo > 0 ? null : bi.rendNetto,
      rateoBI: bi.rateoLordo, duration: bi.duration, payout: bi.payout, segmento: bi.segmento, acepi: bi.acepi, strike: bi.strike,
    });
  } else out.erroreBI = bi && bi.errore;
  if (st) {
    out.fonti.push('Simple Tools for Investors');
    out.stfi = { prezzo: st.prezzo, data: st.data, ytmLordo: st.ytmLordo, ytmNetto: st.ytmNetto, cedola: st.cedola, frequenza: st.frequenza, scadenza: st.scadenza, descrizione: st.descrizione };
    if (!out.prezzo) Object.assign(out, { prezzo: st.prezzo, fonte: 'Simple Tools for Investors', quot: '% nominale' });
    if (!out.nome) out.nome = st.descrizione;
    if (out.cedola == null && st.cedola != null) out.cedola = st.cedola / 100;
    if (!out.frequenza && st.frequenza) out.frequenza = st.frequenza;
    if (!out.scadenza && st.scadenza) out.scadenza = st.scadenza;
    if (!out.lotto && st.lotto) out.lotto = st.lotto;
    if (!out.emittente && st.emittente) out.emittente = st.emittente;
    const statoStfi = /^GOV_|^EU|ESM|EFSF|EIB|BEI/i.test(st.codiceEmittente || '') || /^IT000(1|4|5)/.test(isin);
    if (!out.tipo || (out.tipo === 'Obbligazione' && statoStfi)) out.tipo = statoStfi ? 'Titolo di Stato' : 'Obbligazione';
    if (!out.valuta) out.valuta = st.valuta;
    if (st.prezzoEmissione) out.prezzoEmissione = st.prezzoEmissione;
  }
  if (!out.prezzo) {
    try {
      const y = await yahooSearch(isin);
      if (y) {
        const q = await yahooQuote(y.simbolo);
        const pence = q.valuta === 'GBp' || q.valuta === 'GBX';
        Object.assign(out, { prezzo: pence ? q.prezzo / 100 : q.prezzo, chiusuraPrec: q.chiusuraPrec ? (pence ? q.chiusuraPrec / 100 : q.chiusuraPrec) : null,
          fonte: `Yahoo (${y.simbolo})`, simbolo: y.simbolo, nome: out.nome || y.nome, valuta: pence ? 'GBP' : q.valuta, quot: out.quot || 'Unità',
          tipo: out.tipo || (y.tipo === 'ETF' ? 'ETF' : y.tipo === 'MUTUALFUND' ? 'Fondo' : y.tipo === 'CRYPTOCURRENCY' ? 'Cripto' : 'Azione'), borsa: y.borsa });
        out.fonti.push('Yahoo Finance');
      }
    } catch { /* nessuna */ }
  }
  if (out.quot === '% nominale') out.struttura = strutturaDa(out.nome, out.strutturaBI, out.cedola);
  // Simple Tools for Investors pubblica per BTP Italia / BTP€i rendimenti REALI (senza inflazione)
  if (out.stfi) out.stfi.reale = out.struttura === 'BTP Italia' || out.struttura === 'BTP€i';
  if (!out.prezzo) out.errore = 'Nessun prezzo trovato su Borsa Italiana, Simple Tools for Investors o Yahoo Finance.';
  return out;
}
// Compatibilità: usata dalla simulazione di acquisto
async function quoteIsin(isin) {
  const q = await infoIsin(isin);
  return { ...q, data: q.ultimoContratto || null, ytmLordo: q.rendLordoBI ?? (q.stfi && q.stfi.ytmLordo), ytmNetto: q.rendNettoBI ?? (q.stfi && q.stfi.ytmNetto) };
}

// ======================================================================== Prezzo di uno strumento in Anagrafica
async function priceFor(ins) {
  const tries = [];
  const isin = ins.isinq || ins.isin;
  const unit = ins.quot !== '% nominale';
  // 1) Borsa Italiana (URL di Anagrafica o ricerca per ISIN)
  if (ins.url || (isin && ISIN_RE.test(isin))) {
    try {
      const b = await biScheda(isin, ins.url);
      if (b.prezzo) return { prezzo: b.prezzo, fonte: `Borsa Italiana (${b.etichettaPrezzo})`, ora: b.ultimoContratto || new Date(), chiusuraPrec: b.chiusuraPrec, valuta: unit ? b.valuta : undefined };
      tries.push('Borsa Italiana: prezzo assente');
    } catch (e) { tries.push('Borsa Italiana: ' + e.message); }
  }
  // 2) obbligazioni: Simple Tools for Investors
  if (!unit) {
    try {
      const st = (await stfiInfo(ins.isinq)) || (await stfiInfo(ins.isin));
      if (st && st.prezzo) return { prezzo: st.prezzo, fonte: 'Simple Tools for Investors', ora: st.data };
    } catch (e) { tries.push('STFI: ' + e.message); }
  }
  // 3) azioni/ETF fuori da Borsa Italiana: Yahoo
  if (unit) {
    try {
      const sym = yahooFromCode(ins.code) || ((await yahooSearch(isin)) || {}).simbolo;
      if (sym) {
        const q = await yahooQuote(sym);
        return { prezzo: q.prezzo, fonte: `Yahoo (${sym})`, ora: q.ora, chiusuraPrec: q.chiusuraPrec, valuta: q.valuta };
      }
    } catch (e) { tries.push('Yahoo: ' + e.message); }
  }
  if (ins.prezzoExcel) return { prezzo: ins.prezzoExcel, fonte: 'Excel (ultimo salvataggio)', ora: ins.dman, errori: tries };
  return { prezzo: null, fonte: 'non disponibile', errori: tries };
}

// Rendimenti pubblicati da Borsa Italiana (per confronto con il calcolo interno)
async function biYields(url, isin) {
  try {
    const b = await biScheda(isin, url);
    const netto = b.rendNetto != null && b.rendNetto === b.rendLordo && b.rendLordo > 0 ? null : b.rendNetto; // estero: BI non calcola il netto
    return b.rendLordo == null && netto == null ? null : { lordo: b.rendLordo, netto };
  } catch { return null; }
}

// Storico prezzi (1 anno) per il grafico: Yahoo, solo azioni/ETF/ETC
async function history(ins) {
  if (ins.quot === '% nominale') return null;
  return cached('h:' + ins.tk, async () => {
    const sym = yahooFromCode(ins.code) || ((await yahooSearch(ins.isinq)) || {}).simbolo;
    if (!sym) return null;
    const j = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1y&interval=1d`, 'json');
    const r = j.chart && j.chart.result && j.chart.result[0];
    if (!r || !r.timestamp) return null;
    const close = r.indicators.quote[0].close;
    const pence = r.meta.currency === 'GBp' || r.meta.currency === 'GBX' ? 0.01 : 1;
    const pts = r.timestamp.map((t, i) => [t * 1000, close[i] != null ? close[i] * pence : null]).filter((x) => x[1] != null);
    return { simbolo: sym, valuta: pence === 1 ? r.meta.currency : 'GBP', punti: pts };
  }, 3600e3);
}

module.exports = { priceFor, fxEur, history, quoteIsin, infoIsin, stfiInfo, biYields, biScheda, ISIN_RE,
  _test: { biTokens, biParse, parseNum, parseIt, parseData, parseStfiTabella, yahooFromCode, biCandidati, strutturaDa } };
