'use strict';
// A documented zero-tax return of capital, not a tax-law classification.
const {projectEvents}=require('./fiscal-ledger');
const S=10n**18n;
function fail(s){const e=Error(s);e.status=409;throw e;}
function amount(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Importo fiscale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function ref(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Documento fiscale non valido.');return v.trim();}
function review(event,c,evidence,staged,accounting){
 if(evidence==null)return {status:'not_determined',ready:false,rows:[],certified:false};
 if(event.date<'2021-01-01'||event.date>'2026-12-31')fail('Periodo fiscale fuori dal perimetro verificato.');
 if(!Array.isArray(evidence)||evidence.length!==event.legs.length)fail('Evidenza fiscale obbligatoria per tutti i depositi.');
 const byDeposit=new Map();
 for(const x of evidence){
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!['depositId','relationshipId','documentRef','sourceFiscalCost','residualFiscalCost','capitalReturned','taxWithheld','taxableCapital','taxableOther','lossCreated','lossUsed','confirmSameHolders','confirmCapitalOnly'].includes(k))||!Number.isSafeInteger(x.depositId)||byDeposit.has(x.depositId))fail('Evidenza fiscale non valida o duplicata.');
  byDeposit.set(x.depositId,x);
 }
 const rows=event.legs.map(l=>{
  const x=byDeposit.get(l.depositId),dep=c.deposits.find(d=>d.id===l.depositId),rel=c.relationships.find(r=>r.id===dep?.fiscal_relationship_id);
  if(!x||!rel||rel.regime!=='amministrato'||x.relationshipId!==rel.id||x.confirmSameHolders!==true||x.confirmCapitalOnly!==true)fail('Natura del rimborso e rapporto fiscale da documentare.');
  if(amount(x.sourceFiscalCost)!==amount(l.sourceCost)||amount(x.residualFiscalCost)!==amount(l.costAfter)||amount(x.capitalReturned)!==amount(l.gross))fail('Base fiscale divergente: caso non supportato.');
  if(amount(l.tax)!==0n||['taxWithheld','taxableCapital','taxableOther','lossCreated','lossUsed'].some(k=>amount(x[k])!==0n))fail('Ritenute o basi imponibili non nulle: caso non supportato per il salvataggio.');
  return {depositId:l.depositId,relationshipId:rel.id,documentRef:ref(x.documentRef),sourceFiscalCost:l.sourceCost,residualFiscalCost:l.costAfter,capitalReturned:l.gross,taxWithheld:'0',taxableCapital:'0',taxableOther:'0',lossCreated:'0',lossUsed:'0',confirmSameHolders:true,confirmCapitalOnly:true};
 });
 if(event.status==='pending')return {status:'documented_pending_settlement',ready:true,rows,projection:[],certified:false};
 const byId=new Map(accounting.calculations.map(a=>[a.movementId,a])),pending=staged.map(e=>{
  const m=e.movement,a=byId.get(m.id),l=event.legs.find(x=>x.id===m.id),x=rows.find(r=>r.depositId===e.mapping.deposit_id);
  if(!a||!l||!x||a.gross!==l.gross||a.net!==l.net||a.realized!=='0'||a.delta!=='0')fail('Replay fiscale non coerente con la contabilità.');
  return {event:{sequence:m.sequence_no,date:m.settlement_date,scope:String(x.relationshipId),scopeKnown:true,components:[],unresolved:false,mayAffectLosses:false,actualTax:'0'},movementId:m.id,accountId:m.account_id,relationshipId:x.relationshipId,depositId:x.depositId,sourceSequence:m.sequence_no,sourceDate:event.date,cashDate:m.settlement_date,cashDateConfirmed:true,instrumentId:m.instrument_id,operation:m.operation,costsProvisional:false,flags:[],reason:null,source:x.documentRef,gross:l.gross,accountingNet:l.net,fttActual:null,fttLegacy:null,fttEstimated:null};
 });
 const projection=projectEvents({accounting,pending,asOf:event.settlementDate??event.date,deferOutsidePeriod:true});
 if(projection.deferred.length||projection.rows.length!==staged.length||projection.rows.some(r=>r.effective!=='0'||r.netEffective!==event.legs.find(l=>l.id===r.movementId)?.net||r.components.length||r.status!=='calculated'))fail('Proiezione fiscale non coerente.');
 return {status:'documented_restricted_case',ready:true,rows,projection:projection.rows,certified:false};
}
module.exports={review};
