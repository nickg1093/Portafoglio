// Prova le fonti di dati (Borsa Italiana, Simple Tools for Investors, Yahoo) sugli ISIN indicati. Uso:
//   node tools/prova-fonti.js IT0005594483 IE00BK5BQT80 ...      (senza ISIN usa un elenco di prova)
//   node tools/prova-fonti.js --debug IT0005594483               (salva anche i testi letti in fonti-debug.txt)
// Legge solo pagine pubbliche e non usa alcun dato personale.
'use strict';
const fs = require('fs');
const P = require('../lib/prices');
const args = process.argv.slice(2);
const debug = args.includes('--debug');
const isins = args.filter((a) => /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/i.test(a)).map((a) => a.toUpperCase());
const elenco = isins.length ? isins : ['IT0005532723', 'IT0005565400', 'IT0005594483', 'BE0000351602', 'IT0005525552', 'IE00B4L5Y983', 'IT0003132476', 'JE00BN2CJ301', 'IE00BK5BQT80'];
const d = (x) => (x instanceof Date ? x.toISOString().slice(0, 10) : '-');
(async () => {
  const log = [];
  for (const isin of elenco) {
    const q = await P.infoIsin(isin);
    console.log(`\n${isin}  ${q.nome || '(nome non trovato)'}`);
    console.log(`  prezzo ${q.prezzo ?? '-'} · ${q.fonte || '-'}${q.etichettaPrezzo ? ' (' + q.etichettaPrezzo + ')' : ''} · prec. ${q.chiusuraPrec ? q.chiusuraPrec.toFixed(4) : '-'} · ${q.valuta || '-'}`);
    if (q.tipo === 'Certificato') console.log(`  certificato: ${q.acepi || '-'} · sottostante ${q.sottostante || '-'} · strike ${q.strike ?? '-'} · scadenza ${d(q.scadenza)}`);
    console.log(`  tipo ${q.tipo || '-'}${q.struttura ? ' / ' + q.struttura : ''} · emittente ${q.emittente || '-'} · lotto ${q.lotto ?? '-'} · TER ${q.ter != null ? (q.ter * 100).toFixed(2) + '%' : '-'}`);
    if (q.quot === '% nominale') {
      console.log(`  cedola ${q.cedola != null ? (q.cedola * 100).toFixed(3) + '%' : '-'} × ${q.frequenza ?? '-'}/anno · godimento ${d(q.godimento)} · scadenza ${d(q.scadenza)}`);
      console.log(`  rend. Borsa Italiana ${q.rendLordoBI ?? '-'} / ${q.rendNettoBI ?? '-'} · STFI ${q.stfi ? (q.stfi.ytmLordo ?? '-') + ' / ' + (q.stfi.ytmNetto ?? '-') + (q.stfi.reale ? ' (reale)' : '') : 'non presente'}`);
    }
    console.log(`  fonti: ${(q.fonti || []).join(', ') || 'nessuna'}${q.erroreBI ? ' · Borsa Italiana: ' + q.erroreBI : ''}`);
    if (debug && q.url) {
      const r = await fetch(q.url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'it-IT' } });
      const tok = P._test.biTokens(await r.text());
      log.push(`===== ${isin} ${q.url}\n` + tok.slice(0, 600).join('\n'));
    }
  }
  if (debug) { fs.writeFileSync('fonti-debug.txt', log.join('\n\n')); console.log('\nTesti salvati in fonti-debug.txt'); }
})();
