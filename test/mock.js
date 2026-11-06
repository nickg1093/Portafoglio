// Simula le fonti di dati per i test offline (struttura delle pagine come Borsa Italiana e Simple Tools for Investors)
'use strict';

const yahoo = { 'SWDA.MI': [128.10, 127.57], 'EIMI.MI': [43.50, 43.31], 'ENI.MI': [25.115, 25.36], 'ENEL.MI': [9.80, 9.767], 'WGLD.MI': [365.2, 364], 'XEON.MI': [150.73, 150.7175], 'VWCE.MI': [142.30, 141.80], 'AAPL': [230.1, 228.0] };

const it = (x, d = 2) => x.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: 5 });
function biHtml({ titolo, prezzo, varPct, campi }) {
  const righe = Object.entries(campi).map(([k, v]) => `<tr><td><span class="t-text">${k}</span></td><td><span class="t-text -right">${v}</span></td></tr>`).join('');
  return `<html><head><script>var x = "<td>Prezzo</td>";</script></head><body>
    <div class="l-header"><span class="t-text">FTSE MIB</span><span>45.120,30</span><span>+0,55%</span></div>
    <h1 class="t-text">${titolo}</h1>
    ${prezzo != null ? `<div class="summary"><strong class="t-text -black">${it(prezzo)}</strong><span class="-green">${varPct >= 0 ? '+' : ''}${it(varPct)}%</span></div>` : ''}
    <div><span>Fase:</span><strong>Continuous</strong><span>Ultimo Contratto:</span><strong>06/11/26 17.35.10</strong></div>
    <table>${righe}</table></body></html>`;
}
const BI = {
  IE00B4L5Y983: ['etf', { titolo: 'Ishares Core Msci World', prezzo: 128.10, varPct: 0.42, campi: { 'Codice Isin': 'IE00B4L5Y983', 'Codice Alfanumerico': 'SWDA', 'Commissioni totali annue': '0,20%', 'Valuta di Denominazione': 'USD', Emittente: 'ISHARES III PLC', Dividendi: 'CAPITALIZED' } }],
  IE00BKM4GZ66: ['etf', { titolo: 'Ishares Core Msci Em Imi', prezzo: 43.50, varPct: 0.44, campi: { 'Codice Isin': 'IE00BKM4GZ66', 'Commissioni totali annue': '0,18%' } }],
  IT0003132476: ['azioni', { titolo: 'Eni', prezzo: 25.115, varPct: -0.97, campi: { 'Codice Isin': 'IT0003132476', 'Codice Alfanumerico': 'ENI', Dividendi: '07/12/26 Ordinaria 0,46 Div. Ass.' } }],
  IT0003128367: ['azioni', { titolo: 'Enel', prezzo: 9.80, varPct: 0.34, campi: { 'Codice Isin': 'IT0003128367' } }],
  JE00BN2CJ301: ['etc-etn', { titolo: 'Wisdomtree Core Physical Gold', prezzo: 365.2, varPct: 0.33, campi: { 'Codice Isin': 'JE00BN2CJ301' } }],
  LU0290358497: ['etf', { titolo: 'Xtrackers Ii Eur Overnight Rate Swap', prezzo: 150.73, varPct: 0.01, campi: { 'Codice Isin': 'LU0290358497', 'Commissioni totali annue': '0,10%' } }],
  IE00BK5BQT80: ['etf', { titolo: 'Vanguard Ftse All-World Ucits Etf A', prezzo: 142.30, varPct: 0.35, campi: { 'Tipo strumento': 'ETF', 'Codice Alfanumerico': 'VWCE', 'Codice Isin': 'IE00BK5BQT80', 'Lotto Minimo': '1,00', 'Commissioni totali annue': '0,19%', 'Valuta di Denominazione': 'USD', Emittente: 'VANGUARD FUNDS PLC', Dividendi: 'CAPITALIZED' } }],
  IT0005532723: ['obbligazioni/mot/btp', { titolo: 'Btp Italia Mz28 Eur', prezzo: 102.16, varPct: 0.01, campi: { 'Prezzo ufficiale': '102,06762', Indicizzazione: '', 'Rendimento effettivo a scadenza lordo': '3,66', 'Rendimento effettivo a scadenza netto': '2,91', 'Rateo Lordo': '0,30939', 'Prezzo di riferimento': '102,16', 'Data di riferimento': '05/11/2026', 'Codice Isin': 'IT0005532723', Emittente: 'REPUBLIC OF ITALY', Garante: '', Tipologia: 'Titoli di stato italiani', 'Struttura Bond': "Titoli Indicizzati All'inflazione", 'Lotto Minimo': '1.000', 'Valuta di Negoziazione/ Liquidazione': 'EUR/EUR', Denominazione: 'Btp Italia Mz28 Eur', 'Data Godimento': '14/03/23', Scadenza: '14/03/28', 'Periodicità cedola': 'Semestrale', 'Base di Calcolo': 'ACT/ACT (PERIODIC BASIS)', 'Tasso Cedola Periodale': '1,00', 'Tasso Cedola su base Annua': '', 'Descrizione Payout': '' } }],
  IT0005565400: ['obbligazioni/mot/btp', { titolo: 'Btp Valore Ot28 Eur', prezzo: 101.81, varPct: 0.02, campi: { 'Rendimento effettivo a scadenza lordo': '3,57', 'Rendimento effettivo a scadenza netto': '3,10', 'Codice Isin': 'IT0005565400', Tipologia: 'Titoli di stato italiani', 'Struttura Bond': 'Stuctured Interest Rate', Denominazione: 'Btp Valore Ot28 Eur', 'Data Godimento': '10/10/23', Scadenza: '10/10/28', 'Periodicità cedola': 'Trimestrale', 'Tasso Cedola Periodale': '1,125', 'Tasso Cedola su base Annua': '4,5' } }],
  IT0005594483: ['obbligazioni/mot/btp', { titolo: 'Btp Valore Sc Mg30 Eur', prezzo: 100.08, varPct: 0.00, campi: { 'Rendimento effettivo a scadenza lordo': '3,85', 'Rendimento effettivo a scadenza netto': '3,36', 'Rateo Lordo': '0,80109', 'Codice Isin': 'IT0005594483', Emittente: 'REPUBLIC OF ITALY', Tipologia: 'Titoli di stato italiani', 'Struttura Bond': 'Stuctured Interest Rate', 'Lotto Minimo': '1.000', Denominazione: 'Btp Valore Sc Mg30 Eur', 'Data Godimento': '14/05/24', Scadenza: '14/05/30', 'Periodicità cedola': 'Trimestrale', 'Base di Calcolo': 'ACT/ACT (ICMA)', 'Tasso Cedola Periodale': '0,8375', 'Tasso Cedola su base Annua': '3,35', 'Descrizione Payout': 'Cedole trimestrali 3,35% per i primi 3 anni e 3,90% per i successivi 3' } }],
  BE0000351602: ['obbligazioni/mot/euro-obbligazioni', { titolo: 'Belgium Oc27 Eur', prezzo: 97.15, varPct: 0.0, campi: { 'Codice Isin': 'BE0000351602', Emittente: 'KINGDOM OF BELGIUM', 'Data Godimento': '07/04/20', Scadenza: '22/10/27', 'Periodicità cedola': 'Annuale', 'Tasso Cedola su base Annua': '0' } }],
  IT0005525552: ['cw-e-certificates/eurotlx', { titolo: 'Uc Ep Cp Hicp Inflation In 120.7 260227', prezzo: null, campi: { 'Prezzo ultimo contratto': '', 'Prezzo di riferimento': '1.013,01', 'Codice ISIN': 'IT0005525552', Descrizione: 'Uc Ep Cp Hicp Inflation In 120.7 260227', 'Tipologia strumento': 'STRUMENTI A CAPITALE PROTETTO/GARANTITO', Emittente: 'Unicredit S.P.A.', Sottostante: 'HICP INFLATION INDEX', 'Data di scadenza': '26/02/2027', 'Lotto minimo': '1' } }],
  IT0005634800: ['obbligazioni/mot/btp', { titolo: "Btp Piu' Fb33 Eur", prezzo: 95.83, varPct: -0.1, campi: { 'Codice Isin': 'IT0005634800', Tipologia: 'Titoli di stato italiani', 'Struttura Bond': 'Stuctured Interest Rate', 'Data Godimento': '25/02/25', Scadenza: '25/02/33', 'Periodicità cedola': 'Trimestrale', 'Tasso Cedola su base Annua': '2,85', 'Rendimento effettivo a scadenza lordo': '4,18' } }],
};
const STFI_ROWS = [
  ['BE0000351602', 'BELGIO 22/10/2027 0%', 'EUR', '2027-10-22', '0,000', '1000', 'Senior', 'MOT', '97,15', '0,805', '4', '3,09', '2,70', '3,09', '0,95', '0,21', '05/11/2026'],
  ['IT0005532723', 'BTP Italia 14/03/2028 2%(senza indicizzazione)', 'EUR', '2028-03-14', '2,000', '1000', 'Senior', 'MOT', '102,16', '4,066', '4', '0,45', '0,30', '0,40', '1,32', '0,10', '05/11/2026'],
  ['IT0005565400', 'BTP VALORE 2 10/10/2028 STEP UP 4,10%-4,50%', 'EUR', '2028-10-10', '4,500', '1000', 'Senior', 'MOT', '101,81', '6,022', '4', '3,57', '3,10', '3,00', '1,78', '0,29', '05/11/2026'],
  ['IT0005594483', 'BTP VALORE 14/05/2030 STEP UP 3,35%-3,90%', 'EUR', '2030-05-14', '3,350', '1000', 'Senior', 'MOT', '100,08', '2,565', '4', '3,85', '3,36', '3,30', '3,16', '0,30', '05/11/2026'],
];
const STFI_HTML = `<table><tr><th>Codice<br>ISIN</th><th>Descrizione</th><th>Divisa</th><th>Data scadenza</th><th>Cedola</th><th>Lotto minimo</th><th>Status</th><th>Mercato</th><th>Prezzo</th><th>Volume (Milioni)</th><th>VR</th><th>Yield (lordo)</th><th>Yield (netto)</th><th>Yield (senza CG)</th><th>Duration Modificata</th><th>Z-Spread</th><th>Data aggiornamento</th></tr>
${STFI_ROWS.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<td><a href="compute.php?bondID=1">${c}</a></td>` : `<td class="x">${c}</td>`)).join('')}</tr>`).join('\n')}</table>`;
const STFI_CSV = 'isincode;description;redemptiondate;currencycode;issuercode;issuerdescription;minimumlot;referencedate;price;grossytm;grossduration;netytm;currentcouponrate;couponperiodicity;issueprice\nBE0000351602;BELGIO 22/10/2027 0%;22/10/2027;EUR;GOV_BE;Belgio;1000;05/11/2026;97,15;3,09;0,92;2,7;0;1;100,098\n';

global.fetch = async (url) => {
  const u = String(url);
  const ok = (body, json) => ({ ok: true, status: 200, url: u, headers: { get: () => null }, json: async () => body, text: async () => (json ? JSON.stringify(body) : body), arrayBuffer: async () => Buffer.from(body) });
  let m = u.match(/chart\/([^?]+)/);
  if (m) { const s = decodeURIComponent(m[1]); const p = yahoo[s]; if (!p) return { ok: false, status: 404 };
    const n = u.includes('range=1y') ? 250 : 5; const now = 1794000000;
    const ts = Array.from({ length: n }, (_, i) => Math.round(now - (n - 1 - i) * 86400));
    const cl = n === 5 ? [p[1] * 0.99, p[1] * 0.995, p[1] * 1.002, p[1], p[0]] : ts.map((t, i) => +(p[0] * (0.82 + 0.18 * i / n + 0.03 * Math.sin(i / 9))).toFixed(3));
    return ok({ chart: { result: [{ meta: { regularMarketPrice: p[0], chartPreviousClose: p[1], currency: 'USD', regularMarketTime: 1794000000 }, timestamp: ts, indicators: { quote: [{ close: cl }] } }] } }); }
  if (u.includes('/search?')) return ok({ quotes: u.includes('US0378331005') ? [{ symbol: 'AAPL', exchange: 'NMS', quoteType: 'EQUITY', longname: 'Apple Inc.', exchDisp: 'NASDAQ' }] : [] });
  if (u.includes('simpletoolsforinvestors') && u.includes('yieldtable')) return ok(STFI_HTML);
  if (u.includes('simpletoolsforinvestors')) return ok(STFI_CSV);
  m = u.match(/borsaitaliana\.it\/borsa\/(.+)\/scheda\/([A-Z0-9]{12})(-ETLX)?\.html/);
  if (m) { const d = BI[m[2]]; if (!d || d[0] !== m[1]) return { ok: false, status: 404 }; return ok(biHtml(d[1])); }
  return { ok: false, status: 503 };
};
