'use strict';
const {csv}=require('./market/http');
const {priceKey}=require('./market/quotes');
const {normalize,date,timestamp}=require('./market-store');
const crypto=require('node:crypto');
// Normalized broker/authorized historical export. Do not claim a broker
// execution price or an intraday observation is an official closing price.
function parseAuthorizedHistory(text,s,{now,source,sourceRef,adjustment,confirmed=false}){
 if(!['BROKER_EXPORT','AUTHORIZED_HISTORY'].includes(source)||typeof sourceRef!=='string'||!sourceRef.trim()||sourceRef.length>200||!['raw','unconfirmed'].includes(adjustment))throw Error('HISTORY_PROVENANCE');
 if(typeof confirmed!=='boolean')throw Error('HISTORY_CONFIRMATION');
 timestamp(now);
 if(Buffer.byteLength(text)>2000000)throw Error('PAYLOAD_LIMIT');
 const key=priceKey(s),seen=new Set(),rows=[];
 const hash=crypto.createHash('sha256').update(text).digest('hex');
 for(const r of csv(text)){
  if(r.ISIN!==s.isin||r.VENUE!==s.venue||r.CURRENCY!==s.currency||r.QUOTATION!==s.quotation||!(r.PRICE_TYPE==='close'||r.PRICE_TYPE==='provisionalClose'&&adjustment==='unconfirmed'&&!confirmed))throw Error('HISTORY_IDENTITY');
  const period=date(r.DATE);if(period>=now.slice(0,10)||seen.has(period))throw Error('HISTORY_DATE_OR_DUPLICATE');seen.add(period);
  const x={kind:'price',series_key:key,period,source,value:r.PRICE,unit:s.quotation,fetched_at:now,quality:confirmed&&adjustment==='raw'?'verified':'provisional',metadata:{priceType:'close',splitAdjustment:adjustment==='raw'?'raw':'unverified',sourceRef,sha256:hash,reviewed:confirmed===true}};
  normalize(x);rows.push(x);if(rows.length>10000)throw Error('BATCH_LIMIT');
 }
 if(!rows.length)throw Error('HISTORY_EMPTY');return rows.sort((a,b)=>a.period.localeCompare(b.period));
}
function importAuthorizedHistory(store,text,s,options){const rows=parseAuthorizedHistory(text,s,options);return store.writeAuthorizedHistory(rows);}
module.exports={parseAuthorizedHistory,importAuthorizedHistory};
