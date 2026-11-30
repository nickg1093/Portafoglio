'use strict';
const {positive,date,select}=require('../market-store');
const {csv}=require('./http');
const gcd=(a,b)=>{a=a<0n?-a:a;while(b){[a,b]=[b,a%b];}return a||1n;};
function rat(n,d=1n){if(d<=0n)throw Error('INVALID_DENOMINATOR');const g=gcd(n,d);return [n/g,d/g];}
function decimal(s){const [a,b='']=positive(s).split('.');return rat(BigInt(a+b),10n**BigInt(b.length));}
const add=(a,b)=>rat(a[0]*b[1]+b[0]*a[1],a[1]*b[1]),sub=(a,b)=>rat(a[0]*b[1]-b[0]*a[1],a[1]*b[1]),mul=(a,b)=>rat(a[0]*b[0],a[1]*b[1]),div=(a,b)=>rat(a[0]*b[1],a[1]*b[0]);
function round5(a){if(a[0]<=0n)throw Error('INDEX_NONPOSITIVE');const six=a[0]*1000000n/a[1];return (six+5n)/10n;}
function fmt5(n){return (n/100000n)+'.'+(n%100000n).toString().padStart(5,'0');}
function month(day,offset){date(day);const [y,m]=day.split('-').map(Number);return new Date(Date.UTC(y,m-1+offset,1)).toISOString().slice(0,7);}
function requiredMonths(day){return [month(day,-3),month(day,-2)];}
// Historic bases only when an official coefficient exists, in direction old/new.
// For HICP a provider/MEF-specific documented link is required; no assumed ratio.
function rebase(value,from,to,links){
 let r=decimal(value),b=from;const seen=new Set();
 while(b!==to){if(seen.has(b))throw Error('REBASE_CYCLE');seen.add(b);const link=links.find(x=>x.from===b&&x.verified===true);if(!link||link.to<=b||link.to>to)throw Error('REBASE_MISSING');r=div(r,decimal(link.factor));b=link.to;}
 return r;
}
function dailyIndex(day,{months,base,links=[]}){
 const [a,b]=requiredMonths(day).map(k=>months[k]);if(!a||!b||!a.verified||!b.verified)throw Error('INDEX_MONTH_MISSING');
 const x=rebase(a.value,a.base,base,links),y=rebase(b.value,b.base,base,links);
 const [year,m,g]=day.split('-').map(Number),days=new Date(Date.UTC(year,m,0)).getUTCDate();
 return round5(add(x,mul(rat(BigInt(g-1),BigInt(days)),sub(y,x))));
}
// Contractual base must be supplied by the caller: BTP Italia current coupon
// period, BTP€i original reference date (or published reference index).
function coefficient({isin,day,referenceDate,referenceIndex,series,official=null}){
 try{
 const ni=dailyIndex(day,series),ref=referenceIndex!=null?decimal(referenceIndex):rat(dailyIndex(referenceDate,series),100000n);
 const calculated=fmt5(round5(div(rat(ni,100000n),ref)));
 let reference=null;if(official){if(!isin||official.isin!==isin||official.date!==day||official.verified!==true||official.base!==series.base)throw Error('MEF_REFERENCE_UNCONFIRMED');reference=fmt5(round5(decimal(official.value)));}
 return {value:reference!=null&&reference!==calculated?null:calculated,calculated,official:reference,ni:fmt5(ni),status:reference==null?'provisional':reference===calculated?'verified':'conflict'};
 }catch(e){return {value:null,status:'missing',reason:e.message};}
}
// Adapter for structured official extracts. PDF tables are not parsed by
// pretending arbitrary PDF text is CSV: a verified extraction is required.
function parseMefCSV(text,{isin,base,now,sourceUrl}){
 if(!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)||!Number.isInteger(base))throw Error('MEF_SERIES');
 const u=new URL(sourceUrl);if(u.protocol!=='https:'||u.hostname!=='www.dt.mef.gov.it')throw Error('MEF_SOURCE');
 const seen=new Set(),out=[];
 for(const r of csv(text)){if(r.ISIN!==isin||r.BASE!==String(base))throw Error('MEF_SERIES_MISMATCH');const period=date(r.DATE);if(seen.has(period))throw Error('MEF_DUPLICATE');seen.add(period);if(!/^\d+\.\d{5}$/.test(r.CI))throw Error('MEF_PRECISION');out.push({kind:'coefficient',series_key:isin+':'+base,period,source:'MEF',value:positive(r.CI),unit:'ratio',fetched_at:now,quality:'verified',metadata:{sourceUrl}});}
 if(!out.length)throw Error('MEF_EMPTY');return out;
}
// Store adapter: retain original bases, never select an estimated or conflicting month.
function seriesFromStore(store,{series,base,monthBases,links=[],dates,now}){
 const months={};for(const day of dates)for(const k of requiredMonths(day)){const b=monthBases[k];if(!Number.isInteger(b))continue;
 const key=series+':'+b,r=select(store.exact('index',key,k),{expectedPeriod:k,now,priority:series==='FOI'?['ISTAT']:['EUROSTAT']});
 if(r.status==='verified')months[k]={value:r.value,base:b,verified:true};}
 return {months,base,links};
}
module.exports={requiredMonths,dailyIndex,coefficient,parseMefCSV,seriesFromStore};
