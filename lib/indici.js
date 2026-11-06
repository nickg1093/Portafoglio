// Indici dei prezzi per i titoli indicizzati all'inflazione e calcolo ufficiale del Coefficiente di Indicizzazione.
//
// Regole (decreti di emissione MEF; schede "BTP Italia" e "BTP€i" del Dipartimento del Tesoro):
//   Numero Indice giornaliero  NI(d) = I(m-3) + (g-1)/gg × [I(m-2) - I(m-3)]
//     I(m-3), I(m-2) = indice dei prezzi di tre e due mesi prima del mese del giorno d
//     g = giorno del mese, gg = giorni del mese
//     NI troncato alla 6a cifra decimale e arrotondato alla 5a
//   Coefficiente di Indicizzazione CI(d) = NI(d) / NI(data base), troncato alla 6a e arrotondato alla 5a cifra decimale
//     BTP Italia: base = data di godimento della cedola in corso (la rivalutazione è pagata ogni semestre)
//     BTP€i:      base = data di godimento del titolo (rivalutazione del capitale pagata a scadenza)
//   Indici: BTP Italia → FOI senza tabacchi (ISTAT); BTP€i → HICP ex tabacco area euro (Eurostat)
//
// Cambio di base (da gennaio 2026 FOI in base 2025=100): i valori in base precedente si dividono per il
// coefficiente di raccordo pubblicato dall'ISTAT (1,214 per 2015→2025) senza arrotondare. Verifica: BTP Italia
// marzo 2028, NI 14/03/2026 da dicembre 2025 (121,5/1,214) e gennaio 2026 (100,4) → CI 14/09/2026 = 1,02709 (MEF).
'use strict';
const { daysInMonth, addMonths, monthKey, utc } = require('./date');

const trunc6round5 = (x) => {
  const t = Math.trunc(x * 1e6 + (x >= 0 ? 1e-6 : -1e-6)) / 1e6; // il piccolo epsilon evita errori binari tipo 102.9299999
  return Math.round(t * 1e5 + (t >= 0 ? 1e-9 : -1e-9)) / 1e5;
};

/**
 * serie: { nome, valori: { 'AAAA-MM': { v, base } }, raccordi: { [baseVecchia]: coeff verso la base successiva },
 *          fonte: { 'AAAA-MM': 'Excel' | 'ISTAT' } }
 */
function makeSerie(nome) { return { nome, valori: {}, raccordi: {}, fonte: {} }; }

function baseFinale(serie) {
  let b = 0;
  for (const x of Object.values(serie.valori)) if (x.base > b) b = x.base;
  return b;
}
// Converte un valore nella base più recente moltiplicando i raccordi (base vecchia → nuova) senza arrotondare
function inBase(serie, x, target) {
  let v = x.v, b = x.base, guard = 0;
  while (b && b < target && guard++ < 10) {
    const r = serie.raccordi[b];
    if (!r) return null; // raccordo mancante: non si può confrontare
    v /= r.coeff;
    b = r.verso;
  }
  return b === target || !b ? v : null;
}

function ultimoMese(serie) {
  const k = Object.keys(serie.valori).sort();
  return k.length ? k[k.length - 1] : null;
}

/**
 * Valore mensile nella base più recente. Se il mese non è ancora pubblicato e opts.inflazione è un numero,
 * lo stima dall'ultimo dato con l'inflazione annua ipotizzata (risultato marcato come stima).
 */
function valoreMese(serie, y, m, opts = {}) {
  const key = monthKey(y, m);
  const target = opts.base || baseFinale(serie);
  const x = serie.valori[key];
  if (x) {
    const v = inBase(serie, x, target);
    return v == null ? { errore: `raccordo di base mancante per ${serie.nome} ${key}` } : { v, stima: false, key };
  }
  const last = ultimoMese(serie);
  if (last && key > last && typeof opts.inflazione === 'number') {
    const [ly, lm] = last.split('-').map(Number);
    const lv = inBase(serie, serie.valori[last], target);
    const mesi = (y - ly) * 12 + (m - (lm - 1));
    return { v: lv * Math.pow(1 + opts.inflazione, mesi / 12), stima: true, key, ultimo: last };
  }
  return { errore: `${serie.nome} di ${key} non disponibile`, mancante: key };
}

// Numero Indice giornaliero ufficiale
function numeroIndice(serie, d, opts = {}) {
  if (!opts.base) opts = { ...opts, base: baseComune(serie, [d]) };
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), g = d.getUTCDate();
  const m3 = addMonths(utc(y, m, 1), -3), m2 = addMonths(utc(y, m, 1), -2);
  const a = valoreMese(serie, m3.getUTCFullYear(), m3.getUTCMonth(), opts);
  const b = valoreMese(serie, m2.getUTCFullYear(), m2.getUTCMonth(), opts);
  if (a.errore || b.errore) return { errore: a.errore || b.errore, mancante: a.mancante || b.mancante };
  const ni = trunc6round5(a.v + (g - 1) / daysInMonth(y, m) * (b.v - a.v));
  return { ni, stima: a.stima || b.stima, mesi: [a.key, b.key], base: opts.base || baseFinale(serie) };
}

// Mesi usati dal numero indice del giorno d
function mesiNI(d) {
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  return [-3, -2].map((k) => { const x = addMonths(utc(y, m, 1), k); return monthKey(x.getUTCFullYear(), x.getUTCMonth()); });
}

// Se tutti i mesi coinvolti sono nella stessa base si calcola in quella base (come fa il MEF), altrimenti si
// riportano tutti alla base più recente con i coefficienti di raccordo ISTAT.
function baseComune(serie, dates) {
  const basi = new Set();
  for (const d of dates) for (const k of mesiNI(d)) { const x = serie.valori[k]; basi.add(x ? x.base : baseFinale(serie)); }
  return basi.size === 1 ? [...basi][0] : baseFinale(serie);
}

function coefficiente(serie, d, base, opts = {}) {
  const o = { ...opts, base: baseComune(serie, typeof base === 'number' ? [d] : [d, base]) };
  const n = numeroIndice(serie, d, o);
  const nb = typeof base === 'number' ? { ni: base, stima: false } : numeroIndice(serie, base, o);
  if (n.errore || nb.errore) return { errore: n.errore || nb.errore, mancante: n.mancante || nb.mancante };
  return { ci: trunc6round5(n.ni / nb.ni), ni: n.ni, niBase: nb.ni, stima: n.stima || nb.stima, mesi: n.mesi };
}

// ---- Download dell'ultimo indice FOI pubblicato dall'ISTAT (pagina "Indice dei prezzi per le rivalutazioni monetarie")
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
function parseIstatRivalutazioni(html) {
  const t = String(html).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const p = /Periodo di riferimento:\s*([A-Za-z]+)\s+(\d{4})/i.exec(t);
  const v = /Indice generale FOI\s*\(base di riferimento\s*(\d{4})\s*=\s*100\)\s*\*?\s*[|:]?\s*\+?\s*(\d{2,3},\d{1,2})/i.exec(t);
  if (!p || !v) return null;
  const m = MESI.indexOf(p[1].toLowerCase());
  const val = Number(v[2].replace(',', '.'));
  const base = Number(v[1]);
  if (m < 0 || !(val > 50 && val < 400) || base < 2015 || base > 2100) return null;
  return { key: monthKey(Number(p[2]), m), v: val, base };
}

const ISTAT_URLS = [
  'https://www.istat.it/notizia/indice-dei-prezzi-per-le-rivalutazioni-monetarie/',
  'https://www.istat.it/it/archivio/30440',
];
let istatCache = { t: 0, dato: null, errore: null };
async function ultimoFoiIstat(fetchImpl = fetch) {
  if (Date.now() - istatCache.t < 6 * 3600e3) return istatCache;
  let dato = null, errore = null;
  for (const u of ISTAT_URLS) {
    try {
      const r = await fetchImpl(u, { headers: { 'User-Agent': 'Mozilla/5.0 (portafoglio-viewer)', Accept: 'text/html' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) { errore = `ISTAT HTTP ${r.status}`; continue; }
      const html = await r.text();
      if (html.length > 3e6) { errore = 'pagina ISTAT troppo grande'; continue; }
      dato = parseIstatRivalutazioni(html);
      if (dato) { errore = null; break; }
      errore = 'formato pagina ISTAT non riconosciuto';
    } catch (e) { errore = 'ISTAT non raggiungibile'; }
  }
  istatCache = { t: Date.now(), dato, errore };
  return istatCache;
}

/**
 * Integra la serie FOI dell'Excel con l'ultimo dato ISTAT, solo se è il mese successivo all'ultimo presente
 * (così non si creano buchi) e se è nella stessa base o in una base con raccordo noto.
 */
function integraIstat(serie, dato) {
  if (!dato) return false;
  if (serie.valori[dato.key]) {
    const x = serie.valori[dato.key];
    if (x.base === dato.base && Math.abs(x.v - dato.v) > 1e-9) serie.discordanze = [...(serie.discordanze || []), { key: dato.key, excel: x.v, istat: dato.v }];
    return false;
  }
  const last = ultimoMese(serie);
  if (last) {
    const [y, m] = last.split('-').map(Number);
    const next = addMonths(utc(y, m - 1, 1), 1);
    if (monthKey(next.getUTCFullYear(), next.getUTCMonth()) !== dato.key) return false;
  }
  serie.valori[dato.key] = { v: dato.v, base: dato.base };
  serie.fonte[dato.key] = 'ISTAT (online)';
  return true;
}

// Variazione annua dell'ultimo mese pubblicato (es. settembre 2026 su settembre 2025), nella stessa base
function variazioneAnnua(serie) {
  const last = ultimoMese(serie);
  if (!last) return null;
  const [y, m] = last.split('-').map(Number);
  const a = valoreMese(serie, y, m - 1), b = valoreMese(serie, y - 1, m - 1);
  if (a.errore || b.errore) return null;
  return { mese: last, valore: a.v / b.v - 1 };
}

function statoSerie(serie) {
  const last = ultimoMese(serie);
  return { nome: serie.nome, ultimo: last, valore: last ? serie.valori[last].v : null, base: last ? serie.valori[last].base : null,
    fonteUltimo: last ? serie.fonte[last] || 'Excel' : null, mesi: Object.keys(serie.valori).length, discordanze: serie.discordanze || [], variazioneAnnua: variazioneAnnua(serie) };
}

module.exports = { variazioneAnnua, mesiNI, baseComune, trunc6round5, makeSerie, valoreMese, numeroIndice, coefficiente, parseIstatRivalutazioni, ultimoFoiIstat, integraIstat, statoSerie, ultimoMese };
