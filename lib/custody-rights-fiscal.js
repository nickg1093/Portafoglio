'use strict';
// Deliberately limited to documentary evidence of a zero fiscal impact.
// Nonzero realized amounts, tax or pool movements are NOT certified by this module.
const {projectEvents}=require('./fiscal-ledger');
const S=10n**18n;
function fail(s){const e=Error(s);e.status=409;throw e;}
function amount(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Importo fiscale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function ref(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Documento fiscale non valido.');return v.trim();}
function shape(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Evidenza fiscale non valida.');}
function zero(x){return ['taxWithheld','taxableCapital','taxableOther','lossCreated','lossUsed'].every(k=>amount(x[k])===0n);}
function validateEvidence(event,c,evidence){
 if(event.allocationDate<'2021-01-01'||event.expiryDate>'2026-12-31')fail('Periodo fiscale fuori dal perimetro verificato.');
 if(!Array.isArray(evidence)||evidence.length!==event.legs.length)fail('Evidenza fiscale obbligatoria per tutti i depositi.');
 const byDeposit=new Map();
 for(const x of evidence){
  shape(x,['depositId','relationshipId','documentRef','sourceFiscalCost','retainedFiscalCost','rightsFiscalCost','confirmSameHolders','confirmDocumentedTreatment','taxWithheld','taxableCapital','taxableOther','lossCreated','lossUsed','actions']);
  if(!Number.isSafeInteger(x.depositId)||byDeposit.has(x.depositId))fail('Evidenza fiscale duplicata.');
  byDeposit.set(x.depositId,x);
 }
 const rows=event.legs.map(l=>{
  const x=byDeposit.get(l.depositId),dep=c.deposits.find(d=>d.id===l.depositId),rel=c.relationships.find(r=>r.id===dep?.fiscal_relationship_id);
  if(!x||!rel||rel.regime!=='amministrato'||x.relationshipId!==rel.id||x.confirmSameHolders!==true||x.confirmDocumentedTreatment!==true)fail('Trattamento e rapporto fiscale da documentare.');
  if(amount(x.sourceFiscalCost)!==amount(l.sourceCost)||amount(x.retainedFiscalCost)!==amount(l.retainedCost)||amount(x.rightsFiscalCost)!==amount(l.rightsCostAllocated)||!zero(x))fail('Basi fiscali divergenti o effetti fiscali non nulli.');
  if(!Array.isArray(x.actions)||x.actions.length!==l.actions.length)fail('Evidenze fiscali mancanti per gli eventi dei diritti.');
  const actionRefs=new Map();
  for(const a of x.actions){
   shape(a,['reference','documentRef','costRemoved','costAdded','taxWithheld','taxableCapital','taxableOther','lossCreated','lossUsed']);
   if(actionRefs.has(a.reference))fail('Evidenza fiscale duplicata.');
   actionRefs.set(a.reference,a);
  }
  const actions=l.actions.map(a=>{
   const v=actionRefs.get(a.reference);
   if(!v||amount(v.costRemoved)!==amount(a.costRemoved)||amount(v.costAdded)!==amount(a.costAdded??'0')||!zero(v)||a.economicResult!=='0'||a.tax!=null&&a.tax!=='0')fail('Effetti fiscali non nulli o costo divergente: caso non supportato per il salvataggio.');
   return {reference:a.reference,documentRef:ref(v.documentRef),costRemoved:a.costRemoved,costAdded:a.costAdded??'0',taxWithheld:'0',taxableCapital:'0',taxableOther:'0',lossCreated:'0',lossUsed:'0'};
  });
  return {depositId:l.depositId,relationshipId:rel.id,documentRef:ref(x.documentRef),sourceFiscalCost:l.sourceCost,retainedFiscalCost:l.retainedCost,rightsFiscalCost:l.rightsCostAllocated,confirmSameHolders:true,confirmDocumentedTreatment:true,taxWithheld:'0',taxableCapital:'0',taxableOther:'0',lossCreated:'0',lossUsed:'0',actions};
 });
 return rows;
}
function review(event,c,evidence,staged,accounting){
 if(evidence==null)return {status:'not_determined',ready:false,rows:[],certified:false};
 const rows=validateEvidence(event,c,evidence);
 const byId=new Map(accounting.calculations.map(a=>[a.movementId,a]));
 const pending=staged.map(e=>{
  const m=e.movement,a=byId.get(m.id),x=rows.find(r=>r.depositId===e.mapping.deposit_id),doc=e.rights.actionReference==null?x?.documentRef:x?.actions.find(v=>v.reference===e.rights.actionReference)?.documentRef;
  if(!a||!x||!doc||a.realized!=='0'||a.gross!==a.net||m.actual_tax_eur!=null&&m.actual_tax_eur!=='0')fail('Replay fiscale non coerente con la contabilità.');
  return {event:{sequence:m.sequence_no,date:m.operation_date,scope:String(x.relationshipId),scopeKnown:true,components:[],unresolved:false,mayAffectLosses:false,actualTax:'0'},movementId:m.id,accountId:m.account_id,relationshipId:x.relationshipId,depositId:x.depositId,sourceSequence:m.sequence_no,sourceDate:m.operation_date,cashDate:m.settlement_date,cashDateConfirmed:true,instrumentId:m.instrument_id,operation:m.operation,costsProvisional:false,flags:[],reason:null,source:doc,gross:a.gross,accountingNet:a.net,fttActual:null,fttLegacy:null,fttEstimated:null};
 });
 // Daily sequence in the movement register is globally unique; date/sequence order retained.
 const projection=projectEvents({accounting,pending,asOf:pending.at(-1).event.date,deferOutsidePeriod:true});
 if(projection.deferred.length||projection.rows.length!==staged.length||projection.rows.some(r=>r.effective!=='0'||r.netEffective!==r.gross||r.components.length||r.status!=='calculated'))fail('Proiezione fiscale non coerente.');
 return {status:'documented_restricted_case',ready:true,rows,projection:projection.rows,certified:false};
}
module.exports={review,validateEvidence};
