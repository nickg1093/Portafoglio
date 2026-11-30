'use strict';
const {positive,date}=require('../market-store');
const MONTHS={gen:1,feb:2,mar:3,apr:4,mag:5,giu:6,lug:7,ago:8,set:9,ott:10,nov:11,dic:12};
const isoNumeric=s=>date(s.slice(6,10)+'-'+s.slice(3,5)+'-'+s.slice(0,2));
function dayOf(s){
 if(/^\d{2}\/\d{2}\/\d{4}$/.test(s))return isoNumeric(s);
 const m=/^(\d{2})-([a-z]{3})-(\d{2})$/i.exec(s);
 if(!m||!MONTHS[m[2].toLowerCase()])throw Error('MEF_DATE');
 return date('20'+m[3]+'-'+String(MONTHS[m[2].toLowerCase()]).padStart(2,'0')+'-'+m[1]);
}
function coefficientKey(isin,base,reference){return isin+':'+base+':'+date(reference);}
function parseMefText(text,{isin,month,base,now,sourceUrl}){
 if(!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)||!Number.isInteger(base))throw Error('MEF_IDENTITY');
 const u=new URL(sourceUrl);if(u.protocol!=='https:'||u.hostname!=='www.dt.mef.gov.it'||!u.pathname.includes('/coefficienti_indicizzazione/')||!u.pathname.endsWith('.pdf'))throw Error('MEF_SOURCE');
 date(month+'-01');
 if(!new RegExp('\\b'+isin+'\\b').test(text)||!/COEFFICIENTI\s+(?:di|DI)\s+INDICIZZAZIONE/i.test(text)||!new RegExp('base\\s+'+base+'\\s*=\\s*100','i').test(text))throw Error('MEF_DOCUMENT_IDENTITY');
 // Match headers and not footer dates; two columns appear at a coupon date.
 const lines=text.split(/\r?\n/),headers=lines.filter(l=>/\bbase\s+\d{2}\/\d{2}\/\d{4}/i.test(l)&&!/^Il numero|^Il valore/i.test(l.trim()));
 let refs=[];
 for(const l of headers){const found=[...l.matchAll(/\bbase\s+(\d{2}\/\d{2}\/\d{4})/gi)].map(m=>isoNumeric(m[1]));if(found.length>refs.length)refs=found;}
 if(!refs.length||refs.length>2||refs.some((x,i)=>i>0&&x<=refs[i-1]))throw Error('MEF_REFERENCE_COLUMNS');
 const rows=[],seen=new Set(),days=new Set();
 const emit=(period,reference,v,role)=>{
  const key=period+':'+reference;if(seen.has(key))throw Error('MEF_DUPLICATE');seen.add(key);
  rows.push({kind:'coefficient',series_key:coefficientKey(isin,base,reference),period,source:'MEF',value:positive(v.replace(',','.')),unit:'ratio',fetched_at:now,quality:'verified',metadata:{sourceUrl,referenceDate:reference,role}});
 };
 for(const line of lines){
  const m=/^\s*(\d{2}\/\d{2}\/\d{4}|\d{2}-[A-Za-z]{3}-\d{2})\s+([\d,\s*]+)\s*$/.exec(line);if(!m)continue;
  const period=dayOf(m[1]);if(!period.startsWith(month+'-'))throw Error('MEF_WRONG_MONTH');
  const vals=[...m[2].matchAll(/\d+,\d{5}(?:\*)?/g)].map(x=>x[0]);if(!vals.length||days.has(period))throw Error('MEF_ROW');days.add(period);
  if(refs.length===1){if(vals.length!==1)throw Error('MEF_ROW');emit(period,refs[0],vals[0].replace('*',''),'single');}
  else if(period===refs[1]){if(vals.length!==2)throw Error('MEF_COUPON_COLUMNS');emit(period,refs[0],vals[0].replace('*',''),'coupon');emit(period,refs[1],vals[1].replace('*',''),'trading');}
  else{if(vals.length!==1)throw Error('MEF_ROW');emit(period,period<refs[1]?refs[0]:refs[1],vals[0].replace('*',''),'trading');}
 }
 const [y,m]=month.split('-').map(Number),last=new Date(Date.UTC(y,m,0)).getUTCDate();
 if(days.size!==last)throw Error('MEF_MONTH_INCOMPLETE');
 return rows;
}
// Annual payment tables. The date is the published PAYMENT date, not the
// unadjusted coupon date. Never treat a floored CI as a raw trading coefficient.
function parseBdiPayments(text,{year,sourceUrl}){
 const u=new URL(sourceUrl);if(u.protocol!=='https:'||u.hostname!=='www.bancaditalia.it'||!u.pathname.endsWith('/BTP-Italia-'+year+'.pdf'))throw Error('BDI_SOURCE');
 if(!/BTP ITALIA\s*-\s*IMPORTI IN PAGAMENTO/i.test(text))throw Error('BDI_IDENTITY');
 const rows=[],seen=new Set();
 for(const l of text.split(/\r?\n/)){
  const m=/^\s*([A-Z]{2}[A-Z0-9]{9}\d)\s+.+?\s+(\d{2}-\d{2}-\d{4})\s+(\d+,\d+)\s+(\d+,\d+)\s*$/.exec(l);if(!m)continue;
  const paymentDate=isoNumeric(m[2].replace(/-/g,'/'));if(!paymentDate.startsWith(year+'-'))throw Error('BDI_YEAR');
  const key=m[1]+':'+paymentDate;if(seen.has(key))throw Error('BDI_DUPLICATE');seen.add(key);
  const decimal=v=>/^0,0+$/.test(v)?'0':positive(v.replace(',','.'));
  rows.push({isin:m[1],paymentDate,interestPer1000:decimal(m[3]),capitalPer1000:decimal(m[4]),sourceUrl});
 }
 if(!rows.length)throw Error('BDI_EMPTY');return rows;
}
module.exports={coefficientKey,parseMefText,parseBdiPayments};
