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
 if(link&&link[1]===base)rows.push({kind:'rebase',series_key:'FOI:'+link[2]+':'+base,period:String(Number(base)+1)+'-01-01',source:'ISTAT',value:positive(link[3].replace(',','.')),unit:'old_over_new',fetched_at:now,quality:'verified'});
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
function parseHicp(text,{geo,base,start,end,now,vintage='latest'}){
 const j=lexicalJSON(text),unit='I'+String(base).slice(-2),ids=j.id,dim=j.dimension;if(!Array.isArray(ids)||!dim||!ids.includes('time')||!ids.includes('geo')||!ids.includes('unit')||!ids.some(k=>k.startsWith('coicop')))throw Error('EUROSTAT_FORMAT');
 // JSON-stat uses a flattened row-major cube. Select the exact requested
 // coordinate even when the API returns other countries/bases/categories.
 // Never infer that the time index is the flattened value index.
 if(!['latest','first'].includes(vintage))throw Error('EUROSTAT_VINTAGE');
 if(vintage==='first'&&!ids.includes('release'))throw Error('EUROSTAT_RELEASE_MISSING');
 const dims=ids.map((k,i)=>{
  const raw=dim[k]?.category?.index;
  const ix=Array.isArray(raw)?Object.fromEntries(raw.map((v,n)=>[v,n])):raw;
  if(!ix||typeof ix!=='object')throw Error('EUROSTAT_DIMENSION');
  const keys=Object.keys(ix),size=j.size?Number(j.size[i]):keys.length;
  if(!Number.isSafeInteger(size)||size!==keys.length||keys.length===0||new Set(Object.values(ix).map(Number)).size!==size||Object.values(ix).some(n=>!Number.isSafeInteger(Number(n))||Number(n)<0||Number(n)>=size))throw Error('EUROSTAT_DIMENSION');
  const expected=k==='geo'?geo:k==='unit'?unit:k==='freq'?'M':k==='release'&&vintage==='first'?'FIN':k.startsWith('coicop')?'TOT_X_TBC':null;
  if(k!=='time'&&(!expected||!Object.hasOwn(ix,expected)))throw Error('EUROSTAT_WRONG_SERIES');
  return {k,ix,size,selected:k==='time'?null:Number(ix[expected])};
 });
 let stride=1;for(let i=dims.length-1;i>=0;i--){dims[i].stride=stride;stride*=dims[i].size;if(!Number.isSafeInteger(stride)||stride>10000000)throw Error('EUROSTAT_CUBE_LIMIT');}
 const time=dims.find(x=>x.k==='time'),offset=dims.reduce((n,x)=>n+(x.selected??0)*x.stride,0);
 const out=[];for(const [period,pos] of Object.entries(time.ix)){if(period<start||period>end)continue;date(period+'-01');const slot=offset+Number(pos)*time.stride,v=j.value?.[slot];if(v==null)continue;const status=j.status?.[slot]??'';out.push({kind:'index',series_key:(vintage==='first'?'HICP_FIRST:':'HICP:')+geo+':'+base,period,source:vintage==='first'?'EUROSTAT_FIRST':'EUROSTAT',value:positive(v),unit:'I'+base,fetched_at:now,quality:status===''?'verified':'provisional',metadata:{status,vintage}});}
 if(!out.length)throw Error('EUROSTAT_EMPTY');return out.sort((a,b)=>a.period.localeCompare(b.period));
}
async function hicpHistory(spec,options){if(!/^(EA|EA\d{2})$/.test(spec.geo)||![2015,2025].includes(spec.base))throw Error('EUROSTAT_SERIES_UNCONFIRMED');const old=spec.end<'2026-01';if(!old&&spec.start<'2026-01')throw Error('EUROSTAT_SPLIT_VINTAGE');const u=new URL('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/'+(old?'prc_hicp_midx':'prc_hicp_minr'));for(const [k,v] of Object.entries({lang:'en',freq:'M',geo:spec.geo,unit:'I'+String(spec.base).slice(-2),[old?'coicop':'coicop18']:'TOT_X_TBC',sinceTimePeriod:spec.start,untilTimePeriod:spec.end}))u.searchParams.set(k,v);return parseHicp(await getText(u,options),spec);}
// Official monthly notices in the plain-text table format. Graphic tables
// deliberately fail rather than be inferred. Rolling tables are not proof of
// the original first-publication vintage used by a particular security.
function parseFoiGazette(html,{end,now,sourceUrl}){
 const t=html.replace(/<script\b[\s\S]*?<\/script>/gi,' ').replace(/<style\b[\s\S]*?<\/style>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ');
 if(!/famiglie\s+di\s+operai\s+e\s+impiegati,\s*senza:?\s+tabacchi/i.test(t))throw Error('GU_FOI_IDENTITY');
 const u=new URL(sourceUrl);if(u.protocol!=='https:'||u.hostname!=='www.gazzettaufficiale.it')throw Error('GU_SOURCE');
 let year=null,base=null;const out=[],seen=new Set();
 for(const line of t.split(/\r?\n/)){
  const b=/\b(1995|2010|2015|2025)\s*=\s*100\)/.exec(line);if(b)base=b[1];
  const m=/\|\s*(\d{4})?\s*\|?\s*([A-Za-z]+)\s*\|\s*(\d+,\d+)\s*\|/.exec(line);if(!m)continue;
  const month=MONTHS.indexOf(m[2].toLowerCase());if(month<0)continue;
  if(m[1])year=m[1];if(!year||!base)throw Error('GU_FOI_BASE');
  const period=year+'-'+String(month+1).padStart(2,'0');date(period+'-01');
  if(period>end||seen.has(period))throw Error('GU_FOI_PERIOD');seen.add(period);
  out.push({kind:'index',series_key:'FOI:'+base,period,source:'ISTAT_GU',value:positive(m[3].replace(',','.')),unit:'I'+base,fetched_at:now,quality:'verified',metadata:{sourceUrl,vintage:'published_rolling_table'}});
 }
 if(out.length!==13||out.at(-1).period!==end)throw Error('GU_FOI_INCOMPLETE');
 for(let n=1;n<out.length;n++){const [y,m]=out[n-1].period.split('-').map(Number),expected=new Date(Date.UTC(y,m,1)).toISOString().slice(0,7);if(out[n].period!==expected)throw Error('GU_FOI_GAP');}
 return out;
}
async function foiGazette(spec,options){const u=new URL(spec.sourceUrl);if(u.hostname!=='www.gazzettaufficiale.it'||u.pathname!=='/atto/vediMenuHTML')throw Error('GU_URL');return parseFoiGazette(await getText(u,options),spec);}
async function hicpFirstHistory(spec,options){
 if(!/^(EA|EA\d{2})$/.test(spec.geo)||![2015,2025].includes(spec.base))throw Error('EUROSTAT_SERIES_UNCONFIRMED');
 const old=spec.end<'2026-01';if(!old&&spec.start<'2026-01')throw Error('EUROSTAT_SPLIT_VINTAGE');
 const u=new URL('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/'+(old?'prc_hicp_fp':'prc_hicp_fpd'));
 for(const [k,v] of Object.entries({lang:'en',freq:'M',geo:spec.geo,unit:'I'+String(spec.base).slice(-2),[old?'coicop':'coicop18']:'TOT_X_TBC',release:'FIN',sinceTimePeriod:spec.start,untilTimePeriod:spec.end}))u.searchParams.set(k,v);
 return parseHicp(await getText(u,options),{...spec,vintage:'first'});
}

// Institutional rolling FOI table, national index excluding tobacco.
// The base is read from the table's marked notes, never inferred from year.
const CHAMBER_URL='https://www.emilia.camcom.it/menu-principale/promuovere-limpresa-e-il-territorio/informazione-economica/indici-istat/indici-prezzi-al-consumo-per-famiglie-di-operai-e-impiegati-senza-tabacchi';
function cleanHtml(html){return html.replace(/<script\b[\s\S]*?<\/script>/gi,' ').replace(/<style\b[\s\S]*?<\/style>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;|&#xA0;/gi,' ').replace(/\s+/g,' ').trim();}
function parseFoiChamber(html,now){
 const text=cleanHtml(html);
 if(!/indici prezzi al consumo per famiglie di operai e impiegati\s*\(senza tabacchi\)/i.test(text)||!text.includes('www.istat.it'))throw Error('CCIAA_FOI_IDENTITY');
 const bases=new Map();
 for(const m of text.matchAll(/\((\*{1,4})\)\s*Indice generale FOI\s*\(base di riferimento\s*(\d{4})\s*=\s*100/gi)){
  if(bases.has(m[1])&&bases.get(m[1])!==m[2])throw Error('CCIAA_FOI_BASE_CONFLICT');bases.set(m[1],m[2]);
 }
 if(!bases.size)throw Error('CCIAA_FOI_BASE_MISSING');
 const byMonth=new Map();
 for(const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)){
  let headers=null;
  for(const tr of table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
   const cells=[...tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m=>cleanHtml(m[1]));
   if(cells.length<4)continue;
   const candidate=cells.slice(1,4).map(v=>/^(\d{4})\s*\((\*{1,4})\)$/.exec(v));
   if(candidate.every(Boolean)){
    headers=candidate.map(m=>({year:m[1],base:bases.get(m[2])}));
    if(headers.some(x=>!x.base)||headers.some((x,n)=>n>0&&Number(x.year)!==Number(headers[n-1].year)+1))throw Error('CCIAA_FOI_HEADER');continue;
   }
   if(!headers)continue;const month=MONTHS.indexOf(cells[0].toLowerCase());if(month<0)continue;
   for(let n=0;n<3;n++){
    const v=cells[n+1];if(!v||/^[-–—]$/.test(v))continue;
    if(!/^\d+,\d+$/.test(v))throw Error('CCIAA_FOI_DECIMAL');
    const {year,base}=headers[n],period=year+'-'+String(month+1).padStart(2,'0'),value=positive(v.replace(',','.'));
    if(period>now.slice(0,7))throw Error('CCIAA_FOI_FUTURE');
    const key=period+':'+base,old=byMonth.get(key);if(old&&old.value!==value)throw Error('CCIAA_FOI_CONFLICT');
    byMonth.set(key,{kind:'index',series_key:'FOI:'+base,period,source:'CCIAA_EMILIA',value,unit:'I'+base,fetched_at:now,quality:'verified',metadata:{sourceUrl:CHAMBER_URL,vintage:'institutional_republication'}});
   }
  }
 }
 const out=[...byMonth.values()].sort((a,b)=>a.period.localeCompare(b.period));
 if(out.length<24)throw Error('CCIAA_FOI_INCOMPLETE');
 return out;
}
async function foiChamber(now,options){return parseFoiChamber(await getText(CHAMBER_URL,options),now);}
module.exports={foiChamber,parseFoiChamber,hicpFirstHistory,parseFoiLatest,foiLatest,parseFoiCSV,foiHistory,parseHicp,hicpHistory,parseFoiGazette,foiGazette};
