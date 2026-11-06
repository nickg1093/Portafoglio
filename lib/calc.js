// Ricalcola il portafoglio con i prezzi live (stesse regole del file Excel, motore titoli in strutture.js).
'use strict';
const { priceFor, fxEur, history, stfiInfo, biYields } = require('./prices');
const { ytm, inflationLinked } = require('./yield');
const S = require('./strutture');
const { ultimoFoiIstat, integraIstat, statoSerie, variazioneAnnua } = require('./indici');
const { DAY, oggiItalia, addBusinessDays } = require('./date');

const contesto = (model) => ({ indici: model.indici || {}, inflazione: model.params.inflazione });

// Integra la serie FOI con l'ultimo indice pubblicato dall'ISTAT (se manca nell'Excel). Una volta per lettura del file.
async function aggiornaIndici(model) {
  if (!model.indici || !model.indici.FOI) return null;
  const st = await ultimoFoiIstat();
  if (st.dato) integraIstat(model.indici.FOI, st.dato);
  return { FOI: statoSerie(model.indici.FOI), HICP: statoSerie(model.indici.HICP), istat: st.dato ? { mese: st.dato.key, valore: st.dato.v, base: st.dato.base } : null, errore: st.errore };
}

// Data media ponderata di acquisto della quantità in carico (serve per lo scarto di emissione maturato)
function dataMediaCarico(model, tk) {
  let q = 0, t = 0;
  for (const m of model.movimenti.filter((x) => x.tk === tk).sort((a, b) => a.data - b.data)) {
    if (m.op === 'Acquisto' && m.qty > 0) { t = (t * q + +m.data * m.qty) / (q + m.qty); q += m.qty; }
    else if ((m.op === 'Vendita' || m.op === 'Rimborso') && m.qty > 0) { q = Math.max(0, q - m.qty); if (q === 0) t = 0; }
  }
  return q > 0 ? new Date(Math.round(t / DAY) * DAY) : null;
}

// Rateo pagato su acquisti regolati nel periodo cedolare in corso: si recupera (non è tassato) sulla cedola o in vendita
function rateoDaRecuperare(model, ins, inizio, rateoEuro) {
  if (!inizio || !(rateoEuro > 0)) return 0;
  const pagato = model.movimenti.filter((m) => m.tk === ins.tk && m.op === 'Acquisto' && addBusinessDays(m.data, 2) >= inizio)
    .reduce((s, m) => s + (m.rateo || 0), 0);
  return Math.min(rateoEuro, pagato);
}

// Rendimento a scadenza: calcolo autonomo + valori pubblicati da Borsa Italiana e Simple Tools for Investors
async function yieldBlock(ins, prezzo, valuta, model, st) {
  const ctx = contesto(model);
  const s = S.struttura(ins);
  const base = { ins, valuta, clean: prezzo, aliq: ins.aliq, ctx };
  const mercato = ytm(base);
  if (!mercato) return null;
  const out = { struttura: s, calcolato: mercato, reale: inflationLinked(ins), rateoPer100: S.rateo(ins, valuta, ctx).rateo };
  if (ins.prem > 0) out.conPremio = ytm({ ...base, includePremio: true });
  if (out.reale) {
    out.inflazioneIpotesi = model.params.inflazione;
    out.conInflazione = ytm({ ...base, inflazione: model.params.inflazione });
    const serie = ctx.indici[S.indiceDi(s)];
    const va = serie ? variazioneAnnua(serie) : null;
    if (va) { out.inflazioneUltima = va; out.conInflazioneUltima = ytm({ ...base, inflazione: va.valore }); }
  }
  if (ins.put && ins.put > valuta) out.alRimborsoAnticipato = ytm({ ...base, fino: ins.put });
  if (s === 'BOT') out.bot = S.rendimentiBot(prezzo, valuta, ins.scad);
  const bi = await biYields(ins.url, ins.isinq || ins.isin);
  if (bi) out.borsaItaliana = { lordo: bi.lordo != null ? bi.lordo / 100 : null, netto: bi.netto != null ? bi.netto / 100 : null };
  if (st && (st.ytmLordo != null || st.ytmNetto != null)) out.stfi = { lordo: st.ytmLordo != null ? st.ytmLordo / 100 : null, netto: st.ytmNetto != null ? st.ytmNetto / 100 : null, data: st.data };
  return out;
}

async function compute(model) {
  const p = model.params;
  const oggi = oggiItalia();
  const valuta = addBusinessDays(oggi, 2);
  const indiciStato = await aggiornaIndici(model).catch(() => null);
  const ctx = contesto(model);
  const zainetto = model.zainetto.filter((z) => z.scadenza >= oggi.getUTCFullYear()).reduce((s, z) => s + z.residuo, 0);
  const held = model.instruments.filter((i) => i.pos.qty > 0);

  const fxCache = {};
  const rows = await Promise.all(held.map(async (ins) => {
    const q = await priceFor(ins);
    const bond = ins.quot === '% nominale';
    const st = bond ? await stfiInfo(ins.isinq) : null;
    const pence = q.valuta === 'GBp' || q.valuta === 'GBX' ? 0.01 : 1;
    const prezzo = q.prezzo != null ? q.prezzo * pence : null;
    const prec = q.chiusuraPrec ? q.chiusuraPrec * pence : null;
    let fx = ins.fxExcel || 1;
    if (ins.val && ins.val !== 'EUR') {
      try { fx = fxCache[ins.val] ?? (fxCache[ins.val] = await fxEur(ins.val)); } catch (e) { /* cambio dell'Excel */ }
    }
    const strutt = S.struttura(ins);
    const r = strutt ? S.rateo(ins, valuta, ctx) : null;
    const ci = r && S.INDICIZZATI.has(strutt) ? r.ci : (bond ? 1 : ins.ci || 1);
    const k = ci / fx / ins.div;
    const qty = ins.pos.qty;
    const unit = qty * ins.nomu / 100 / fx; // da "per 100 di nominale" a euro
    const ctv = prezzo != null ? qty * prezzo * k : 0;
    const rat = r ? unit * r.rateo : 0;
    const ratNR = r ? rateoDaRecuperare(model, ins, r.inizio, rat) : 0;
    const dm = strutt && ins.pEmis > 0 && ins.pEmis < 100 ? dataMediaCarico(model, ins.tk) : null;
    const scarto = dm ? unit * S.disaggioMaturato(ins, dm, valuta) : 0; // reddito di capitale maturato durante il possesso
    const comm = ins.csell != null ? ins.csell : p.commStd;
    const gain = ctv - comm - ins.pos.cost - scarto;
    const taxRat = Math.max(0, rat - ratNR) * ins.aliq + scarto * ins.aliq;
    const taxStand = Math.max(0, gain) * ins.aliq + taxRat;
    const plc = ins.nat === 'Diversi' && gain > 0 ? gain * ins.aliq / p.aliqOrd : 0;
    const mng = gain < 0 ? -gain * ins.aliq / p.aliqOrd : 0;
    const taxCap = ins.nat === 'Capitale' ? Math.max(0, gain) * ins.aliq : 0;
    // vendita di SOLO questo titolo usando lo zainetto
    const taxZ = (ins.nat === 'Capitale' ? taxCap : Math.max(0, plc - zainetto) * p.aliqOrd) + taxRat;
    const varGiorno = prec && prezzo != null ? qty * (prezzo - prec) * k : null;
    return {
      tk: ins.tk, nome: ins.nome, tipo: ins.tipo, cls: ins.cls, nat: ins.nat, aliq: ins.aliq, qty,
      pmc: qty ? ins.pos.cost / qty * ins.div : 0, prezzo, fonte: q.fonte, ora: q.ora, errori: q.errori,
      ctv, rateo: rat, rateoNonRecuperato: ratNR, scarto, mkt: ctv + rat, cost: ins.pos.cost, pl: ctv - ins.pos.cost, plp: ins.pos.cost ? (ctv - ins.pos.cost) / ins.pos.cost : 0,
      comm, tasse: taxStand, netto: ctv + rat - comm - taxStand, tasseZ: taxZ, nettoZ: ctv + rat - comm - taxZ,
      plc, mng, taxCap, taxRat, prov: ins.pos.prov,
      totale: ctv + rat - comm - taxStand + ins.pos.flussiNetti,
      premio: ins.prem ? qty * ins.nomu * ins.prem * (1 - ins.aliq) : 0, // premio sul nominale non rivalutato
      ter: (ctv + rat) * ins.ter, tirn: ins.pos.tirn, tirl: ins.pos.tirl, varGiorno, scad: ins.scad,
      isin: ins.isin, isinq: ins.isinq, val: ins.val, quot: ins.quot, nomu: ins.nomu, cpn: r ? r.tasso : ins.cpn, frq: ins.frq, premPct: ins.prem,
      terPct: ins.ter, ci, fx, struttura: strutt ? S.descrivi(ins, valuta, ctx) : null,
      ytm: bond && prezzo != null ? await yieldBlock(ins, prezzo, valuta, model, st) : null, vers: ins.pos.vers, flussiNetti: ins.pos.flussiNetti, prezzoPrec: prec,
    };
  }));

  const Sum = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  const titoli = Sum('mkt');
  const liquidita = model.liquidita.reduce((s, l) => s + l.saldo, 0);
  const patrimonio = titoli + liquidita;
  const plc = Sum('plc'), mng = Sum('mng');
  const tasseTot = Math.max(0, plc - mng - zainetto) * p.aliqOrd + Sum('taxCap') + Sum('taxRat');
  const incassoNetto = Sum('ctv') + Sum('rateo') - Sum('comm') - tasseTot;
  const flussi = model.instruments.reduce((s, i) => s + (i.pos.qty > 0 ? i.pos.flussiNetti : 0), 0);

  const classi = {};
  for (const [c, t] of Object.entries(model.targets)) classi[c] = { nome: t.nome, target: t.target, valore: 0 };
  for (const r of rows) { (classi[r.cls] = classi[r.cls] || { nome: r.cls, target: 0, valore: 0 }).valore += r.mkt; }
  if (classi.L) classi.L.valore = liquidita;
  for (const c of Object.values(classi)) { c.peso = patrimonio ? c.valore / patrimonio : 0; c.delta = c.target * patrimonio - c.valore; }
  for (const r of rows) r.peso = patrimonio ? r.mkt / patrimonio : 0;

  const incassi = calendarioFuturo(model, rows, oggi, valuta, ctx);
  const varGiorno = rows.some((r) => r.varGiorno != null) ? Sum('varGiorno') : null;
  return {
    aggiornato: new Date(), letturaExcel: model.letto, dataValuta: valuta,
    kpi: {
      patrimonio, titoli, liquidita, costo: Sum('cost'), pl: Sum('pl'), plp: Sum('cost') ? Sum('pl') / Sum('cost') : 0, varGiorno,
      proventi: Sum('prov'), incassoNetto, tasseTot, tasseRisparmiate: Sum('tasse') - tasseTot, guadagnoTot: incassoNetto + flussi,
      zainetto, premi: Sum('premio'), ter: Sum('ter'),
      bollo: titoli * p.bollo + model.liquidita.filter((l) => l.saldo > p.sogliaCC).length * p.bolloCC,
      speseAnno: (() => { const r = model.report.find((x) => x.anno === oggi.getUTCFullYear()); return r ? r.spese + r.tobin : 0; })(),
    },
    posizioni: rows.sort((a, b) => b.mkt - a.mkt), classi, incassi, zainetto: model.zainetto,
    movimenti: [...model.movimenti].sort((a, b) => b.data - a.data), report: model.report, chiusi: model.chiusi,
    nomi: Object.fromEntries(model.instruments.map((i) => [i.tk, i.nome])),
    strumenti: model.instruments.map((i) => ({ tk: i.tk, nome: i.nome, tipo: i.tipo, posseduto: i.pos.qty > 0 })),
    tipi: Object.keys(p.tipi), indici: indiciStato,
    normativa: { al: p.normativaAl, daVerificare: !p.normativaAl || oggi.getUTCFullYear() > p.normativaAl.getUTCFullYear() || oggi - p.normativaAl > 183 * DAY },
  };
}

/**
 * Incassi futuri sulle quantità possedute. Titoli con struttura: generati dal motore (date di pagamento TARGET,
 * piani cedolari, coefficienti FOI; stime marcate). Altri strumenti (es. certificati): righe del foglio Calendario.
 * Imposte stimate senza compensazioni: sulla prima cedola si scala il rateo pagato e non ancora recuperato.
 */
function calendarioFuturo(model, rows, oggi, valuta, ctx) {
  const out = [];
  const byTk = Object.fromEntries(rows.map((r) => [r.tk, r]));
  for (const ins of model.instruments.filter((i) => i.pos.qty > 0)) {
    const row = byTk[ins.tk];
    const unit = ins.pos.qty * ins.nomu / 100 / (row ? row.fx : 1);
    if (S.struttura(ins)) {
      let daRecuperare = row ? row.rateoNonRecuperato : 0;
      const dm = ins.pEmis > 0 && ins.pEmis < 100 ? dataMediaCarico(model, ins.tk) : null;
      for (const f of S.flussi(ins, valuta, ctx, { includePremio: ins.prem > 0, inflazione: ctx.inflazione, dataAcquisto: dm || valuta })) {
        const lordo = f.lordo * unit;
        let tasse;
        if (f.tipo === 'cedola') { const imp = Math.max(0, lordo - daRecuperare); daRecuperare = Math.max(0, daRecuperare - lordo); tasse = imp * ins.aliq; }
        else if (f.tipo === 'rimborso') { const cap = (f.disaggio || 0) * unit; tasse = cap * ins.aliq + Math.max(0, lordo - cap - ins.pos.cost) * ins.aliq; }
        else tasse = lordo * ins.aliq;
        out.push({ data: f.pagamento, maturazione: f.data, tk: ins.tk, evento: { cedola: 'Cedola', rivalutazione: 'Rivalutazione capitale', rimborso: 'Rimborso', premio: 'Premio fedeltà' }[f.tipo],
          lordo, netto: lordo - tasse, stima: !!f.stima, ci: f.ci || null, tasso: f.tasso || null });
      }
    } else {
      for (const c of model.calendario.filter((x) => x.tk === ins.tk && x.data >= oggi)) {
        const nom = ins.pos.qty * ins.nomu;
        const lordo = nom * c.pct;
        const tasse = c.evento === 'Rimborso' ? Math.max(0, lordo - ins.pos.cost) * ins.aliq : lordo * ins.aliq;
        out.push({ data: c.data, tk: c.tk, evento: c.evento, lordo, netto: lordo - tasse, stima: false });
      }
    }
  }
  return out.sort((a, b) => a.data - b.data || a.tk.localeCompare(b.tk));
}

async function historyFor(model, tk) {
  const ins = model.instruments.find((i) => i.tk === tk);
  if (!ins) return null;
  try { return await history(ins); } catch { return null; }
}

module.exports = { compute, historyFor, contesto, dataMediaCarico, rateoDaRecuperare };
