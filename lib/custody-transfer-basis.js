'use strict';
// A separate documented tax basis, never a cash flow or a book-cost adjustment.
// Restricted to whole-position EUR equity transfers, same holders, empty target,
// zero documented transfer taxes/losses. Subsequent ordinary sales only.
const {createHash}=require('node:crypto'),S=10n**18n;
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function fail(s){const e=Error(s);e.status=409;throw e;}
function dec(v,signed=false){if(typeof v!=='string'||!(signed?/^-?\d{1,35}(?:\.\d{1,18})?$/:/^\d{1,35}(?:\.\d{1,18})?$/).test(v))fail('CUSTODY_FISCAL_BASIS_DECIMAL');const neg=v.startsWith('-'),[a,b='']=v.replace(/^-/,'').split('.');return (BigInt(a)*S+BigInt(b.padEnd(18,'0')))*(neg?-1n:1n);}
function fmt(n){const a=n<0n?-n:n,f=(a%S).toString().padStart(18,'0').replace(/0+$/,'');return (n<0n?'-':'')+a/S+(f?'.'+f:'');}
function doc(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('CUSTODY_FISCAL_BASIS_DOCUMENT');return v.trim();}
function evidence(v){
 const keys=['sourceFiscalCost','receivedFiscalCost','sourceBasisRef','receivedBasisRef','treatmentRef','confirmNoTaxEffect','confirmFiscalBasisComplete','taxWithheld','lossCreated','lossUsed','taxableOther'];
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k))||v.confirmNoTaxEffect!==true||v.confirmFiscalBasisComplete!==true||['taxWithheld','lossCreated','lossUsed','taxableOther'].some(k=>dec(v[k])!==0n))fail('CUSTODY_FISCAL_BASIS_EVIDENCE');
 return {sourceFiscalCost:fmt(dec(v.sourceFiscalCost)),receivedFiscalCost:fmt(dec(v.receivedFiscalCost)),sourceBasisRef:doc(v.sourceBasisRef),receivedBasisRef:doc(v.receivedBasisRef),treatmentRef:doc(v.treatmentRef),confirmNoTaxEffect:true,confirmFiscalBasisComplete:true,taxWithheld:'0',lossCreated:'0',lossUsed:'0',taxableOther:'0'};
}
function prior(entries,t){return entries.filter(e=>e.movement.instrument_id===t.instrumentId&&[t.from,t.to].includes(e.mapping?.deposit_id)&&e.movement.operation_date<t.date);}
function replay(instruments,entries,calculations){
 const active=new Map(),sales=new Map(),events=new Map(),master=new Map(instruments.map(i=>[i.id,i]));
 if(!entries.some(e=>e.transfer?.basisEvidence))return {positions:[],sales};
 for(let j=0;j<entries.length;j++){
  const e=entries[j],m=e.movement,a=calculations[j],k=JSON.stringify([m.instrument_id,e.mapping?.deposit_id]),t=e.transfer,b=t?.basisEvidence;
  if(b){
   const i=master.get(m.instrument_id),out=m.id===t.out.id,v=evidence(b);
   if(hash(v)!==hash(b)||!i||i.instrument_type!=='Azione'||i.quotation!=='Unità'||i.currency!=='EUR'||!i.isin_held||i.isin_held!==t.basisIsin||!t.destinationRelationshipId||t.destinationRelationshipId===t.relationshipId||t.lifecycle!=null||t.receivedOn!=null&&t.receivedOn!==t.date||t.date<'2021-01-01'||t.date>'2026-12-31'||t.confirmFiscalContinuity!=null||t.receivedCost!=null||t.fiscalBasisRef!=null||b.sourceFiscalCost===t.cost&&b.receivedFiscalCost===t.cost)fail('CUSTODY_FISCAL_BASIS_SCOPE');
   if(out){
    if(active.has(k)||a.qtyBefore!==t.quantity||a.costBefore!==t.cost||hash(prior(entries,t))!==t.basisHistoryDigest||entries.some(x=>x.movement.instrument_id===t.instrumentId&&[t.from,t.to].includes(x.mapping?.deposit_id)&&x.movement.operation_date===t.date&&![t.out.id,t.in.id].includes(x.movement.id)))fail('CUSTODY_FISCAL_BASIS_HISTORY');
    events.set(t.out.id,t);
   }else{
    if(!events.has(t.out.id)||active.has(k)||a.qtyBefore!=='0'||a.costBefore!=='0')fail('CUSTODY_FISCAL_BASIS_DESTINATION');
    active.set(k,{instrumentId:m.instrument_id,depositId:e.mapping.deposit_id,transferId:t.out.id,quantity:dec(t.quantity),cost:dec(b.receivedFiscalCost),documentRef:b.receivedBasisRef});
   }
   continue;
  }
  const p=active.get(k);if(!p)continue;
  if(a.qtyBefore!==fmt(p.quantity))fail('CUSTODY_FISCAL_BASIS_QUANTITY');
  if(m.operation==='Vendita'){
   if(!m.settlement_date||m.settlement_date<m.operation_date||m.import_batch_id!=null||['accrued_eur','issue_discount_eur','tobin_eur'].some(x=>m[x]!=null&&dec(m[x])!==0n))fail('CUSTODY_FISCAL_BASIS_SALE_SCOPE');
   const qty=dec(m.quantity);if(qty<=0n||qty>p.quantity)fail('CUSTODY_FISCAL_BASIS_QUANTITY');
   const removed=qty===p.quantity?p.cost:(p.cost*qty+p.quantity/2n)/p.quantity,proceeds=dec(a.ctv)-dec(a.commission);
   sales.set(m.id,{transferId:p.transferId,removedFiscalCost:fmt(removed),economicCost:fmt(-dec(a.costDelta,true)),expectedOther:fmt(proceeds-removed),economicResult:a.realized,source:p.documentRef});
   p.quantity-=qty;p.cost-=removed;if(p.quantity===0n)active.delete(k);
  }else if(['Dividendo','Commissione/Spesa','Imposta di bollo'].includes(m.operation)&&a.delta==='0'&&a.costDelta==='0'){continue;}
  else fail('CUSTODY_FISCAL_BASIS_UNSUPPORTED_SUCCESSOR');
 }
 return {positions:[...active.values()].map(p=>({...p,quantity:fmt(p.quantity),cost:fmt(p.cost)})),sales};
}
module.exports={evidence,prior,replay};
