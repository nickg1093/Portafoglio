'use strict';
// A documented restricted case, not an automatic tax exemption or legal classification.
const {projectEvents}=require('./fiscal-ledger');
const S=10n**18n;
function fail(message){const e=Error(message);e.status=409;throw e;}
function amount(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Importo fiscale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function ref(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Documento fiscale non valido.');return v.trim();}
function review(event, context, evidence, staged, accounting,{spinoff=false}={}){
 if(evidence==null)return {status:'not_determined',ready:false,rows:[],certified:false};
 if(event.date<'2021-01-01'||event.date>'2026-12-31')fail('Periodo fiscale fuori dal perimetro verificato.');
 if(!Array.isArray(evidence)||evidence.length!==event.legs.length)fail('Evidenza fiscale obbligatoria per tutti i depositi.');
 const byDeposit=new Map();
 for(const x of evidence){
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!['depositId','relationshipId','documentRef','sourceFiscalCost','receivedFiscalCost','taxWithheld','realizedTaxable','lossCreated','lossUsed','confirmContinuity','confirmSameHolders',...(spinoff?['sourceFiscalCostAfter']:[])].includes(k))||!Number.isSafeInteger(x.depositId)||byDeposit.has(x.depositId))fail('Evidenza fiscale non valida o duplicata.');
  byDeposit.set(x.depositId,x);
 }
 const rows=event.legs.map(l=>{
  const x=byDeposit.get(l.depositId),dep=context.deposits.find(d=>d.id===l.depositId),rel=context.relationships.find(r=>r.id===dep?.fiscal_relationship_id);
  if(!x||!rel||rel.regime!=='amministrato'||x.relationshipId!==rel.id||x.confirmContinuity!==true||x.confirmSameHolders!==true)fail('Continuità fiscale e intestatari da documentare.');
  const allocated=spinoff?l.allocatedCost:l.transferredCost;
  if(amount(x.sourceFiscalCost)!==amount(l.sourceCost)||amount(x.receivedFiscalCost)!==amount(allocated)||spinoff&&amount(x.sourceFiscalCostAfter)!==amount(l.sourceCostAfter))fail('Base fiscale divergente: caso non supportato.');
  if(['taxWithheld','realizedTaxable','lossCreated','lossUsed'].some(k=>amount(x[k])!==0n))fail('Evento fiscalmente non neutro: caso non supportato.');
  return {depositId:l.depositId,relationshipId:rel.id,documentRef:ref(x.documentRef),sourceFiscalCost:l.sourceCost,receivedFiscalCost:allocated,...(spinoff?{sourceFiscalCostAfter:l.sourceCostAfter}:{}),taxWithheld:'0',realizedTaxable:'0',lossCreated:'0',lossUsed:'0',confirmContinuity:true,confirmSameHolders:true};
 });
 const byId=new Map(accounting.calculations.map(a=>[a.movementId,a])),pending=staged.map(e=>{
  const m=e.movement,a=byId.get(m.id),x=rows.find(r=>r.depositId===e.mapping.deposit_id);
  if(!a||!x||a.gross!=='0'||a.net!=='0'||a.realized!=='0')fail('Replay fiscale non coerente con la contabilità.');
  // The documented no-tax case is projected only here. Never infer it from the operation label.
  return {event:{sequence:m.sequence_no,date:event.date,scope:String(x.relationshipId),scopeKnown:true,components:[],unresolved:false,mayAffectLosses:false,actualTax:'0'},movementId:m.id,accountId:null,relationshipId:x.relationshipId,depositId:x.depositId,sourceSequence:m.sequence_no,sourceDate:event.date,cashDate:event.date,cashDateConfirmed:true,instrumentId:m.instrument_id,operation:m.operation,costsProvisional:false,flags:[],reason:null,source:x.documentRef,gross:'0',accountingNet:'0',fttActual:null,fttLegacy:null,fttEstimated:null};
 });
 const projection=projectEvents({accounting,pending,asOf:event.date,deferOutsidePeriod:true});
 if(projection.deferred.length||projection.rows.length!==staged.length||projection.rows.some(r=>r.effective!=='0'||r.netEffective!=='0'||r.components.length||r.status==='pending'||r.status==='reconcile'))fail('Proiezione fiscale non coerente.');
 return {status:'documented_restricted_case',ready:true,rows,projection:projection.rows,certified:false};
}
module.exports={review};
