// Test del motore titoli contro valori UFFICIALI pubblicati (MEF / Borsa Italiana / Banca d'Italia).
'use strict';
const assert = require('assert');
const { utc, addBusinessDays, easter, addMonths, nextBusinessDay } = require('../lib/date');
const { numeroIndice, coefficiente, parseIstatRivalutazioni } = require('../lib/indici');
const S = require('../lib/strutture');
const { foi } = require('./fixtures');
const D = (s) => { const [y, m, d] = s.split('-').map(Number); return utc(y, m - 1, d); };
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} ≠ ${b}`);
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const ctx = { indici: { FOI: foi() }, inflazione: 0.02 };

t('Pasqua e calendario TARGET', () => {
  assert.equal(+easter(2026), +D('2026-04-05')); assert.equal(+easter(2027), +D('2027-03-28'));
  assert.equal(+addBusinessDays(D('2026-12-23'), 2), +D('2026-12-28'));   // 24 lav., 25-26 festivi/sabato
  assert.equal(+addBusinessDays(D('2026-04-02'), 2), +D('2026-04-08'));   // Venerdì Santo e Pasquetta
  assert.equal(+addBusinessDays(D('2026-11-05'), 2), +D('2026-11-09'));
  assert.equal(+nextBusinessDay(D('2026-11-14')), +D('2026-11-16'));      // cedola di sabato pagata lunedì
});
t('Somma mesi senza sforare il mese', () => {
  assert.equal(+addMonths(D('2027-03-31'), -1), +D('2027-02-28'));
  assert.equal(+addMonths(D('2026-08-31'), -6, true), +D('2026-02-28'));
  assert.equal(+addMonths(D('2026-02-28'), 6, true), +D('2026-08-31'));
});
t('Numero indice FOI: BTP Italia mag-2026, NI 21/11/2024 = 120,03333 e 21/05/2024 = 119,36452 (MEF)', () => {
  assert.equal(numeroIndice(ctx.indici.FOI, D('2024-11-21')).ni, 120.03333);
  assert.equal(numeroIndice(ctx.indici.FOI, D('2024-05-21')).ni, 119.36452);
});
t('Cambio base FOI 2015→2025: BTP Italia mar-2028, CI 14/09/2026 = 1,02709 e NI = 102,93 (MEF)', () => {
  const r = coefficiente(ctx.indici.FOI, D('2026-09-14'), D('2026-03-14'));
  assert.equal(r.ci, 1.02709); assert.equal(r.ni, 102.93);
});
t('BTP Italia nov-2028: CI 22/11/2026 = 1,02777, NI = 104,12, cedola 0,8222% (MEF)', () => {
  const ins = { quot: '% nominale', strutt: 'BTP Italia', scad: D('2028-11-22'), emis: D('2022-11-22'), frq: 2, cpn: 0.016 };
  const f = S.flussi(ins, D('2026-11-02'), ctx);
  const ced = f.find((x) => x.tipo === 'cedola'), riv = f.find((x) => x.tipo === 'rivalutazione');
  assert.equal(ced.ci, 1.02777); near(ced.lordo, 0.822216, 1e-9, 'cedola'); near(riv.lordo, 2.777, 1e-9, 'rivalutazione');
  assert.equal(ced.stima, false); assert.equal(+ced.pagamento, +D('2026-11-23')); // 22/11/2026 è domenica
});
t('BTP Italia mar-2028: cedola 14/09/2026 su 15.000 nominali = 560,41 € (movimento reale)', () => {
  const ins = { quot: '% nominale', strutt: 'BTP Italia', scad: D('2028-03-14'), emis: D('2023-03-14'), frq: 2, cpn: 0.02 };
  const f = S.flussi(ins, D('2026-09-01'), ctx).filter((x) => +x.data === +D('2026-09-14'));
  near(f.reduce((s, x) => s + x.lordo, 0) * 150, 560.41, 0.005, 'importo');
});
t('BTP Italia mar-2028: cedole storiche 14/09/2025 = 278,62 € e 14/03/2026 = 168,03 € (a cavallo del cambio base)', () => {
  const ins = { quot: '% nominale', strutt: 'BTP Italia', scad: D('2028-03-14'), emis: D('2023-03-14'), frq: 2, cpn: 0.02 };
  const tot = (v, d) => S.flussi(ins, D(v), ctx).filter((x) => +x.data === +D(d)).reduce((s, x) => s + x.lordo, 0) * 150;
  near(tot('2025-09-01', '2025-09-14'), 278.62, 0.005, 'settembre 2025');
  near(tot('2026-03-01', '2026-03-14'), 168.03, 0.005, 'marzo 2026');
});
t('BTP Italia mar-2028: rateo reale a valuta 09/11/2026 = 0,30939 (Borsa Italiana) e CI di negoziazione', () => {
  const ins = { quot: '% nominale', strutt: 'BTP Italia', scad: D('2028-03-14'), emis: D('2023-03-14'), frq: 2, cpn: 0.02 };
  const r = S.rateo(ins, D('2026-11-09'), ctx);
  near(r.reale, 0.30939, 5e-6, 'rateo reale'); assert.equal(r.giorni, 56); assert.equal(r.giorniPeriodo, 181);
  // NI 09/11/2026 = Ago + 8/30 (Set - Ago) = 103,86; base 14/09/2026 = 102,93
  assert.equal(r.ciInfo.ni, 103.86); assert.equal(r.ci, 1.00904);
});
t('BTP Italia: cedola futura stimata quando il FOI non è ancora pubblicato', () => {
  const ins = { quot: '% nominale', strutt: 'BTP Italia', scad: D('2028-03-14'), emis: D('2023-03-14'), frq: 2, cpn: 0.02 };
  const f = S.flussi(ins, D('2026-11-09'), ctx, { inflazione: 0.02 });
  const c = f.find((x) => x.tipo === 'cedola');
  assert.equal(+c.data, +D('2027-03-14')); assert.equal(c.stima, true); assert.ok(c.ci > 1.01 && c.ci < 1.03);
});
t('BTP Valore ott-2028 step-up 4,10% → 4,50%: cedole e rateo', () => {
  const ins = { quot: '% nominale', strutt: 'Step-up', scad: D('2028-10-10'), emis: D('2023-10-10'), frq: 4, cpn: 0.045, prem: 0.005,
    piano: [{ dal: D('2023-10-10'), al: D('2026-10-10'), tasso: 0.041 }, { dal: D('2026-10-10'), al: null, tasso: 0.045 }] };
  const f = S.flussi(ins, D('2026-07-01'), ctx, { includePremio: true });
  near(f[1].lordo, 1.025, 1e-12, 'cedola 10/10/2026 al 4,10%'); near(f[2].lordo, 1.125, 1e-12, 'cedola 10/01/2027 al 4,50%');
  assert.equal(f.filter((x) => x.tipo === 'cedola').length, 10); near(f.find((x) => x.tipo === 'premio').lordo, 0.5, 1e-12, 'premio');
  const r = S.rateo(ins, D('2026-11-09'), ctx);
  near(r.rateo, 1.125 * 30 / 92, 1e-12, 'rateo ACT/ACT'); assert.equal(r.tasso, 0.045);
});
t('BTP Valore mag-2030: 14/05/2027 ultima cedola al 3,35%, poi 3,90%', () => {
  const ins = { quot: '% nominale', strutt: 'Step-up', scad: D('2030-05-14'), emis: D('2024-05-14'), frq: 4, cpn: 0.0335,
    piano: [{ dal: D('2024-05-14'), al: D('2027-05-14'), tasso: 0.0335 }, { dal: D('2027-05-14'), al: null, tasso: 0.039 }] };
  const f = S.flussi(ins, D('2027-04-01'), ctx);
  near(f[0].lordo, 0.8375, 1e-12, '14/05/2027'); near(f[1].lordo, 0.975, 1e-12, '14/08/2027');
});
t('BTP Più feb-2033: 2,85% anni 1-4, 3,70% anni 5-8, rimborso anticipato alla pari il 25/02/2029', () => {
  const ins = { quot: '% nominale', strutt: 'Step-up', scad: D('2033-02-25'), emis: D('2025-02-25'), frq: 4, cpn: 0.0285, put: D('2029-02-25'),
    piano: [{ dal: D('2025-02-25'), al: D('2029-02-25'), tasso: 0.0285 }, { dal: D('2029-02-25'), al: null, tasso: 0.037 }] };
  const tutti = S.flussi(ins, D('2026-11-10'), ctx);
  const c29 = tutti.find((x) => +x.data === +D('2029-02-25')), c29b = tutti.find((x) => +x.data === +D('2029-05-25'));
  near(c29.lordo, 0.7125, 1e-12, 'ultima cedola al 2,85%'); near(c29b.lordo, 0.925, 1e-12, 'prima cedola al 3,70%');
  const put = S.flussi(ins, D('2026-11-10'), ctx, { fino: ins.put });
  const last = put[put.length - 1];
  assert.equal(last.tipo, 'rimborso'); assert.equal(+last.data, +D('2029-02-25')); assert.equal(last.anticipato, true);
  assert.equal(put.filter((x) => x.tipo === 'cedola').length, 10); // mag-26 → feb-29 dopo la valuta: 25/11/26 ... 25/02/29
  const Y = require('../lib/yield').ytm, y = Y({ ins, valuta: D('2026-11-10'), clean: 100, aliq: 0.125, ctx, fino: ins.put });
  assert.ok(Y({ ins, valuta: D('2026-11-10'), clean: 100, aliq: 0.125, ctx }).lordo > y.lordo, 'a scadenza rende di più (step-up)');
  near(y.lordo, Math.pow(1 + 0.0285 / 4, 4) - 1, 2e-4, 'a 100 il rendimento è il tasso composto trimestralmente');
});
t('Zero coupon e BOT: nessun rateo; rendimento BOT ACT/360 e composto', () => {
  const z = { quot: '% nominale', strutt: 'Zero coupon', scad: D('2027-10-22'), frq: 1, cpn: 0, pEmis: 100.098 };
  assert.equal(S.rateo(z, D('2026-11-09'), ctx).rateo, 0);
  const f = S.flussi(z, D('2026-11-09'), ctx); assert.equal(f.length, 1); assert.equal(f[0].disaggio, 0); // emesso sopra la pari
  const b = S.rendimentiBot(98, D('2026-11-09'), D('2027-05-10'));
  near(b.semplice, (100 / 98 - 1) * 360 / 182, 1e-12, 'semplice'); near(b.composto, Math.pow(100 / 98, 365 / 182) - 1, 1e-12, 'composto');
});
t('Scarto di emissione: maturato pro rata temporis', () => {
  const c = { quot: '% nominale', strutt: 'Zero coupon', emis: D('2026-01-01'), scad: D('2027-01-01'), pEmis: 97 };
  near(S.disaggioMaturato(c, D('2026-07-02'), D('2027-01-01')), 3 * 183 / 365, 1e-12, 'disaggio');
});
t('CCTeu: rateo ACT/360', () => {
  const c = { quot: '% nominale', strutt: 'CCTeu', scad: D('2030-04-15'), frq: 2, cpn: 0.0312 };
  const r = S.rateo(c, D('2026-11-09'), ctx);
  near(r.rateo, 3.12 * 25 / 360, 1e-12, 'rateo'); assert.equal(r.convenzione, 'ACT/360');
});
t('Struttura dedotta dal nome quando non indicata', () => {
  assert.equal(S.struttura({ quot: '% nominale', nome: 'BTP Italia 14/03/2028' }), 'BTP Italia');
  assert.equal(S.struttura({ quot: '% nominale', nome: 'BOT 12m', scad: D('2027-01-01') }), 'BOT');
  assert.equal(S.struttura({ quot: '% nominale', nome: 'OLO 0% 2027', cpn: 0, frq: 1 }), 'Zero coupon');
  assert.equal(S.struttura({ quot: 'Unità', nome: 'ETF' }), null);
});
t('Pagina ISTAT rivalutazioni: lettura ultimo indice', () => {
  const h = '<p>Periodo di riferimento: SETTEMBRE 2026 (aggiornamento mensile)</p><table><tr><td>Indice generale FOI (base di riferimento 2025=100)*</td><td>+104,3</td></tr></table>';
  assert.deepEqual(parseIstatRivalutazioni(h), { key: '2026-09', v: 104.3, base: 2025 });
  assert.equal(parseIstatRivalutazioni('<p>nulla</p>'), null);
});
console.log(`\n${n} test superati`);
