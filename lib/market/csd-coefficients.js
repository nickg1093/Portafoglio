'use strict';
const {date,positive}=require('../market-store');
const {coefficient,dailyIndex}=require('./mef');
const {coefficientKey}=require('./official-pdf');
const MONTHS=['GENNAIO','FEBBRAIO','MARZO','APRILE','MAGGIO','GIUGNO','LUGLIO','AGOSTO','SETTEMBRE','OTTOBRE','NOVEMBRE','DICEMBRE'];
function parseCsdText(text,{isin,month}){
 date(month+'-01');if(!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)||!text.trimStart().startsWith(isin+' - ')||!text.includes('coeff. Indicizzaz.'))throw Error('CSD_IDENTITY');
 const [y,m]=month.split('-').map(Number);
 if(!new RegExp('Calcolo del Coefficiente di Indicizzazione relativo al mese di\\s+'+MONTHS[m-1]+'\\s+'+y,'i').test(text))throw Error('CSD_MONTH');
 const rows=[],seen=new Set();
 for(const l of text.split(/\r?\n/)){
  const r=/^\s*(\d{2})\/(\d{2})\/(\d{4})\s+(\d{1,2})\s+(\d+\.\d{5})\s+(\d+\.\d{5})\s*$/.exec(l);
  if(!r)continue;const period=date(r[3]+'-'+r[2]+'-'+r[1]);if(!period.startsWith(month+'-')||seen.has(period)||Number(r[4])!==Number(r[1])-1)throw Error('CSD_ROW');
  seen.add(period);rows.push({period,ni:r[5],ci:r[6]});
 }
 if(rows.length!==new Date(Date.UTC(y,m,0)).getUTCDate())throw Error('CSD_MONTH_INCOMPLETE');
 return rows.sort((a,b)=>a.period.localeCompare(b.period));
}
// In the 2026 CSD PDFs certain printed base headings are stale. A base is
// established by matching independently sourced daily index values, not by
// trusting those headings. Reference date/NI is explicitly confirmed by caller.
function reconcileCsd(text,{isin,month,series,referenceDate,referenceIndex,now,sourceUrl}){
 const u=new URL(sourceUrl);if(u.protocol!=='https:'||u.hostname!=='www.euronext.com'||!u.pathname.startsWith('/sites/default/files/MONTE_TITOLI/')||!u.pathname.endsWith('.zip'))throw Error('CSD_SOURCE');
 date(referenceDate);
 const parsed=parseCsdText(text,{isin,month}),rows=[];
 for(const r of parsed){
  const c=coefficient({isin,day:r.period,referenceIndex,series,official:{isin,date:r.period,base:series.base,value:r.ci,verified:true}});
  if(c.status!=='verified'||positive(c.ni)!==positive(r.ni))throw Error('CSD_COEFFICIENT_CONFLICT:'+r.period);
  rows.push({kind:'coefficient',series_key:coefficientKey(isin,series.base,referenceDate),period:r.period,source:'EURONEXT_CSD',value:positive(r.ci),unit:'ratio',fetched_at:now,quality:'verified',metadata:{sourceUrl,referenceDate,referenceIndex,numberIndex:r.ni,baseValidatedAgainstIndependentSeries:true}});
 }
 return rows;
}
module.exports={parseCsdText,reconcileCsd};
