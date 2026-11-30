'use strict';
const {getText,csv}=require('./http');
const {date,positive}=require('../market-store');
function parseECB(text,{currency,start,end,now}){
 const out=[],seen=new Set();for(const r of csv(text)){if(r.FREQ!=='D'||r.CURRENCY!==currency||r.CURRENCY_DENOM!=='EUR'||r.EXR_TYPE!=='SP00'||r.EXR_SUFFIX!=='A')throw Error('ECB_WRONG_SERIES');const period=date(r.TIME_PERIOD);if(period<start||period>end)continue;if(!r.OBS_VALUE)continue;if(seen.has(period))throw Error('ECB_DUPLICATE');seen.add(period);const status=r.OBS_STATUS||'';out.push({kind:'fx',series_key:currency+':EUR',period,source:'ECB',value:positive(r.OBS_VALUE),unit:'units_per_eur',fetched_at:now,quality:status==='A'||status===''?'verified':'provisional',metadata:{status}});}return out;
}
async function ecbHistory(spec,options){if(!/^[A-Z]{3}$/.test(spec.currency)||spec.currency==='EUR')throw Error('ECB_CURRENCY');const u=new URL('https://data-api.ecb.europa.eu/service/data/EXR/D.'+spec.currency+'.EUR.SP00.A');u.searchParams.set('startPeriod',date(spec.start));u.searchParams.set('endPeriod',date(spec.end));u.searchParams.set('format','csvdata');return parseECB(await getText(u,{...options,accept:'text/csv'}),spec);}
module.exports={parseECB,ecbHistory};
