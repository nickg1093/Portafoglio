// Legge Investimenti_Pro.xlsx (valori salvati da Excel) e restituisce un modello del portafoglio.
// Lettore: ExcelJS (la libreria "xlsx" su npm è ferma alla 0.18.5, con vulnerabilità note senza correzione su npm).
'use strict';
const ExcelJS = require('exceljs');
const { makeSerie } = require('./indici');
const { monthKey } = require('./date');

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : (v === '' || v == null ? null : (isFinite(+v) ? +v : null)));
const txt = (v) => (v == null ? '' : String(v).trim());
// ExcelJS restituisce le date come mezzanotte UTC del giorno: tengo solo il giorno civile
const D = (v) => (v instanceof Date && !isNaN(v) ? new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate())) : null);

// Valore "salvato" di una cella: per le formule il risultato calcolato da Excel; errori (#N/D...) → null
function plain(v) {
  if (v == null) return null;
  if (v instanceof Date || typeof v !== 'object') return v;
  if (Object.prototype.hasOwnProperty.call(v, 'result')) return plain(v.result);
  if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('');
  if (typeof v.text === 'string') return v.text;
  return null; // { error }, formule senza risultato salvato, altri oggetti
}
// Nota: per le formule si legge cell.result, perché cell.value di ExcelJS scarta i risultati "falsi" (0, testo vuoto)
const cellValue = (c) => (c.type === ExcelJS.ValueType.Formula ? plain(c.result) : plain(c.value));
function cell(ws, addr) {
  if (!ws) return null;
  const c = ws.findCell ? ws.findCell(addr) : null;
  return c ? cellValue(c) : null;
}

// Mappa intestazioni (riga hdrRow) -> lettera colonna
function headerMap(ws, hdrRow) {
  const map = {};
  const row = ws.getRow(hdrRow);
  for (let c = 1; c <= ws.columnCount; c++) {
    const v = cellValue(row.getCell(c));
    if (v != null && v !== '') map[txt(v).toLowerCase()] = ws.getColumn(c).letter;
  }
  return map;
}

function col(map, ...names) {
  for (const n of names) {
    const k = Object.keys(map).find((h) => h.startsWith(n.toLowerCase()));
    if (k) return map[k];
  }
  return null;
}

async function parseWorkbook(buf) {
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(buf); } catch { throw new Error('File Excel non leggibile.'); }
  const wb = { Sheets: new Proxy({}, { get: (_, name) => (typeof name === 'string' ? book.getWorksheet(name) : undefined) }) };
  const need = ['Anagrafica', 'Posizioni', 'Parametri'];
  for (const s of need) if (!wb.Sheets[s]) throw new Error(`Foglio "${s}" non trovato: è il file Investimenti_Pro.xlsx?`);
  const an = wb.Sheets.Anagrafica, po = wb.Sheets.Posizioni, pa = wb.Sheets.Parametri;

  const params = {
    aliqOrd: num(cell(pa, 'C5')) ?? 0.26,
    aliqStato: num(cell(pa, 'C6')) ?? 0.125,
    commStd: num(cell(pa, 'C8')) ?? 5,
    bollo: num(cell(pa, 'C9')) ?? 0.002,
    bolloCC: num(cell(pa, 'C10')) ?? 34.2,
    sogliaCC: num(cell(pa, 'C11')) ?? 5000,
    normativaAl: D(cell(pa, 'C14')),
    inflazione: num(cell(pa, 'C15')) ?? 0.02,
    tobin: [], tipi: {},
  };
  // Tabelle normative dal foglio Parametri (unico punto da aggiornare quando cambiano le leggi)
  for (let r = 15; r <= 60; r++) {
    const b = cell(pa, `B${r}`), c = num(cell(pa, `C${r}`)), dd = txt(cell(pa, `D${r}`));
    if (typeof b === 'number' && b > 2000 && b < 2100 && c != null) params.tobin.push({ anno: b, aliq: c });
    else if (typeof b === 'string' && c != null && /^(Diversi|Capitale)$/.test(dd)) params.tipi[b.trim()] = { aliq: c, nat: dd };
  }
  params.tobin.sort((a, b) => a.anno - b.anno);

  const A = headerMap(an, 5);
  const C = (...n) => col(A, ...n);
  const ac = {
    tk: C('ticker'), isin: C('isin posseduto'), isinq: C('isin di quotazione'), nome: C('nome'), tipo: C('tipo strumento'),
    cls: C('classe'), val: C('valuta'), quot: C('quotazione'), nomu: C('nominale unitario'), code: C('codice borsa'),
    url: C('url'), pman: C('prezzo manuale'), dman: C('data prezzo manuale'), puse: C('prezzo usato'), fx: C('cambio'),
    ci: C('coeff. indicizz. (calcolato)', 'coeff. indicizz.'), cim: C('coeff. indicizz. manuale'), cpn: C('cedola base', 'cedola corrente'),
    frq: C('cedole /anno', 'freq'), scad: C('scadenza'), prem: C('premio fedeltà'), strutt: C('struttura titolo'), emis: C('data godimento'),
    pEmis: C('prezzo di emissione'), put: C('rimborso anticipato'), niBase: C('numero indice base'),
    csell: C('comm. vendita'), cbuy: C('comm. acquisto'), tobin: C('tobin'), tgt: C('target'), aliq: C('aliquota'), nat: C('natura'), ter: C('ter'),
  };
  const P = headerMap(po, 5);
  const pc = {
    tk: col(P, 'ticker'), qty: col(P, 'quantità'), cost: col(P, 'costo di carico'), prov: col(P, 'proventi netti'),
    net: col(P, 'netto se vendo'), tot: col(P, 'risultato totale'), vers: col(P, 'capitale versato'),
    tirn: col(P, 'tir netto'), tirl: col(P, 'tir lordo'), prz: col(P, 'prezzo'),
  };

  const posByTk = {};
  for (let r = 6; r <= 400; r++) {
    const tk = txt(cell(po, `${pc.tk}${r}`));
    if (!tk || tk === 'TOTALE') { if (tk === 'TOTALE') break; continue; }
    posByTk[tk] = {
      qty: num(cell(po, `${pc.qty}${r}`)) || 0,
      cost: num(cell(po, `${pc.cost}${r}`)) || 0,
      prov: num(cell(po, `${pc.prov}${r}`)) || 0,
      flussiNetti: (num(cell(po, `${pc.tot}${r}`)) || 0) - (num(cell(po, `${pc.net}${r}`)) || 0),
      vers: num(cell(po, `${pc.vers}${r}`)) || 0,
      tirn: num(cell(po, `${pc.tirn}${r}`)),
      tirl: num(cell(po, `${pc.tirl}${r}`)),
      prezzoExcel: num(cell(po, `${pc.prz}${r}`)),
    };
  }

  // Piani cedolari (titoli step-up): Ticker | Dal | Al | Tasso
  const piani = {};
  const pcs = wb.Sheets['Piani cedolari'];
  if (pcs) {
    for (let r = 5; r <= 1000; r++) {
      const tk = txt(cell(pcs, `A${r}`)); const t = num(cell(pcs, `D${r}`));
      if (!tk || t == null) continue;
      (piani[tk] = piani[tk] || []).push({ dal: D(cell(pcs, `B${r}`)), al: D(cell(pcs, `C${r}`)), tasso: t });
    }
    for (const l of Object.values(piani)) l.sort((a, b) => (a.dal || 0) - (b.dal || 0));
  }
  // Indici dei prezzi (FOI per BTP Italia, HICP per BTP€i) come pubblicati, con la loro base e i raccordi
  const indici = { FOI: makeSerie('FOI'), HICP: makeSerie('HICP') };
  const ix = wb.Sheets.Indici;
  if (ix) {
    const fattori = { FOI: [], HICP: [] };
    for (let r = 6; r <= 20; r++) {
      const n = txt(cell(ix, `J${r}`)).toUpperCase(); const b = num(cell(ix, `K${r}`)); const f = num(cell(ix, `L${r}`));
      if (fattori[n] && b && f) fattori[n].push({ base: b, f });
    }
    // fattore cumulato verso la base più recente → raccordi successivi base → base
    for (const [n, list] of Object.entries(fattori)) {
      list.sort((a, b) => a.base - b.base);
      for (let i = 0; i < list.length - 1; i++) indici[n].raccordi[list[i].base] = { coeff: list[i].f / list[i + 1].f, verso: list[i + 1].base };
    }
    for (let r = 6; r <= 1000; r++) {
      const m = D(cell(ix, `A${r}`)); if (!m) continue;
      const key = monthKey(m.getUTCFullYear(), m.getUTCMonth());
      const f = num(cell(ix, `B${r}`)), fb = num(cell(ix, `C${r}`)), h = num(cell(ix, `D${r}`)), hb = num(cell(ix, `E${r}`));
      if (f != null && fb) { indici.FOI.valori[key] = { v: f, base: fb }; indici.FOI.fonte[key] = 'Excel'; }
      if (h != null && hb) { indici.HICP.valori[key] = { v: h, base: hb }; indici.HICP.fonte[key] = 'Excel'; }
    }
  }

  const instruments = [];
  for (let r = 6; r <= 400; r++) {
    const tk = txt(cell(an, `${ac.tk}${r}`));
    if (!tk) continue;
    const g = (k) => (ac[k] ? cell(an, `${ac[k]}${r}`) : null);
    const quot = txt(g('quot')) || 'Unità';
    const tipo = txt(g('tipo'));
    const nat = txt(g('nat')) || (['ETF', 'Fondo'].includes(tipo) ? 'Capitale' : 'Diversi');
    instruments.push({
      tk, isin: txt(g('isin')), isinq: txt(g('isinq')) || txt(g('isin')), nome: txt(g('nome')), tipo,
      cls: txt(g('cls')), val: txt(g('val')) || 'EUR', quot, div: quot === '% nominale' ? 100 : 1,
      nomu: num(g('nomu')) || 1, code: txt(g('code')), url: txt(g('url')),
      pman: num(g('pman')), dman: D(g('dman')),
      prezzoExcel: num(g('puse')), fxExcel: num(g('fx')) || 1, ci: num(g('cim')) || num(g('ci')) || 1, ciManuale: num(g('cim')),
      cpn: num(g('cpn')) || 0, frq: num(g('frq')) || 0, scad: D(g('scad')),
      strutt: txt(g('strutt')), emis: D(g('emis')), pEmis: num(g('pEmis')), put: D(g('put')), niBase: num(g('niBase')), piano: piani[tk] || [],
      prem: num(g('prem')) || 0, csell: num(g('csell')), cbuy: num(g('cbuy')), tobinFlag: txt(g('tobin')) === 'Sì', tgt: num(g('tgt')),
      aliq: num(g('aliq')) ?? params.aliqOrd, nat, ter: num(g('ter')) || 0,
      pos: posByTk[tk] || { qty: 0, cost: 0, prov: 0, flussiNetti: 0, vers: 0 },
    });
  }

  // Liquidità e target (Allocazione)
  const al = wb.Sheets.Allocazione;
  const liquidita = [];
  const targets = {};
  if (al) {
    for (let r = 5; r <= 9; r++) {
      const n = txt(cell(al, `B${r}`)); const v = num(cell(al, `C${r}`));
      if (n) liquidita.push({ nome: n, saldo: v || 0 });
    }
    for (let r = 15; r <= 19; r++) {
      const n = txt(cell(al, `B${r}`)); const t = num(cell(al, `E${r}`));
      if (n) targets[n.charAt(0)] = { nome: n, target: t || 0 };
    }
  }
  // Zainetto
  const z = wb.Sheets.Zainetto;
  const zainetto = [];
  if (z) {
    for (let r = 6; r <= 14; r++) {
      const y = num(cell(z, `A${r}`)); const scad = num(cell(z, `B${r}`)); const res = num(cell(z, `I${r}`));
      if (y && res && res > 0.005) zainetto.push({ origine: y, scadenza: scad, residuo: res });
    }
  }
  // Calendario
  const ca = wb.Sheets.Calendario;
  const calendario = [];
  if (ca) {
    for (let r = 5; r <= 400; r++) {
      const d = cell(ca, `A${r}`); const tk = txt(cell(ca, `B${r}`));
      if (!(d instanceof Date) || !tk) continue;
      calendario.push({ data: D(d), tk, evento: txt(cell(ca, `C${r}`)), pct: num(cell(ca, `D${r}`)) || 0 });
    }
  }
  // Movimenti (valori calcolati salvati da Excel)
  const mvs = wb.Sheets.Movimenti;
  const movimenti = [];
  if (mvs) {
    const M = headerMap(mvs, 5);
    const mc = {
      data: col(M, 'data'), tk: col(M, 'ticker'), op: col(M, 'operazione'), qty: col(M, 'quantità ('), prz: col(M, 'prezzo ('),
      imp: col(M, 'importo'), rat: col(M, 'rateo'), comm: col(M, 'commissioni usate'), tob: col(M, 'tobin usata'),
      tax: col(M, 'imposte usate'), pl: col(M, 'p/l realizzato'), fl: col(M, 'flusso lordo'), fn: col(M, 'flusso netto'),
      ctv: col(M, 'controvalore'), note: col(M, 'note'), cls: col(M, 'classe'), ciu: col(M, 'coeff. indicizz. usato'),
      scar: col(M, 'scarto di emissione'),
    };
    const g = (k, r) => (mc[k] ? cell(mvs, `${mc[k]}${r}`) : null);
    for (let r = 6; r <= 5000; r++) {
      const d = g('data', r);
      if (!(d instanceof Date)) { if (d == null && g('op', r) == null) { if (r > 6 && g('data', r + 1) == null) break; } continue; }
      movimenti.push({
        data: D(d), tk: txt(g('tk', r)), op: txt(g('op', r)), qty: num(g('qty', r)), prezzo: num(g('prz', r)), importo: num(g('imp', r)),
        rateo: num(g('rat', r)), controvalore: num(g('ctv', r)), commissioni: num(g('comm', r)), tobin: num(g('tob', r)),
        imposte: num(g('tax', r)), plRealizzato: num(g('pl', r)), flussoLordo: num(g('fl', r)), flussoNetto: num(g('fn', r)),
        note: txt(g('note', r)), cls: txt(g('cls', r)), ci: num(g('ciu', r)), scarto: num(g('scar', r)),
      });
    }
  }
  // Report annuale
  const ra = wb.Sheets['Report annuale'];
  const report = [];
  if (ra) {
    const R = headerMap(ra, 4);
    const keys = { acquisti: 'acquisti', vendite: 'vendite', dividendi: 'dividendi', cedole: 'cedole', ritenute: 'ritenute', proventiNetti: 'proventi netti',
      plus: 'plus realizzate', minus: 'minus realizzate', impVendite: 'imposte su vendite', spese: 'commissioni', tobin: 'tobin', bollo: 'bollo' };
    for (let r = 5; r <= 30; r++) {
      const y = num(cell(ra, `A${r}`)); if (!y) continue;
      const row = { anno: y };
      for (const [k, h] of Object.entries(keys)) { const c = col(R, h); row[k] = c ? num(cell(ra, `${c}${r}`)) || 0 : 0; }
      if (Object.entries(row).some(([k, v]) => k !== 'anno' && Math.abs(v) > 0.005)) report.push(row);
    }
  }
  // Posizioni chiuse
  const ar = wb.Sheets['Archivio chiusi'];
  const chiusi = [];
  if (ar) {
    for (let r = 5; r <= 300; r++) {
      const n = txt(cell(ar, `A${r}`)); if (!n || n === 'Totale') continue;
      chiusi.push({ nome: n, isin: txt(cell(ar, `B${r}`)), apertura: D(cell(ar, `C${r}`)), chiusura: D(cell(ar, `D${r}`)),
        investito: num(cell(ar, `E${r}`)) || 0, incassato: num(cell(ar, `F${r}`)) || 0, risultato: num(cell(ar, `G${r}`)) || 0, tir: num(cell(ar, `I${r}`)) });
    }
  }
  return { params, instruments, liquidita, targets, zainetto, calendario, movimenti, report, chiusi, indici, letto: new Date() };
}

module.exports = { parseWorkbook };
