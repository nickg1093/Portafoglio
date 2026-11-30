'use strict';
const {getText,lexicalJSON}=require('./http');
const {priceKey}=require('./quotes');
const {positive,date}=require('../market-store');
// Public chart endpoint. It offers relative periods, not arbitrary historical
// date ranges. Do not retry denied requests or bypass the provider's controls.
function parseChartHistory(text,s,{now,start,end}){
 const j=lexicalJSON(text),t=j.transco,h=j.history;
 if(t?.code!==s.isin||t.exchCode!==s.historyExchange||!Array.isArray(h?.historyDt))throw Error('BORSA_HISTORY_IDENTITY');
 if(h.currency!=null&&h.currency!==s.currency)throw Error('BORSA_HISTORY_CURRENCY');
 const key=priceKey(s),out=[],seen=new Set();
 for(const x of h.historyDt){
  if(typeof x.dt!=='string'||!/^\d{8}$/.test(x.dt))throw Error('BORSA_HISTORY_DATE');
  const period=date(x.dt.slice(0,4)+'-'+x.dt.slice(4,6)+'-'+x.dt.slice(6));
  if(period<start||period>end||period>=now.slice(0,10))continue;
  if(seen.has(period))throw Error('BORSA_HISTORY_DUPLICATE');seen.add(period);
  // Borsa chart carries last close forward on zero-volume sessions.
  // Such points are not newly observed trades.
  if(x.closePx==null||x.qty==null||!/[1-9]/.test(String(x.qty)))continue;
  out.push({kind:'price',series_key:key,period,source:'BORSA_CHART',value:positive(x.closePx),unit:s.quotation,fetched_at:now,quality:'provisional',metadata:{priceType:'close',splitAdjustment:'unverified',currencyConfirmed:h.currency===s.currency,exchange:t.exchCode}});
 }
 if(!out.length)throw Error('BORSA_HISTORY_EMPTY');
 return out.sort((a,b)=>a.period.localeCompare(b.period));
}
async function borsaHistory(s,{start,end,now,period='1M'},options){
 priceKey(s);date(start);date(end);
 if(start>end||!['1M','3M','6M','1Y','3Y','5Y'].includes(period)||!['XMIL','ETFP','MTAA','MOTX','ETLX'].includes(s.historyExchange))throw Error('BORSA_HISTORY_SPEC');
 const u=new URL('https://grafici.borsaitaliana.it/api/instruments/'+s.isin+','+s.historyExchange+',ISIN/history/period');
 u.searchParams.set('period',period);u.searchParams.set('adjustment','false');u.searchParams.set('add-last-price','false');
 return parseChartHistory(await getText(u,{...options,accept:'application/json'}),s,{start,end,now});
}
// Bounded transaction writes, no promotion of unconfirmed chart data.
function saveHistory(store,rows){let n=0;for(let i=0;i<rows.length;i+=250)n+=store.write(rows.slice(i,i+250));return n;}
module.exports={parseChartHistory,borsaHistory,saveHistory};
