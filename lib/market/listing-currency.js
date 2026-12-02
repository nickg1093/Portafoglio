'use strict';
// Reference data, not price data. Issuer/exchange evidence reviewed
// 2026-12-02. A listing identity must also match the actual official quote
// page (ISIN, MIC, ticker and unit). Never infer trading currency from NAV,
// fund denomination, ticker suffix or the portfolio configuration alone.
// The conservative expiry is an application policy, not a source guarantee.
const REVIEWED='2026-12-02',EXPIRES='2027-03-02';
const ETF_RULE='https://www.borsaitaliana.it/etf/formazione/faq-domandefrequenti/faq-domandefrequenti.htm';
const EQUITY_LIST='https://live.euronext.com/en/pd_es/stocks/MTAA/dp_stocks/df_stocks3/dt_stocks_milreg';
const entries=Object.freeze({
 'IE00B4L5Y983:ETFP':Object.freeze({ticker:'SWDA',path:'/borsa/etf/dettaglio.html',currency:'EUR',source:'https://www.ishares.com/uk/individual/en/products/251882/fund',corroboration:ETF_RULE}),
 'IE00BKM4GZ66:ETFP':Object.freeze({ticker:'EIMI',path:'/borsa/etf/dettaglio.html',currency:'EUR',source:'https://www.ishares.com/uk/individual/en/products/264659/ishares-msci-emerging-markets-imi-ucits-etf?switchLocale=y',corroboration:ETF_RULE}),
 'LU0290358497:ETFP':Object.freeze({ticker:'XEON',path:'/borsa/etf/dettaglio.html',currency:'EUR',source:'https://etf.dws.com/download/asset/2d74b39e-b2b7-4b34-9747-9ecdb6edd6d6#page=1',sourceAsOf:'2026-04-30',corroboration:ETF_RULE}),
 'JE00BN2CJ301:ETFP':Object.freeze({ticker:'WGLD',path:'/borsa/etc-etn/dettaglio.html',currency:'EUR',source:'https://www.wisdomtree.com/gb/products/commodities/wisdomtree-core-physical-gold'}),
 'IT0003132476:MTAA':Object.freeze({ticker:'ENI',path:'/borsa/azioni/dati-completi.html',currency:'EUR',source:EQUITY_LIST}),
 'IT0003128367:MTAA':Object.freeze({ticker:'ENEL',path:'/borsa/azioni/dati-completi.html',currency:'EUR',source:EQUITY_LIST})
});
function evidence(s,ticker,now){
 const r=entries[s.isin+':'+s.venue],day=typeof now==='string'?now.slice(0,10):'';
 if(!r||day<REVIEWED||day>=EXPIRES||s.quotation!=='unit'||typeof ticker!=='string'||!s.url)return null;
 let u;try{u=new URL(s.url);}catch{return null;}
 if(u.origin!=='https://www.borsaitaliana.it'||u.username||u.password||u.pathname!==r.path||u.searchParams.getAll('isin').length!==1||u.searchParams.get('isin')!==s.isin||u.searchParams.getAll('mic').length!==1||u.searchParams.get('mic')!==s.venue)return null;
 if(ticker!==r.ticker)throw Error('BORSA_LISTING_TICKER_MISMATCH');
 if(s.currency!==r.currency)throw Error('BORSA_WRONG_INSTRUMENT');
 return {currency:r.currency,currencyEvidence:'reviewed_listing',currencyEvidenceSource:r.source,currencyEvidenceReviewed:REVIEWED,currencyEvidenceExpires:EXPIRES,...(r.sourceAsOf?{currencyEvidenceSourceAsOf:r.sourceAsOf}:{}),...(r.corroboration?{currencyEvidenceCorroboration:r.corroboration}:{})};
}
module.exports={evidence,REVIEWED,EXPIRES};
