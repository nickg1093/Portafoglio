// Simula le fonti prezzi per i test offline

const yahoo = { 'SWDA.MI': [128.10, 127.57], 'EIMI.MI': [43.50, 43.31], 'ENI.MI': [25.115, 25.36], 'ENEL.MI': [9.80, 9.767], 'WGLD.MI': [365.2, 364], 'XEON.MI': [150.73, 150.7175], 'VWCE.MI': [142.30, 141.80] };
global.fetch = async (url) => {
  const u = String(url);
  const ok = (body, json) => ({ ok: true, status: 200, json: async () => body, text: async () => (json ? JSON.stringify(body) : body), arrayBuffer: async () => Buffer.from(body) });
  let m = u.match(/chart\/([^?]+)/);
  if (m) { const s = decodeURIComponent(m[1]); const p = yahoo[s]; if (!p) return { ok: false, status: 404 };
    const n = u.includes('range=1y') ? 250 : 5; const now = 1794000000;
    const ts = Array.from({ length: n }, (_, i) => Math.round(now - (n - 1 - i) * 86400));
    const cl = n === 5 ? [p[1] * 0.99, p[1] * 0.995, p[1] * 1.002, p[1], p[0]] : ts.map((t, i) => +(p[0] * (0.82 + 0.18 * i / n + 0.03 * Math.sin(i / 9))).toFixed(3));
    return ok({ chart: { result: [{ meta: { regularMarketPrice: p[0], chartPreviousClose: p[1], currency: 'EUR', regularMarketTime: 1794000000 }, timestamp: ts, indicators: { quote: [{ close: cl }] } }] } }); }
  if (u.includes('/search?')) return ok({ quotes: u.includes('IE00BK5BQT80') ? [{ symbol: 'VWCE.MI', exchange: 'MIL', quoteType: 'ETF', longname: 'Vanguard FTSE All-World UCITS ETF (USD) Accumulating', exchDisp: 'Milan' }] : [] });
  if (u.includes('simpletoolsforinvestors')) return ok('isincode;description;redemptiondate;currencycode;issuercode;issuerdescription;minimumlot;referencedate;price;grossytm;grossduration;netytm;currentcouponrate;couponperiodicity;\nBE0000351602;BELGIO 22/10/2027 0%;22/10/2027;EUR;GOV_BE;Belgio;1000;05/11/2026;97,15;3,09;0,92;2,7;0;1;\nIT0005565400;BTP VALORE 2 10/10/2028;10/10/2028;EUR;GOV_IT;Italia;1000;05/11/2026;101,81;3,57;1,85;3,1;4,5;4;\n');
  if (u.includes('IT0005532723')) return ok('<td><span class="t-text">Prezzo di riferimento</span></td><td><span class="t-text -right">102,16 - 05/11/26 17.55.00</span></td><tr><td>Rendimento effettivo a scadenza lordo</td><td>3,66</td></tr><tr><td>Rendimento effettivo a scadenza netto</td><td>2,91</td></tr>');
  if (u.includes('IT0005565400')) return ok('<tr><td>Prezzo ufficiale</td><td><strong>101,81</strong></td></tr>');
  if (u.includes('IT0005525552')) return ok('<div><span>Prezzo di riferimento</span><span>1.013,01</span></div>');
  return { ok: false, status: 503 };
};
