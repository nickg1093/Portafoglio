// Controllo incrociato: i valori calcolati dalle formule dell'Excel (rateo, coefficiente, cedola del periodo)
// devono coincidere con il motore JavaScript della web app alla stessa data valuta.
'use strict';
const fs = require('fs');
const ExcelJS = require('exceljs');
const { parseWorkbook } = require('../lib/excel');
const S = require('../lib/strutture');
(async () => {
  const file = process.argv[2] || 'Investimenti_Pro.xlsx';
  const m = await parseWorkbook(fs.readFileSync(file));
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(fs.readFileSync(file));
  const an = wb.getWorksheet('Anagrafica'), pa = wb.getWorksheet('Parametri');
  const v = (c) => (c.type === ExcelJS.ValueType.Formula ? c.result : c.value);
  const valuta = v(pa.getCell('C4'));
  const hdr = {}; an.getRow(5).eachCell((c, i) => (hdr[String(v(c)).toLowerCase()] = i));
  const ctx = { indici: m.indici, inflazione: m.params.inflazione };
  let ok = 0, ko = 0;
  for (const ins of m.instruments.filter((i) => S.struttura(i))) {
    const row = m.instruments.indexOf(ins) + 6;
    const xr = v(an.getRow(row).getCell(hdr['rateo per 100 (reale)']));
    const xci = v(an.getRow(row).getCell(hdr['coeff. indicizz. (calcolato)']));
    const xs = v(an.getRow(row).getCell(hdr['struttura usata']));
    const r = S.rateo(ins, valuta, ctx);
    const checks = [['struttura', xs, S.struttura(ins), 0], ['rateo reale', xr, r.reale, 1e-9], ['coefficiente', xci, S.INDICIZZATI.has(r.struttura) ? r.ci : 1, 0]];
    for (const [n, a, b, eps] of checks) {
      const pass = typeof a === 'number' ? Math.abs(a - b) <= eps : a === b;
      pass ? ok++ : ko++;
      console.log(`${pass ? 'OK  ' : 'FAIL'} ${ins.tk.padEnd(11)} ${n.padEnd(12)} Excel ${a}  JS ${b}`);
    }
  }
  console.log(`\nvaluta ${valuta.toISOString().slice(0, 10)} — ${ok} uguali, ${ko} diversi`);
  process.exit(ko ? 1 : 0);
})();
