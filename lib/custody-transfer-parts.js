'use strict';
// Version 2: one documented departure, append-only partial receipts.
// Cumulative rounding preserves the original exact economic cost.
const {createHash}=require('node:crypto'),{date}=require('./market-store');
const S=10n**18n,hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function fail(){throw Error('CUSTODY_TRANSFER_PARTS_EVIDENCE');}
function dec(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail();const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(n){const f=(n%S).toString().padStart(18,'0').replace(/0+$/,'');return n/S+(f?'.'+f:'');}
function doc(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail();return v;}
function day(v){if(date(v)!==v)fail();return v;}
function id(v){if(!Number.isSafeInteger(v)||v<1)fail();return v;}
function remaining(t,through=null){let q=dec(t.quantity),c=dec(t.cost);for(const r of t.receipts){if(through&&r.date>through)break;q-=dec(r.quantity);c-=dec(r.cost);}return {quantity:fmt(q),cost:fmt(c)};}
function allocation(t,quantity){const total=dec(t.quantity),basis=dec(t.cost),rem=remaining(t),q=dec(quantity),left=dec(rem.quantity),used=total-left;if(q<=0n||q>left||total<=0n)fail();return fmt((basis*(used+q)+total/2n)/total-(basis*used+total/2n)/total);}
function validate(t){
 if(t.lifecycle!==2||!Array.isArray(t.receipts)||t.receipts.length>2000||t.basisEvidence!=null||t.sameHolders!==true||t.confirmNoDisposal!==true||t.in!==null||dec(t.quantity)<=0n)fail();
 const cross=t.destinationRelationshipId!=null;
 if(cross){if(t.destinationRelationshipId===t.relationshipId||t.sourceFiscalCost!==t.cost||t.confirmSourceFiscalBasis!==true)fail();doc(t.sourceFiscalRef);}
 else if(t.sourceFiscalCost!=null||t.sourceFiscalRef!=null||t.confirmSourceFiscalBasis!=null)fail();
 const seen=new Set(),ids=new Set([id(t.out.id)]);let prior=day(t.date),recorded=t.recordedAt,q=0n,c=0n;
 for(const r of t.receipts){
  if(Object.keys(r).some(k=>!['id','revision','date','quantity','cost','receiptRef','source','reason','actor','recordedAt','receivedFiscalCost','fiscalBasisRef','confirmFiscalContinuity'].includes(k))||day(r.date)<=t.date||r.date<prior||r.recordedAt<recorded||ids.has(id(r.id))||seen.has(doc(r.receiptRef))||typeof r.revision!=='string'||!r.revision)fail();
  for(const k of ['source','reason','actor','recordedAt'])doc(r[k]);
  const next=dec(r.quantity),total=dec(t.quantity),basis=dec(t.cost);if(next<=0n||q+next>total||dec(r.cost)!==(basis*(q+next)+total/2n)/total-c)fail();
  if(cross){if(r.confirmFiscalContinuity!==true||r.receivedFiscalCost!==r.cost)fail();doc(r.fiscalBasisRef);}
  else if(r.confirmFiscalContinuity!=null||r.receivedFiscalCost!=null||r.fiscalBasisRef!=null)fail();
  q+=next;c+=dec(r.cost);prior=r.date;recorded=r.recordedAt;ids.add(r.id);seen.add(r.receiptRef);
 }
 const done=q===dec(t.quantity),last=t.receipts.at(-1);if(t.status!==(done?'received':'pending')||t.receivedOn!==(done?last.date:null)||t.receiptRef!==(done?last.receiptRef:null))fail();
 return t;
}
function append(t,r){const receipts=[...t.receipts,r],done=dec(remaining(t).quantity)===dec(r.quantity);return {...t,receipts,status:done?'received':'pending',receivedOn:done?r.date:null,receiptRef:done?r.receiptRef:null};}
function audit(old,t,a){
 validate(t);
 if(a.action==='open'){if(old||t.receipts.length||a.actor!==t.actor||a.occurred_at!==t.recordedAt)fail();}
 else if(a.action==='receive'){const r=t.receipts.at(-1);if(!old||old.lifecycle!==2||old.status!=='pending'||!r||t.receipts.length!==old.receipts.length+1||hash(append(old,r))!==hash(t)||a.actor!==r.actor||a.occurred_at!==r.recordedAt)fail();}
 else fail();
}
function fingerprint(t,m){const out=m.id===t.out.id,r=out?null:t.receipts.find(r=>r.id===m.id);return ['lifecycle_v2',t.out,t.instrumentId,t.from,t.to,t.relationshipId,t.destinationRelationshipId??null,t.date,t.quantity,t.cost,t.sourceRef,t.sourceFiscalCost??null,t.sourceFiscalRef??null,r];}
module.exports={remaining,allocation,validate,append,audit,fingerprint};
