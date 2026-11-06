// Uso: npm test -- percorso/Investimenti_Pro.xlsx  (prezzi simulati da test/mock.js)
const fs = require('fs');
const { parseWorkbook } = require('../lib/excel');
const { compute } = require('../lib/calc');
(async () => {
  const d = await compute(await parseWorkbook(fs.readFileSync(process.argv[2] || 'Investimenti_Pro.xlsx')));
  for (const p of d.posizioni) console.log(p.tk.padEnd(11), String(p.prezzo).padEnd(9), p.fonte.padEnd(28), 'valore', p.mkt.toFixed(2), 'rateo', p.rateo.toFixed(2), 'netto', p.netto.toFixed(2));
  console.log(d.kpi);
})();
