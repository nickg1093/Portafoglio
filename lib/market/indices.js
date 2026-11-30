'use strict';
const {getText,csv,lexicalJSON}=require('./http');
const {positive,date}=require('../market-store');
const FOI_URL='https://www.istat.it/notizia/indice-dei-prezzi-per-le-rivalutazioni-monetarie/';
const MONTHS=['gennaio','febbraio','marzo','aprile','maggio','giugno','luglio','agosto','settembre','ottobre','novembre','dicembre'];
function parseFoiLatest(html,now){
 const t=html.replace(/<script\b[\s\S]*?<\/script>/gi,' ').replace(/<style\b[\s\S]*?<\/style>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ');
 const m=/Periodo di riferimento:\s*([a-z]+)\s+(\d{4})\s*\(aggiornamento mensile\)/i.exec(t),v=/Indice generale FOI\s*\(base di riferimento\s*(\d{4})\s*=\s*100\)\s*\*?\s*(\d+,\d+)/i.exec(t);
 if(!m||!v||!MONTHS.includes(m[1].toLowerCase()))throw Error('ISTAT_FORMAT');
 const period=m[2]+'-'+String(MONTHS.indexOf(m[1].toLowerCase())+1).padStart(2,'0'),base=v[1];
 const rows=[{kind:'index',series_key:'FOI:'+base,period,source:'ISTAT',value:positive(v[2].replace(',','.')),unit:'I'+base,fetched_at:now,quality:'verified'}];
 const link=/base di riferimento\s*(\d{4})\s*=\s*100,\s*il coefficiente di raccordo con la precedente base\s*(\d{4})\s*=\s*100\s*è\s*(\d+,\d+)/i.exec(t);
 if(link&&link[1]===base)rows.push({kind:'rebase',series_key:'FOI:'+link[2]+':'+base,period:base+'-01-01',source:'ISTAT',value:positive(link[3].replace(',','.')),unit:'old_over_new',fetched_at:now,quality:'verified'});
 return rows;
}
async function foiLatest(now,options){return parseFoiLatest(await getText(FOI_URL,options),now);}
// Exact SDMX selectors must be confirmed from ISTAT DSD, not guessed from a
// series name. Requests are limited by the caller to one interval and one flow.
function parseFoiCSV(text,{selectors,base,start,end,now,finalStatuses}){
 if(!selectors||!Object.keys(selectors).length||!['1995','2010','2015','2025'].includes(String(base))||!Array.isArray(finalStatuses))throw Error('ISTAT_SERIES_UNCONFIRMED');
 const seen=new Set(),out=[];
 for(const r of csv(text)){if(!Object.entries(selectors).every(([k,v])=>r[k]===v))continue;
 const period=r.TIME_PERIOD;if(!period||period<start||period>end)continue;date(period+'-01');
 if(!r.OBS_VALUE)continue;if(seen.has(period))throw Error('ISTAT_DUPLICATE_PERIOD');seen.add(period);
 out.push({kind:'index',series_key:'FOI:'+base,period,source:'ISTAT',value:positive(r.OBS_VALUE),unit:'I'+base,fetched_at:now,quality:finalStatuses.includes(r.OBS_STATUS??'')?'verified':'provisional',metadata:{status:r.OBS_STATUS??null}});}
 if(!out.length)throw Error('ISTAT_SERIES_EMPTY');return out;
}
async function foiHistory(spec,options){const u=new URL(spec.url);if(u.hostname!=='esploradati.istat.it'||!u.pathname.startsWith('/SDMXWS/'))throw Error('ISTAT_URL');u.searchParams.set('startPeriod',spec.start);u.searchParams.set('endPeriod',spec.end);return parseFoiCSV(await getText(u,{...options,accept:'application/vnd.sdmx.data+csv;version=1.0'}),spec);}
function parseHicp(text,{geo,base,start,end,now}){
 const j=lexicalJSON(text),unit='I'+String(base).slice(-2),ids=j.id,dim=j.dimension;if(!Array.isArray(ids)||!dim||!ids.includes('time')||!ids.includes('geo')||!ids.includes('unit')||!ids.some(k=>k.startsWith('coicop')))throw Error('EUROSTAT_FORMAT');
 for(const k of ids.filter(k=>k!=='time')){const keys=Object.keys(dim[k]?.category?.index??{});if(keys.length!==1)throw Error('EUROSTAT_MULTIPLE_SERIES');const expected=k==='geo'?geo:k==='unit'?unit:k==='freq'?'M':k.startsWith('coicop')?'TOT_X_TBC':null;if(!expected||keys[0]!==expected)throw Error('EUROSTAT_WRONG_SERIES');}
 const out=[];for(const [period,pos] of Object.entries(dim.time.category.index)){if(period<start||period>end)continue;date(period+'-01');const v=j.value?.[pos];if(v==null)continue;const status=j.status?.[pos]??'';out.push({kind:'index',series_key:'HICP:'+geo+':'+base,period,source:'EUROSTAT',value:positive(v),unit:'I'+base,fetched_at:now,quality:status===''?'verified':'provisional',metadata:{status}});}
 if(!out.length)throw Error('EUROSTAT_EMPTY');return out;
}
async function hicpHistory(spec,options){if(!/^(EA|EA\d{2})$/.test(spec.geo)||![2015,2025].includes(spec.base))throw Error('EUROSTAT_SERIES_UNCONFIRMED');const u=new URL('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/teicp240');for(const [k,v] of Object.entries({lang:'en',geo:spec.geo,unit:'I'+String(spec.base).slice(-2),sinceTimePeriod:spec.start,untilTimePeriod:spec.end}))u.searchParams.set(k,v);return parseHicp(await getText(u,options),spec);}
module.exports={parseFoiLatest,foiLatest,parseFoiCSV,foiHistory,parseHicp,hicpHistory};
