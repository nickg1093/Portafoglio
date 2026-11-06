// Serie FOI senza tabacchi ufficiali (ISTAT / Gazzetta Ufficiale) usate nei test
'use strict';
const { makeSerie } = require('../lib/indici');
function foi() {
  const s = makeSerie('FOI');
  const y24 = [119.3, 119.3, 119.4, 119.3, 119.5, 119.5, 120.0, 120.1, 120.0, 120.1, 120.1, 120.2];
  const y25 = [120.9, 121.1, 121.4, 121.3, 121.2, 121.3, 121.8, 121.8, 121.7, 121.4, 121.3, 121.5];
  const y26 = [100.4, 100.9, 101.5, 102.5, 102.8, 102.8, 103.1, 103.7, 104.3];
  y24.forEach((v, i) => (s.valori[`2024-${String(i + 1).padStart(2, '0')}`] = { v, base: 2015 }));
  y25.forEach((v, i) => (s.valori[`2025-${String(i + 1).padStart(2, '0')}`] = { v, base: 2015 }));
  y26.forEach((v, i) => (s.valori[`2026-${String(i + 1).padStart(2, '0')}`] = { v, base: 2025 }));
  s.raccordi[2015] = { coeff: 1.214, verso: 2025 };
  return s;
}
module.exports = { foi };
