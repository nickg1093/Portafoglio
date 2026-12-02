'use strict';
const {getText,lexicalJSON,csv}=require('./http');
const {positive,date}=require('../market-store');
const {evidence:listingEvidence}=require('./listing-currency');
const ISIN=/^[A-Z]{2}[A-Z0-9]{9}\d$/;
function priceKey(s){if(!ISIN.test(s.isin)||!s.venue||!/^[A-Z0-9_]{2,20}$/.test(s.venue)||!/^[A-Z]{3}$/.test(s.currency)||!['unit','nominal100'].includes(s.quotation))throw Error('QUOTE_IDENTITY');return [s.isin,s.venue,s.currency,s.quotation].join(':');}
function italian(s){if(!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(s))throw Error('QUOTE_FORMAT');return positive(s.replace(/\./g,'').replace(',','.'));}
function cells(html){const m=new Map();for(const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){const x=[...tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(y=>y[1].replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').trim());if(x.length===2&&!m.has(x[0].toLowerCase().replace(/:$/,'').trim()))m.set(x[0].toLowerCase().replace(/:$/,'').trim(),x[1]);}return m;}
function localTime(v){
 const m=/^(\d{2})[-/](\d{2})[-/](\d{4}|\d{2})\s+(?:-\s+)?(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?$/.exec(v||'');if(!m)throw Error('QUOTE_TIME_MISSING');
 const day=date((m[3].length===2?'20'+m[3]:m[3])+'-'+m[2]+'-'+m[1]),wall=day+'T'+m[4].padStart(2,'0')+':'+m[5]+':'+(m[6]||'00');const f=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 const matches=[1,2].map(n=>new Date(Date.parse(wall+'Z')-n*3600000)).filter(t=>!isNaN(t)&&f.format(t).replace(' ','T')===wall);if(matches.length!==1)throw Error('QUOTE_TIME_AMBIGUOUS');return {period:day,observed_at:matches[0].toISOString()};
}
// Derive canonical detail URL from a trusted listing URL and the quoted ISIN.
// No redirect to arbitrary hosts and no substitution of a held loyalty ISIN.
function borsaSpec(row){
 const isin=row.isin_quote||row.isin_held||row.isin;const u=new URL(row.market_url||row.url);
 if(u.protocol!=='https:'||u.hostname!=='www.borsaitaliana.it'||u.port||u.username||u.password)throw Error('BORSA_URL');
 const path=u.pathname.split('/scheda/')[0];let venue,detail;
 if(['/borsa/etf','/borsa/etc-etn'].includes(path)){venue='ETFP';detail=path+'/dettaglio.html';}
 else if(path==='/borsa/azioni'){venue='MTAA';detail=path+'/dati-completi.html';}
 else if(/^\/borsa\/obbligazioni\/mot\/[a-z-]+$/.test(path)){venue='MOTX';detail=path+'/dati-completi.html';}
 else if(path==='/borsa/cw-e-certificates/eurotlx'){venue='ETLX';detail=path+'/dati-completi.html';}
 else throw Error('BORSA_MARKET_UNSUPPORTED');
 const q=new URL('https://www.borsaitaliana.it'+detail);q.searchParams.set('isin',isin);q.searchParams.set('lang','it');if(venue!=='ETLX')q.searchParams.set('mic',venue);
 const spec={isin,venue,currency:row.currency,quotation:row.quotation==='% nominale'?'nominal100':row.quotation==='Unità'?'unit':row.quotation,url:q.href};priceKey(spec);return spec;
}
function parseBorsa(html,s,now){
 const series_key=priceKey(s),m=cells(html);
 const direct=m.get('valuta di negoziazione'),combined=m.get('valuta di negoziazione/ liquidazione');
 const pair=combined&&/^([A-Z]{3})(?:\s*\/\s*[A-Z]{3})?$/.exec(combined);
 if(combined&&!pair||direct&&pair&&direct!==pair[1])throw Error('BORSA_CURRENCY_CONFLICT');
 const currency=direct||pair?.[1];
 if(m.get('codice isin')!==s.isin||currency&&currency!==s.currency)throw Error('BORSA_WRONG_INSTRUMENT');
 // Equity and ETF pages may omit trading currency; fund denomination is NOT trading currency.
 // Retain a provisional observation if the listing's configured currency cannot be checked.
 if(!currency&&!['ETFP','MTAA'].includes(s.venue))throw Error('BORSA_CURRENCY_MISSING');
 const evidence=!currency?listingEvidence(s,m.get('codice alfanumerico'),now):null;
 const quality=currency||evidence?'verified':'provisional',metadata={delayMinutes:15,currencyConfirmed:!!(currency||evidence),...(currency?{currencyEvidence:'exchange_quote'}:evidence??{})};
 const last=m.get('prezzo ultimo contratto'),time=m.get('data e ora')||m.get('data - ora ultimo contratto');
 const out=[];
 if(last&&time){const when=localTime(time);out.push({kind:'price',series_key,source:'BORSA_LAST',...when,value:italian(last),unit:s.quotation,fetched_at:now,quality,metadata:{...metadata,priceType:'lastTrade'}});}
 // ETF pages often expose only a dated reference price in their data table.
 // Never attach an unrelated last-trade timestamp to that price.
 const ref=/^([\d.,]+)\s*-\s*(.+)$/.exec(m.get('prezzo di riferimento')||'');
 if(ref){const when=localTime(ref[2]);out.push({kind:'price',series_key,source:'BORSA_REFERENCE',...when,value:italian(ref[1]),unit:s.quotation,fetched_at:now,quality,metadata:{...metadata,priceType:'reference'}});}
 if(!out.length)throw Error('BORSA_DATED_PRICE_MISSING');return out;
}
async function borsaQuote(s,now,options){
 const u=new URL(s.url||'https://www.borsaitaliana.it/borsa/cw-e-certificates/eurotlx/dati-completi.html?isin='+encodeURIComponent(s.isin)+'&lang=it');
 if(u.protocol!=='https:'||u.hostname!=='www.borsaitaliana.it'||!u.pathname.startsWith('/borsa/')||u.searchParams.get('isin')!==s.isin)throw Error('BORSA_URL');return parseBorsa(await getText(u,options),s,now);
}
function parseYahoo(text,s,{start,end,now}){
 const series_key=priceKey(s),j=lexicalJSON(text),r=j.chart?.result?.[0],m=r?.meta;
 if(!m||m.symbol!==s.symbol||m.currency!==s.currency||!Array.isArray(r.timestamp)||s.quotation!=='unit'||m.exchangeName!==s.exchangeName)throw Error('YAHOO_IDENTITY');
 const closes=r.indicators?.quote?.[0]?.close;if(!Array.isArray(closes)||closes.length!==r.timestamp.length||!m.exchangeTimezoneName)throw Error('YAHOO_FORMAT');
 const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:m.exchangeTimezoneName,year:'numeric',month:'2-digit',day:'2-digit'}),out=[];
 for(let i=0;i<closes.length;i++){if(closes[i]==null)continue;const t=new Date(Number(r.timestamp[i])*1000);if(isNaN(t))throw Error('YAHOO_TIMESTAMP');const period=formatter.format(t);if(period<start||period>end)continue;
 // Yahoo close may be split-adjusted. Never promote it to verified raw history.
 out.push({kind:'price',series_key,period,source:'YAHOO_CLOSE',value:positive(closes[i]),unit:s.quotation,fetched_at:now,quality:'provisional',metadata:{priceType:'close',splitAdjustment:'unverified',symbol:s.symbol}});}
 if(!out.length)throw Error('YAHOO_EMPTY');return out;
}
async function yahooHistory(s,range,options){if(!s.symbol||!s.exchangeName||!/^[A-Za-z0-9.^=_-]{1,30}$/.test(s.symbol))throw Error('YAHOO_MAPPING_MISSING');const a=Date.parse(date(range.start)+'T00:00:00Z'),b=Date.parse(date(range.end)+'T00:00:00Z')+86400000;if(b<=a||b-a>91*86400000)throw Error('HISTORY_BATCH_LIMIT');
 const u=new URL('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(s.symbol));u.searchParams.set('period1',String(a/1000));u.searchParams.set('period2',String(b/1000));u.searchParams.set('interval','1d');return parseYahoo(await getText(u,options),s,range);}
// STFI is a complementary bond source; require the confirmed export format,
// venue and currency before use. EOD timestamp is a date, not acquisition time.
function parseStfi(text,s,now){
 const series_key=priceKey(s);if(s.quotation!=='nominal100')throw Error('STFI_QUOTATION');
 const rows=csv(text,';').map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k.trim().toLowerCase(),v.trim()])));
 const matched=rows.filter(r=>r.isincode===s.isin);if(matched.length!==1)throw Error('STFI_IDENTITY');
 const r=matched[0];if(r.currencycode!==s.currency)throw Error('STFI_CURRENCY');
 let period=r.referencedate;const m=/^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(period||'');if(m)period=m[3]+'-'+m[2]+'-'+m[1];date(period);
 // STFI decimal format must be configured from the real export; never guess dot grouping.
 const value=s.stfiDecimal==='comma'?italian(r.price):s.stfiDecimal==='dot'?positive(r.price):null;if(value===null)throw Error('STFI_DECIMAL_UNCONFIRMED');
 return [{kind:'price',series_key,period,source:'STFI_CLOSE',value,unit:s.quotation,fetched_at:now,quality:'provisional',metadata:{priceType:'close',venueUnconfirmed:true}}];
}
async function stfiQuote(s,now,options){const u=new URL(s.stfiUrl);if(u.hostname!=='www.simpletoolsforinvestors.eu'||!u.pathname.startsWith('/data/export/'))throw Error('STFI_URL');return parseStfi(await getText(u,options),s,now);}
module.exports={priceKey,borsaSpec,parseBorsa,borsaQuote,parseYahoo,yahooHistory,parseStfi,stfiQuote};
