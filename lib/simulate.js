// Simulazioni di acquisto e vendita: SOLO calcolo, nessun dato viene salvato o modificato.
// Regole fiscali e costi letti dal foglio Parametri dell'Excel (aliquote per tipo, Tobin tax per anno, commissioni standard).
'use strict';
const { priceFor, fxEur, quoteIsin, stfiInfo } = require('./prices');
const { contesto } = require('./calc');
const { ytm } = require('./yield');
const S = require('./strutture');
const { DAY, oggiItalia, addBusinessDays } = require('./date');

const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const euro = (x) => x.toLocaleString('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });

function tobinRate(params, year) {
  let r = 0;
  for (const t of params.tobin) if (year >= t.anno) r = t.aliq;
  return r;
}

// Strumento esistente (da Anagrafica) o nuovo (da ISIN)
async function resolve(model, req) {
  if (req.tk) {
    const ins = model.instruments.find((i) => i.tk === req.tk);
    if (!ins) throw new Error('Strumento non trovato in Anagrafica.');
    return { ins, nuovo: false };
  }
  const isin = String(req.isin || '').trim().toUpperCase();
  if (!ISIN_RE.test(isin)) throw new Error('ISIN non valido: 12 caratteri, es. IE00B4L5Y983.');
  const existing = model.instruments.find((i) => i.isin === isin || i.isinq === isin);
  if (existing) return { ins: existing, nuovo: false };
  const q = await quoteIsin(isin);
  if (!q.prezzo && !(Number(req.prezzo) > 0)) throw new Error('Nessun prezzo trovato per questo ISIN su Borsa Italiana, Simple Tools for Investors o Yahoo Finance. Puoi indicare il prezzo a mano.');
  const tipo = req.tipoStrumento || q.tipo || 'Azione';
  const t = model.params.tipi[tipo] || { aliq: model.params.aliqOrd, nat: 'Diversi' };
  const qwl = Math.min(1, Math.max(0, Number(req.qwl) || 0));
  return {
    nuovo: true, quote: q,
    ins: {
      tk: isin, isin, isinq: isin, nome: q.nome || isin, tipo, cls: req.cls || (tipo === 'Titolo di Stato' || tipo === 'Obbligazione' ? 'O' : tipo === 'ETC' ? 'C' : 'A'),
      val: q.valuta || 'EUR', quot: q.quot || 'Unità', div: q.quot === '% nominale' ? 100 : 1, nomu: 1, ci: 1, fxExcel: 1,
      cpn: q.cedola || 0, frq: q.frequenza || 0, scad: q.scadenza || null, prem: 0, csell: null, cbuy: null,
      aliq: (tipo === 'ETF' || tipo === 'Fondo') ? t.aliq * (1 - qwl) + qwl * model.params.aliqStato : t.aliq, nat: t.nat, ter: q.ter || 0,
      tobinFlag: tipo === 'Azione' && isin.startsWith('IT'), prezzoExcel: Number(req.prezzo) > 0 ? Number(req.prezzo) : null, lotto: q.lotto,
      strutt: q.struttura || '', emis: q.godimento || null, pEmis: q.prezzoEmissione || null, put: null, piano: [], url: q.url || null,
      pos: { qty: 0, cost: 0, prov: 0, flussiNetti: 0, vers: 0 },
    },
  };
}

async function livePrice(ins, quote) {
  if (quote && quote.prezzo) return { prezzo: quote.prezzo, fonte: quote.fonte, ora: quote.data };
  return priceFor(ins);
}

async function fxFor(ins) {
  if (!ins.val || ins.val === 'EUR') return 1;
  try { return await fxEur(ins.val); } catch { return ins.fxExcel || 1; }
}

function allocation(summary, deltaByCls, deltaLiq, costi) {
  const pat0 = summary.kpi.patrimonio;
  const pat1 = pat0 - costi;
  const out = {};
  for (const [c, v] of Object.entries(summary.classi)) {
    const prima = v.valore;
    const dopo = c === 'L' ? prima + deltaLiq : prima + (deltaByCls[c] || 0);
    out[c] = { nome: v.nome, target: v.target, prima: pat0 ? prima / pat0 : 0, dopo: pat1 ? dopo / pat1 : 0, valoreDopo: dopo };
  }
  for (const [c, d] of Object.entries(deltaByCls)) if (!out[c]) out[c] = { nome: c, target: 0, prima: 0, dopo: pat1 ? d / pat1 : 0, valoreDopo: d };
  return out;
}

async function simulateBuy(model, summary, req) {
  const p = model.params;
  const { ins, nuovo, quote } = await resolve(model, req);
  const px = req.prezzo ? { prezzo: Number(req.prezzo), fonte: 'inserito da te' } : await livePrice(ins, quote);
  if (!px.prezzo) throw new Error('Prezzo non disponibile: inseriscilo a mano.');
  const fx = await fxFor(ins);
  const ctx = contesto(model);
  const comm = req.commissione != null && req.commissione !== '' ? Number(req.commissione) : (ins.cbuy != null ? ins.cbuy : p.commStd);
  const oggi = oggiItalia();
  const valuta = addBusinessDays(oggi, 2);
  const tRate = ins.tobinFlag ? tobinRate(p, oggi.getUTCFullYear()) : 0;
  const bond = ins.quot === '% nominale';
  const strutt = S.struttura(ins);
  // Titoli a reddito fisso: prezzo reale × CI (BTP Italia/€i) e rateo del periodo secondo la struttura del titolo
  const tq = strutt ? S.telQuel(ins, px.prezzo, valuta, ctx) : null;
  const ciAcq = tq ? tq.ci : (bond ? 1 : ins.ci || 1);
  const k = ciAcq / fx / ins.div; // da prezzo quotato a euro per unità
  const rateoUnit = tq ? ins.nomu * tq.rateo / 100 / fx : 0;
  const lot = bond ? (ins.lotto || 1000) : 1;
  let qty;
  if (req.quantita) qty = Number(req.quantita);
  else {
    const budget = Number(req.importo) - comm;
    if (!(budget > 0)) throw new Error('Importo insufficiente a coprire la commissione.');
    const perUnit = px.prezzo * k * (1 + tRate) + rateoUnit;
    qty = Math.floor(budget / perUnit / lot) * lot;
  }
  if (!(qty > 0)) throw new Error(bond ? `Importo insufficiente: il taglio minimo è ${lot.toLocaleString('it-IT')} € nominali.` : 'Importo insufficiente per una quota.');
  const ctv = qty * px.prezzo * k;
  const tobin = ctv * tRate;
  const rateo = qty * rateoUnit;
  const totale = ctv + comm + tobin + rateo;
  const qtyDopo = ins.pos.qty + qty;
  const costDopo = ins.pos.cost + ctv + comm + tobin;
  const liq = summary.kpi.liquidita;
  const avvisi = [];
  if (totale > liq) avvisi.push(`La spesa (${euro(totale)}) supera la liquidità registrata (${euro(liq)}).`);
  if (ins.prem > 0) avvisi.push('Il premio fedeltà spetta solo a chi ha sottoscritto in collocamento: comprando sul mercato non lo ricevi su questa quantità.');
  if (tRate) avvisi.push(`Tobin tax ${(tRate * 100).toFixed(2).replace('.', ',')}% sugli acquisti di azioni italiane (anno ${oggi.getUTCFullYear()}, da Parametri).`);
  if (nuovo && (ins.tipo === 'ETF' || ins.tipo === 'Fondo')) avvisi.push('ETF e fondi: i guadagni sono redditi di capitale (non compensabili con le minusvalenze). Se è obbligazionario, la quota in titoli di Stato riduce l\'aliquota: indicala nel campo apposito.');
  if (ins.val !== 'EUR') avvisi.push(`Titolo in ${ins.val}: cambio ${fx.toFixed(4).replace('.', ',')} per 1 €. Il costo fiscale sarà in euro a questo cambio.`);
  if (rateo > 0) avvisi.push('Il rateo pagato al venditore è reddito di capitale già maturato: si recupera sulla prossima cedola (o in vendita) e riduce la ritenuta.');
  if (strutt === 'BTP Italia' || strutt === 'BTP€i') avvisi.push(`Prezzo quotato in termini reali: paghi prezzo × coefficiente di indicizzazione ${ciAcq.toFixed(5).replace('.', ',')} (data valuta). La rivalutazione pagata in acquisto entra nel costo fiscale e a scadenza può generare una minusvalenza.`);
  if (strutt === 'BOT' || strutt === 'Zero coupon') avvisi.push('Titolo senza cedole: il guadagno è la differenza tra 100 e il prezzo pagato. La parte corrispondente allo scarto di emissione maturato è reddito di capitale, il resto è plus/minus (redditi diversi).');
  if (tq && tq.r && tq.r.ciInfo && tq.r.ciInfo.avviso) avvisi.push(`Coefficiente di indicizzazione dall'Anagrafica: ${tq.r.ciInfo.avviso}.`);

  // Flussi fino a scadenza (motore per struttura): cedole del piano, rivalutazioni, rimborso; imposte senza compensazioni
  let scadenza = null;
  if (strutt && ins.scad && ins.scad > valuta) {
    const unit = qty * ins.nomu / 100 / fx;
    const fl = S.flussi(ins, valuta, ctx, { inflazione: 0, dataAcquisto: valuta });
    const sum = (t) => fl.filter((f) => f.tipo === t).reduce((a, f) => a + f.lordo * unit, 0);
    const cedoleLorde = sum('cedola'), rivalutazioni = sum('rivalutazione'), rimborso = sum('rimborso');
    const scarto = fl.filter((f) => f.tipo === 'rimborso').reduce((a, f) => a + (f.disaggio || 0) * unit, 0);
    const plus = rimborso - scarto - ctv - comm;
    const tasse = Math.max(0, cedoleLorde - rateo) * ins.aliq + rivalutazioni * ins.aliq + scarto * ins.aliq + Math.max(0, plus) * ins.aliq;
    const info = quote || (await stfiInfo(ins.isinq));
    scadenza = { data: ins.scad, anni: Math.max(0, (ins.scad - valuta) / (365 * DAY)), cedoleLorde, rivalutazioni, rimborso, scarto, plus, tasse,
      nettoTotale: cedoleLorde + rivalutazioni + rimborso - tasse - totale, stima: fl.some((f) => f.stima), struttura: strutt,
      ytm: info && (info.ytmLordo != null || info.ytmNetto != null) ? { lordo: info.ytmLordo, netto: info.ytmNetto, fonte: 'Simple Tools for Investors' } : null };
  }
  const base = { ins, valuta, clean: px.prezzo, comm: comm / (qty * ins.nomu) * 100, aliq: ins.aliq, ctx };
  const rendimento = strutt && ins.scad ? ytm(base) : null;
  if (rendimento && (strutt === 'BTP Italia' || strutt === 'BTP€i')) rendimento.conInflazione = ytm({ ...base, inflazione: p.inflazione });
  if (rendimento && ins.put && ins.put > valuta) rendimento.alRimborsoAnticipato = ytm({ ...base, fino: ins.put });
  if (rendimento && strutt === 'BOT') rendimento.bot = S.rendimentiBot(px.prezzo, valuta, ins.scad);
  const deltaCls = { [ins.cls]: ctv + rateo };
  return {
    tipo: 'acquisto', rendimento, nuovo, strumento: { tk: ins.tk, nome: ins.nome, isin: ins.isin, tipo: ins.tipo, cls: ins.cls, quot: ins.quot, val: ins.val, aliq: ins.aliq, nat: ins.nat },
    prezzo: px.prezzo, fonte: px.fonte, ora: px.ora, cambio: fx, ci: ciAcq, struttura: strutt, quantita: qty, lotto: lot, controvalore: ctv, commissione: comm, tobin, tobinAliq: tRate, rateo, totale,
    dataValuta: valuta, pmcPrima: ins.pos.qty ? ins.pos.cost / ins.pos.qty * ins.div : null, pmcDopo: costDopo / qtyDopo * ins.div,
    quantitaDopo: qtyDopo, pesoPrima: summary.kpi.patrimonio ? (summary.posizioni.find((x) => x.tk === ins.tk) || { mkt: 0 }).mkt / summary.kpi.patrimonio : 0,
    pesoDopo: ((summary.posizioni.find((x) => x.tk === ins.tk) || { mkt: 0 }).mkt + ctv + rateo) / (summary.kpi.patrimonio - comm - tobin),
    target: ins.tgt ?? null, liquiditaDopo: liq - totale, allocazione: allocation(summary, deltaCls, -totale, comm + tobin), scadenza, avvisi,
  };
}

async function simulateSell(model, summary, req) {
  const p = model.params;
  const ins = model.instruments.find((i) => i.tk === req.tk);
  if (!ins || !(ins.pos.qty > 0)) throw new Error('Puoi simulare la vendita solo di uno strumento che possiedi.');
  const row = summary.posizioni.find((x) => x.tk === ins.tk);
  const qty = Math.min(ins.pos.qty, req.quantita ? Number(req.quantita) : ins.pos.qty);
  if (!(qty > 0)) throw new Error('Quantità non valida.');
  const prezzo = req.prezzo ? Number(req.prezzo) : row.prezzo;
  const fx = row.fx || 1;
  const k = (row.ci || 1) / fx / ins.div;
  const comm = req.commissione != null && req.commissione !== '' ? Number(req.commissione) : (ins.csell != null ? ins.csell : p.commStd);
  const quota = qty / ins.pos.qty;
  const ctv = qty * prezzo * k;
  const rateo = row.rateo * quota;
  const costo = ins.pos.cost * quota;
  const scarto = (row.scarto || 0) * quota; // scarto di emissione maturato: reddito di capitale, escluso dalla plus
  const plus = ctv - comm - costo - scarto;
  const zainetto = summary.kpi.zainetto;
  const capitale = ins.nat === 'Capitale';
  const plc = !capitale && plus > 0 ? plus * ins.aliq / p.aliqOrd : 0;
  const usate = Math.min(plc, zainetto);
  const impPlus = plus <= 0 ? 0 : capitale ? plus * ins.aliq : (plc - usate) * p.aliqOrd;
  const impRateo = Math.max(0, rateo - (row.rateoNonRecuperato || 0) * quota) * ins.aliq + scarto * ins.aliq;
  const nuovaMinus = plus < 0 ? -plus * ins.aliq / p.aliqOrd : 0;
  const incasso = ctv + rateo - comm - impPlus - impRateo;
  const avvisi = [];
  if (ins.prem > 0) avvisi.push('Vendendo prima della scadenza perdi il premio fedeltà su questa quantità.');
  if (capitale && plus > 0) avvisi.push('Guadagno da redditi di capitale (ETF/fondi): tassato per intero, le minusvalenze non si possono usare.');
  if (capitale && plus < 0) avvisi.push('La perdita su ETF/fondi genera una minusvalenza utilizzabile contro future plusvalenze da redditi diversi.');
  if (!capitale && ins.aliq < p.aliqOrd && plus > 0) avvisi.push('Titolo di Stato: la plusvalenza conta per il 48,08% nella compensazione con le minusvalenze.');
  const deltaCls = { [ins.cls]: -(ctv + rateo) };
  return {
    tipo: 'vendita', strumento: { tk: ins.tk, nome: ins.nome, isin: ins.isin, tipo: ins.tipo, cls: ins.cls, quot: ins.quot, aliq: ins.aliq, nat: ins.nat },
    prezzo, fonte: req.prezzo ? 'inserito da te' : row.fonte, quantita: qty, quantitaRestante: ins.pos.qty - qty, controvalore: ctv, rateo, scarto, ci: row.ci, commissione: comm,
    costoFiscale: costo, plus, plusCompensabile: plc, minusUsate: usate, impostaPlus: impPlus, impostaRateo: impRateo, imposte: impPlus + impRateo,
    risparmio: usate * p.aliqOrd, nuovaMinus, zainettoDopo: zainetto - usate + nuovaMinus, incasso, guadagnoNetto: incasso - costo,
    premioPerso: row.premio * quota, pareggio: (costo + comm + scarto) / qty * ins.div / ((row.ci || 1) / fx),
    allocazione: allocation(summary, deltaCls, incasso, comm + impPlus + impRateo), avvisi,
  };
}

module.exports = { simulateBuy, simulateSell, ISIN_RE, tobinRate };
