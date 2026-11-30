// Motore per struttura del titolo: piano cedolare, rateo, coefficiente di indicizzazione, flussi futuri e natura fiscale.
// Un'unica logica per tutti i titoli a reddito fisso; la "Struttura" in Anagrafica sceglie le regole:
//
//  Fisso        BTP, OLO, Bund, OAT, corporate: cedola fissa, rateo ACT/ACT (ICMA)
//  Step-up      BTP Valore, BTP Più, BTP Futura, obbligazioni a cedola crescente: tasso per periodo dal foglio
//               "Piani cedolari" (il tasso vale per le cedole il cui periodo INIZIA tra Dal e Al), rateo ACT/ACT
//  Zero coupon  CTZ, OLO/Bund 0%: nessuna cedola, nessun rateo
//  BOT          zero coupon, rendimento semplice ACT/360 (convenzione MEF) e composto
//  BTP Italia   tasso reale × CI semestrale (FOI senza tabacchi); rivalutazione del capitale pagata ogni semestre;
//               cedola e rivalutazione con minimo CI = 1; il rateo in negoziazione è rateo reale × CI senza minimo
//  BTP€i        tasso reale × CI dalla data di godimento (HICP ex tabacco); capitale rivalutato pagato a scadenza
//               con minimo 100; le cedole non hanno minimo
//  CCTeu        Euribor 6 mesi + spread, ACT/360; la cedola in corso è quella fissata dal MEF (Anagrafica),
//               le successive sono stimate uguali (non è possibile conoscerle)
//  Variabile    altre obbligazioni a tasso variabile: cedola in corso, ACT/ACT, future stimate uguali
//
// Fiscalità (regime amministrato): cedole, rivalutazioni del capitale, premi fedeltà e scarto di emissione maturato
// sono redditi di capitale (aliquota del titolo, 12,5% Stato/white list); la differenza tra rimborso/vendita e
// costo (al netto di quanto già tassato come reddito di capitale) è reddito diverso (plus/minus compensabile).
'use strict';
const { DAY, addMonths, isEom, days, nextBusinessDay, utc } = require('./date');
const { coefficiente } = require('./indici');
const { indexedAccrual } = require('./market/mef');

const STRUTTURE = ['Fisso', 'Step-up', 'Zero coupon', 'BOT', 'BTP Italia', 'BTP€i', 'CCTeu', 'Variabile'];
const INDICIZZATI = new Set(['BTP Italia', 'BTP€i']);

function norm(s) {
  const t = String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return null;
  if (t.startsWith('btp italia')) return 'BTP Italia';
  if (/btp ?€ ?i|btp ?ei|btpei|eur ?i\b/.test(t)) return 'BTP€i';
  if (t.startsWith('step')) return 'Step-up';
  if (t.startsWith('zero')) return 'Zero coupon';
  if (t === 'bot') return 'BOT';
  if (t.startsWith('cct')) return 'CCTeu';
  if (t.startsWith('variab') || t.startsWith('float')) return 'Variabile';
  if (t.startsWith('fisso') || t === 'fixed') return 'Fisso';
  return null;
}

// Struttura dichiarata in Anagrafica, altrimenti dedotta dal nome (solo titoli quotati in % del nominale)
function struttura(ins) {
  if (ins.quot !== '% nominale') return null;
  const s = norm(ins.strutt);
  if (s) return s;
  const n = `${ins.nome || ''} ${ins.tk || ''}`;
  if (/BTP\s*Italia/i.test(n)) return 'BTP Italia';
  if (/BTP\s*€\s*i|BTPei|BTP\s*i\b|indicizzat[oi] all.inflazione europea/i.test(n)) return 'BTP€i';
  if (/\bBOT\b/i.test(n)) return 'BOT';
  if (/\bCCT/i.test(n)) return 'CCTeu';
  if ((ins.piano && ins.piano.length > 1) || /BTP\s*(Valore|Più|Piu|Futura)|step.?up/i.test(n)) return 'Step-up';
  if (!ins.cpn || !ins.frq) return 'Zero coupon';
  return 'Fisso';
}
const indiceDi = (s) => (s === 'BTP Italia' ? 'FOI' : s === 'BTP€i' ? 'HICP' : null);
const act360 = (s) => s === 'CCTeu';

// Date cedola non rettificate (la maturazione usa queste; il pagamento slitta al giorno lavorativo)
function scheduleInfo(ins) {
  if (!ins.scad || !ins.frq) return null;
  const step = 12 / ins.frq, eom = isEom(ins.scad);
  return { step, eom, at: (k) => addMonths(ins.scad, -k * step, eom) };
}
// Periodo cedolare che contiene d: prev <= d < next (prev = inizio teorico, inizio = max(prev, godimento))
function periodo(ins, d) {
  const s = scheduleInfo(ins);
  if (!s || d >= ins.scad) return null;
  let k = Math.max(0, Math.floor(((ins.scad - d) / DAY) / (365.25 / ins.frq)) - 1);
  while (k > 0 && s.at(k) <= d) k--;
  while (s.at(k + 1) > d) k++;
  const next = s.at(k), prev = s.at(k + 1);
  const inizio = ins.emis && ins.emis > prev ? ins.emis : prev;
  return { prev, next, inizio, k };
}
function dateCedole(ins, dopo) {
  const s = scheduleInfo(ins);
  if (!s) return [];
  const out = [];
  for (let k = 0; k < 400; k++) {
    const d = s.at(k);
    if (d <= dopo) break;
    if (ins.emis && d <= ins.emis) break;
    out.unshift({ data: d, prev: s.at(k + 1), k });
  }
  return out;
}

// Tasso annuo (reale per gli indicizzati) del periodo che inizia in "inizio"
function tassoPeriodo(ins, inizio) {
  if (ins.piano && ins.piano.length) {
    const r = ins.piano.find((p) => (!p.dal || p.dal <= inizio) && (!p.al || inizio < p.al));
    if (r) return { tasso: r.tasso, daPiano: true };
  }
  return { tasso: ins.cpn || 0, daPiano: false };
}

// Cedola lorda del periodo per 100 di nominale (reale per gli indicizzati, prima del CI)
function cedolaPeriodo(ins, s, prev, next) {
  const inizio = ins.emis && ins.emis > prev ? ins.emis : prev;
  const { tasso } = tassoPeriodo(ins, inizio);
  if (act360(s)) return tasso * days(inizio, next) / 360 * 100;
  return tasso / ins.frq * 100 * days(inizio, next) / days(prev, next);
}

function serieFor(ctx, s) { return ctx && ctx.indici ? ctx.indici[indiceDi(s)] : null; }

/**
 * Coefficiente di indicizzazione alla data d.
 * ctx: { indici: { FOI, HICP }, inflazione } — senza dati usa il coefficiente scritto in Anagrafica (ins.ci)
 */
function ciAl(ins, d, ctx = {}, stimaFuturo = false, baseData = null) {
  const s = struttura(ins);
  if (!INDICIZZATI.has(s)) return { ci: 1, fonte: 'n/a' };
  // Strict cache path, opt-in. Never use the Excel/manual fallback in this path.
  if (typeof ctx.marketCoefficient === 'function') {
    const p = s === 'BTP Italia' ? periodo(ins,d) : null;
    const base = s === 'BTP Italia' ? (baseData || p?.inizio) : ins.emis;
    const r = ctx.marketCoefficient(ins,d,base,s);
    if (!r || r.value == null || !['verified','provisional'].includes(r.status)) {
      const e = new Error('INDICIZZAZIONE_NON_DISPONIBILE');e.detail=r?.reason||r?.status;e.marketStatus=r?.status||'missing';throw e;
    }
    return {ci:Number(r.value),ciDecimal:r.value,fonte:r.status==='verified'?'calcolato':'provvisorio',stima:r.status!=='verified',marketStatus:r.status};
  }
  if (ins.ciManuale > 0 && !stimaFuturo && !baseData) return { ci: ins.ciManuale, fonte: 'Anagrafica (manuale)' };
  const serie = serieFor(ctx, s);
  const opts = stimaFuturo ? { inflazione: ctx.inflazione || 0 } : {};
  if (serie) {
    let base;
    if (s === 'BTP Italia') { if (baseData) base = baseData; else { const p = periodo(ins, d); base = p && p.inizio; } }
    else base = ins.niBase || ins.emis;
    if (base) {
      const r = coefficiente(serie, d, base, opts);
      if (!r.errore) return { ...r, fonte: r.stima ? 'stima' : 'calcolato' };
      if (!stimaFuturo) return { ci: ins.ci || 1, fonte: 'Anagrafica', avviso: r.errore, mancante: r.mancante };
    }
  }
  return { ci: ins.ci || 1, fonte: 'Anagrafica', avviso: serie ? 'data di godimento mancante in Anagrafica' : `serie ${indiceDi(s)} non presente nel foglio Indici` };
}

/** Rateo alla data valuta, per 100 di nominale. Restituisce anche il rateo reale e il CI applicato. */
function rateo(ins, valuta, ctx = {}) {
  const s = struttura(ins);
  if (!s || s === 'Zero coupon' || s === 'BOT') return { rateo: 0, reale: 0, ci: 1, giorni: 0, struttura: s };
  const p = periodo(ins, valuta);
  if (!p) return { rateo: 0, reale: 0, ci: 1, giorni: 0, struttura: s };
  const { tasso, daPiano } = tassoPeriodo(ins, p.inizio);
  const g = days(p.inizio, valuta);
  const reale = act360(s) ? tasso * g / 360 * 100 : tasso / ins.frq * 100 * g / days(p.prev, p.next);
  const c = ciAl(ins, valuta, ctx);
  const exact = c.ciDecimal ? indexedAccrual({annualRate:String(tasso),frequency:ins.frq,elapsed:g,periodDays:days(p.prev,p.next),ci:c.ciDecimal}) : null;
  return { rateo: exact?Number(exact.amount):reale * c.ci, reale:exact?Number(exact.real):reale, rateoDecimal:exact?.amount, ci: c.ci, ciInfo: c, tasso, daPiano, giorni: g, giorniPeriodo: days(p.prev, p.next), prev: p.prev, next: p.next, inizio: p.inizio, struttura: s, convenzione: act360(s) ? 'ACT/360' : 'ACT/ACT' };
}

// Scarto di emissione (disaggio) maturato tra a e b per 100 di nominale, pro rata temporis
function disaggioMaturato(ins, a, b) {
  if (!(ins.pEmis > 0 && ins.pEmis < 100) || !ins.emis || !ins.scad) return 0;
  const from = a > ins.emis ? a : ins.emis, to = b < ins.scad ? b : ins.scad;
  if (to <= from) return 0;
  return (100 - ins.pEmis) * days(from, to) / days(ins.emis, ins.scad);
}

/**
 * Flussi futuri per 100 di nominale dopo la data valuta.
 * opts: { includePremio, inflazione (stima per indicizzati), fino: data di rimborso anticipato (BTP Più) }
 * ogni flusso: { data (maturazione), pagamento (giorno lavorativo), tipo, lordo, capitale (reddito di capitale), stima, ci, tasso }
 */
function flussi(ins, valuta, ctx = {}, opts = {}) {
  const s = struttura(ins);
  if (!s || !ins.scad || ins.scad <= valuta) return [];
  const fine = opts.fino && opts.fino > valuta && opts.fino < ins.scad ? opts.fino : ins.scad;
  const c2 = { ...ctx, inflazione: opts.inflazione != null ? opts.inflazione : 0 };
  const out = [];
  const push = (data, tipo, lordo, extra = {}) => out.push({ data, pagamento: nextBusinessDay(data), tipo, lordo, capitale: tipo !== 'rimborso', ...extra });
  if (ins.frq && s !== 'Zero coupon' && s !== 'BOT') {
    for (const c of dateCedole(ins, valuta)) {
      if (c.data > fine) break;
      const reale = cedolaPeriodo(ins, s, c.prev, c.data);
      const { tasso } = tassoPeriodo(ins, ins.emis && ins.emis > c.prev ? ins.emis : c.prev);
      const stimaTasso = (s === 'CCTeu' || s === 'Variabile') && c.prev > valuta;
      if (INDICIZZATI.has(s)) {
        const ci = ciAl(ins, c.data, c2, true, ins.emis && ins.emis > c.prev ? ins.emis : c.prev);
        const k = s === 'BTP Italia' ? Math.max(1, ci.ci) : ci.ci;
        push(c.data, 'cedola', reale * k, { stima: ci.fonte !== 'calcolato', ci: ci.ci, tasso, reale });
        if (s === 'BTP Italia' && ci.ci > 1) push(c.data, 'rivalutazione', (ci.ci - 1) * 100, { stima: ci.fonte !== 'calcolato', ci: ci.ci });
      } else push(c.data, 'cedola', reale, { stima: stimaTasso, tasso });
    }
  }
  if (fine < ins.scad) { push(fine, 'rimborso', 100, { anticipato: true }); return out; }
  const disaggio = disaggioMaturato(ins, opts.dataAcquisto || valuta, ins.scad);
  push(ins.scad, 'rimborso', 100, { disaggio });
  if (s === 'BTP€i') {
    const ci = ciAl(ins, ins.scad, c2, true);
    if (ci.ci > 1) push(ins.scad, 'rivalutazione', (ci.ci - 1) * 100, { stima: ci.fonte !== 'calcolato', ci: ci.ci });
  }
  if (ins.prem > 0 && opts.includePremio) push(ins.scad, 'premio', ins.prem * 100, {}); // sul nominale non rivalutato
  return out;
}

/** Prezzo pagato per 100 di nominale al tel quel (prezzo secco reale × CI + rateo), come nel fissato bollato */
function telQuel(ins, prezzoSecco, valuta, ctx = {}) {
  const r = rateo(ins, valuta, ctx);
  const ci = INDICIZZATI.has(r.struttura) ? r.ci : 1;
  return { secco: prezzoSecco * ci, rateo: r.rateo, totale: prezzoSecco * ci + r.rateo, ci, r };
}

// Rendimento BOT secondo le convenzioni MEF: semplice ACT/360 e composto ACT/365
function rendimentiBot(prezzo, valuta, scad) {
  const g = days(valuta, scad);
  if (!(prezzo > 0) || g <= 0) return null;
  return { semplice: (100 / prezzo - 1) * 360 / g, composto: Math.pow(100 / prezzo, 365 / g) - 1, giorni: g };
}

/** Descrizione leggibile delle caratteristiche (per la scheda strumento) */
function descrivi(ins, valuta, ctx = {}) {
  const s = struttura(ins);
  if (!s) return null;
  const r = rateo(ins, valuta, ctx);
  const p = periodo(ins, valuta);
  const out = { struttura: s, convenzione: act360(s) ? 'ACT/360' : (s === 'Zero coupon' || s === 'BOT') ? '—' : 'ACT/ACT (ICMA)', indice: indiceDi(s),
    periodo: p ? { da: p.inizio, a: p.next } : null, tassoCorrente: r.tasso, rateoReale: r.reale, rateo: r.rateo, giorni: r.giorni, giorniPeriodo: r.giorniPeriodo,
    piano: (ins.piano || []).map((x) => ({ dal: x.dal, al: x.al, tasso: x.tasso })), put: ins.put || null, pEmis: ins.pEmis || null, emis: ins.emis || null };
  if (INDICIZZATI.has(s)) out.ci = r.ciInfo;
  return out;
}

module.exports = { STRUTTURE, INDICIZZATI, struttura, norm, periodo, dateCedole, tassoPeriodo, cedolaPeriodo, ciAl, rateo, disaggioMaturato, flussi, telQuel, rendimentiBot, descrivi, indiceDi };
