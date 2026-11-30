'use strict';
const {date,positive}=require('./market-store');
const S=10n**24n;
function d(v,zero=false){if(zero&&typeof v==='string'&&/^0+(?:\.0+)?$/.test(v))return 0n;const [a,b='']=positive(v).split('.');return BigInt(a)*S+BigInt(b.padEnd(24,'0'));}
const round=(n,q)=>(n+q/2n)/q;
const fmt=n=>{const f=(n%S).toString().padStart(24,'0').replace(/0+$/,'');return n/S+(f?'.'+f:'');};
function exact(row,day,unit,{allowProvisional=false}={}){
 if(!row||row.period!==day||row.unit!==unit||row.stale===true||['missing','conflict','estimated','stale'].includes(row.status)||row.verified===false&&!allowProvisional||!(row.verified===true||row.quality==='verified'||allowProvisional&&row.quality==='provisional'))return null;
 return d(row.value);
}
// Price in trading currency, per unit or per 100 nominal. Clean prices only.
// Bond rateo per 100 nominal is already indexed as applicable; CI applied only to clean.
// Dirty quote or bond-specific treatment must be normalized by the contract adapter first.
function valueHolding(h,day,{allowProvisional=false}={}){
 date(day);const qty=d(h.quantity,true);if(qty===0n)return {value:'0',status:'verified'};
 const missing=reason=>({value:null,status:'missing',reason});
 if(!['unit','nominal100'].includes(h.quotation)||!/^[A-Z]{3}$/.test(h.currency))throw Error('VALUATION_IDENTITY');
 const p=exact(h.price,day,h.quotation,{allowProvisional});if(p===null)return missing('PRICE_MISSING');
 if(h.price?.metadata?.splitAdjustment==='unverified'||h.price?.metadata_json&&JSON.parse(h.price.metadata_json).splitAdjustment==='unverified')return missing('PRICE_SPLIT_BASIS_UNCONFIRMED');
 let fx=S;if(h.currency!=='EUR'){fx=exact(h.fx,day,'units_per_eur',{allowProvisional});if(fx===null)return missing('FX_MISSING');}
 let ci=S,accrued=0n;
 if(h.quotation==='nominal100'){
  if(h.rateo?.date!==day||h.rateo?.verified!==true||h.rateo.value==null)return missing('ACCRUAL_MISSING');
  accrued=d(h.rateo.value,true);
  if(h.indexed){if(h.coefficient?.date!==day||h.coefficient.status!=='verified'||h.coefficient.value==null)return missing('INDEXATION_MISSING');ci=d(h.coefficient.value);}
 }else if(h.indexed)return missing('INDEXED_UNIT_CONTRACT_UNSUPPORTED');
 const dirty=round(p*ci,S)+accrued;
 const value=round(qty*dirty,(h.quotation==='nominal100'?100n:1n)*fx)*1n;
 // qty and price are both scaled, denominator fx is scaled, so result scaled.
 const verified=[h.price,h.currency==='EUR'?null:h.fx].filter(Boolean).every(x=>x.verified===true||x.quality==='verified');
 return {value:fmt(value),status:verified?'verified':'provisional'};
}
function valueScope(holdings,day,opts){
 let sum=0n;const missing=[];let provisional=false;
 for(const h of holdings){const r=valueHolding(h,day,opts);if(r.value===null){missing.push({id:h.id,reason:r.reason});continue;}sum+=d(r.value,true);if(r.status!=='verified')provisional=true;}
 return {date:day,value:missing.length?null:fmt(sum),partial:fmt(sum),status:missing.length?'missing':provisional?'provisional':'verified',missing};
}
// Reconstruct EOD securities-only history from ledger quantity deltas. Caller
// supplies chronological operations (trade-date basis), confirmed beginning
// quantities and price/rateo/FX metadata. No cash, no intraday claims.
function* dailyHistory({instruments,changes,days,opening={},resolve}){
 const map=new Map(instruments.map(i=>[i.id,i])),qty=new Map();
 for(const [id,v] of opening instanceof Map?opening:Object.entries(opening)){const key=map.has(id)?id:Number(id);if(!map.has(key))throw Error('UNKNOWN_INSTRUMENT');qty.set(key,d(v,true));}
 const it=changes[Symbol.iterator]();let next=it.next(),last=null;
 for(const day of days){date(day);if(last&&day<=last)throw Error('HISTORY_ORDER');last=day;
  while(!next.done&&next.value.date<=day){const r=next.value;date(r.date);if(!map.has(r.id))throw Error('UNKNOWN_INSTRUMENT');const raw=r.delta;if(typeof raw!=='string')throw Error('QUANTITY_REQUIRED');const delta=d(raw.replace(/^-/,'') ,true)*(raw.startsWith('-')?-1n:1n);const q=(qty.get(r.id)||0n)+delta;if(q<0n)throw Error('NEGATIVE_HOLDING');qty.set(r.id,q);next=it.next();if(!next.done&&next.value.date<r.date)throw Error('MOVEMENT_ORDER');}
  const hs=[];for(const [id,q] of qty){if(!q)continue;const i=map.get(id);const data=resolve(i,day)||{};const meta=data.price?.metadata??(data.price?.metadata_json?JSON.parse(data.price.metadata_json):{});hs.push({...data,price:meta.priceType==='close'||meta.priceType==='officialClose'?data.price:null,id,quantity:fmt(q),currency:i.currency,quotation:i.quotation,indexed:i.indexed===true});}
  const r=valueScope(hs,day);yield {...r,timing:'endOfDay',basis:'tradeDate',exactTwrCheckpoint:false};
 }
}
// Existing performanceReport expects market-valued pre-flow checkpoints with
// source movement keys. EOD reconstructions may be shown separately but cannot
// silently become exact TWR checkpoints.
function twrInputs({start,end,checkpoints,orderVerified=false,source,taxBasis}){
 if(!source||start?.timing!=='prePeriod'||end?.timing!=='postPeriod'||start?.status!=='verified'||end?.status!=='verified'||start.value==null||end.value==null)return null;
 if(!Array.isArray(checkpoints)||checkpoints.some(c=>c.timing!=='preFlow'||c.status!=='verified'||!c.key||c.value==null))return null;
 if(new Set(checkpoints.map(c=>c.key)).size!==checkpoints.length)throw Error('DUPLICATE_CHECKPOINT');
 return {start:start.value,end:end.value,basis:'market',verified:true,source,taxBasis,orderVerified,checkpoints:checkpoints.map(c=>({key:c.key,before:c.value}))};
}
module.exports={valueHolding,valueScope,dailyHistory,twrInputs};
