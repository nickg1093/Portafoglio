// Genera il calendario dei flussi futuri con lo stesso motore della web app (usato da build2.py per l'Excel).
// Input JSON su stdin: { valuta, inflazione, foi: [[ 'AAAA-MM', valore, base ], ...], raccordi: [[base, coeff, verso]],
//                        strumenti: [{ tk, nome, quot, strutt, scad, emis, frq, cpn, prem, pEmis, put, piano: [[dal, al, tasso]] }] }
'use strict';
const { makeSerie } = require('../lib/indici');
const S = require('../lib/strutture');
const P = (s) => (s ? new Date(s + 'T00:00:00Z') : null);
let raw = '';
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
  const inp = JSON.parse(raw);
  const foi = makeSerie('FOI');
  for (const [k, v, b] of inp.foi) foi.valori[k] = { v, base: b };
  for (const [b, c, verso] of inp.raccordi) foi.raccordi[b] = { coeff: c, verso };
  const ctx = { indici: { FOI: foi }, inflazione: inp.inflazione };
  const valuta = P(inp.valuta);
  const out = [];
  for (const x of inp.strumenti) {
    const ins = { ...x, scad: P(x.scad), emis: P(x.emis), put: P(x.put), piano: (x.piano || []).map(([d, a, t]) => ({ dal: P(d), al: P(a), tasso: t })) };
    for (const f of S.flussi(ins, valuta, ctx, { includePremio: true, inflazione: inp.inflazione })) {
      out.push({ data: f.pagamento.toISOString().slice(0, 10), maturazione: f.data.toISOString().slice(0, 10), tk: x.tk, tipo: f.tipo,
        pct: f.lordo / 100, ci: f.ci || null, tasso: f.tasso || null, stima: !!f.stima, disaggio: f.disaggio || 0 });
    }
  }
  process.stdout.write(JSON.stringify(out));
});
