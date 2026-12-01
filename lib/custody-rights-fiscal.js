'use strict';
// Only explicitly documented bases, ordinary other-income treatment and actual cash.
// No legal classification is inferred from the instrument or the economic result.
const {projectEvents}=require('./fiscal-ledger');
const S=10n**18n;
function fail(s){const e=Error(s);e.status=409;throw e;}
function amount(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Importo fiscale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function signed(v){if(typeof v!=='string')fail('Importo fiscale non valido.');return v.startsWith('-')?-amount(v.slice(1)):amount(v);}
function fmt(v){const n=v<0n?-v:v,b=(n%S).toString().padStart(18,'0').replace(/0+$/,'');return (v<0n?'-':'')+n/S+(b?'.'+b:'');}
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
   shape(a,['reference','documentRef','costRemoved','costAdded','taxWithheld','taxableCapital','taxableOther','lossCreated','lossUsed','treatment']);
   if(actionRefs.has(a.reference))fail('Evidenza fiscale duplicata.');
   actionRefs.set(a.reference,a);
  }
  const actions=l.actions.map(a=>{
   const v=actionRefs.get(a.reference);
   if(!v||amount(v.costRemoved)!==amount(a.costRemoved)||amount(v.costAdded)!==amount(a.costAdded??'0'))fail('Costo fiscale divergente: caso non supportato.');
   const basis=signed(v.taxableOther),actual=amount(v.taxWithheld),used=amount(v.lossUsed),created=amount(v.lossCreated);
   if(amount(v.taxableCapital)!==0n||actual!==amount(a.tax??'0')||basis!==signed(a.economicResult)||a.type==='exercise'&&basis!==0n)fail('Effetti fiscali non nulli o base divergente non documentata.');
   if(basis===0n){if(actual!==0n||used!==0n||created!==0n)fail('Effetti fiscali non nulli per un evento a base zero.');}
   else if(v.treatment!=='ordinary_other'||basis<0n&&(created!==-basis||used!==0n||actual!==0n)||basis>0n&&(created!==0n||used>basis))fail('Trattamento ordinario e utilizzo o creazione minusvalenze da documentare.');
   return {reference:a.reference,documentRef:ref(v.documentRef),costRemoved:a.costRemoved,costAdded:a.costAdded??'0',taxWithheld:fmt(actual),taxableCapital:'0',taxableOther:fmt(basis),lossCreated:fmt(created),lossUsed:fmt(used),...(basis!==0n?{treatment:'ordinary_other'}:{})};
  });
  return {depositId:l.depositId,relationshipId:rel.id,documentRef:ref(x.documentRef),sourceFiscalCost:l.sourceCost,retainedFiscalCost:l.retainedCost,rightsFiscalCost:l.rightsCostAllocated,confirmSameHolders:true,confirmDocumentedTreatment:true,taxWithheld:'0',taxableCapital:'0',taxableOther:'0',lossCreated:'0',lossUsed:'0',actions};
 });
 return rows;
}
function effectFor(e,operation){if(!e||!['Vendita diritti','Scadenza diritti'].includes(operation)||e.taxableOther==='0')return null;return {basis:e.taxableOther,actual:e.taxWithheld,used:e.lossUsed,created:e.lossCreated};}
function review(event,c,evidence,staged,accounting,{db,ordered,asOf}={}){
 if(evidence==null)return {status:'not_determined',ready:false,rows:[],certified:false};
 const rows=validateEvidence(event,c,evidence);
 const byId=new Map(accounting.calculations.map(a=>[a.movementId,a]));
 const decorated=staged.map(e=>{const x=rows.find(r=>r.depositId===e.mapping.deposit_id),ev=x?.actions.find(v=>v.reference===e.rights.actionReference),effect=effectFor(ev,e.movement.operation);return {...e,rights:{...e.rights,fiscalDocument:e.rights.actionReference==null?x.documentRef:ev.documentRef,...(effect?{fiscalEffect:effect}:{})}};});
 const taxable=decorated.filter(e=>e.rights.fiscalEffect);
 if(taxable.length){
  if(!db||!ordered||!asOf)fail('Replay fiscale completo obbligatorio.');
  const engine=require('./custody-fiscal'),original=engine.project(db,asOf),byId=new Map(decorated.map(e=>[e.movement.id,e]));
  const scopes=new Set(taxable.map(e=>rows.find(x=>x.depositId===e.mapping.deposit_id).relationshipId));
  // A fiscal ordering across independent documents on the same day is not invented.
  for(const e of taxable){const rel=rows.find(x=>x.depositId===e.mapping.deposit_id).relationshipId;
   if(original.rows.some(r=>[e.movement.operation_date,e.movement.settlement_date].includes(r.fiscalDate)&&(r.relationshipId==null||r.relationshipId===rel)&&(!['Acquisto','Frazionamento','Commissione/Spesa','Imposta di bollo','Versamento','Prelievo','Trasferimento uscita','Trasferimento entrata','Trasferimento titoli uscita','Trasferimento titoli entrata','Concambio titoli uscita','Concambio titoli entrata','Scissione costo uscita','Scissione titoli entrata','Rimborso parziale capitale'].includes(r.operation))))fail('Ordine fiscale intragiornaliero da riconciliare separatamente.');
   const cert=original.certificates.find(x=>x.relationshipId===rel);
   if(cert?.status!=='calculated'||cert.certificate.asOf>=e.movement.operation_date)fail('Zainetto fiscale documentato e antecedente obbligatorio.');
  }
  const projected=engine.project(db,asOf,{entries:ordered.map(e=>byId.get(e.movement.id)??e)});
  const ids=new Set(decorated.map(e=>e.movement.id)),projection=projected.rows.filter(r=>ids.has(r.movementId));
  verifyProjection(projection,decorated);
  const oldRows=original.rows.map(fiscalSignature).sort((a,b)=>a[0]-b[0]),existing=projected.rows.filter(r=>!ids.has(r.movementId)).map(fiscalSignature).sort((a,b)=>a[0]-b[0]);
  if(JSON.stringify(oldRows)!==JSON.stringify(existing)||JSON.stringify(original.transfers.map(x=>[x.id,x.status,x.legs]))!==JSON.stringify(projected.transfers.map(x=>[x.id,x.status,x.legs])))fail('Effetti fiscali su eventi esistenti: riconciliazione congiunta obbligatoria.');
  const pools=projected.certificates.filter(x=>scopes.has(x.relationshipId));if(pools.length!==scopes.size||pools.some(x=>x.status!=='calculated'))fail('Zainetto fiscale non riconciliato.');
  return {status:'documented_restricted_case',ready:true,rows,projection,reconciliation:{asOf,existing:oldRows,affected:projection.map(fiscalSignature).sort((a,b)=>a[0]-b[0]),pools:pools.map(x=>[x.relationshipId,x.status,x.losses])},certified:false};
 }
 const pending=staged.map(e=>{
  const m=e.movement,a=byId.get(m.id),x=rows.find(r=>r.depositId===e.mapping.deposit_id),doc=e.rights.actionReference==null?x?.documentRef:x?.actions.find(v=>v.reference===e.rights.actionReference)?.documentRef;
  if(!a||!x||!doc||a.realized!=='0'||a.gross!==a.net||m.actual_tax_eur!=null&&m.actual_tax_eur!=='0')fail('Replay fiscale non coerente con la contabilità.');
  return {event:{sequence:m.sequence_no,date:m.settlement_date,scope:String(x.relationshipId),scopeKnown:true,components:[],unresolved:false,mayAffectLosses:false,actualTax:'0'},movementId:m.id,accountId:m.account_id,relationshipId:x.relationshipId,depositId:x.depositId,sourceSequence:m.sequence_no,sourceDate:m.operation_date,cashDate:m.settlement_date,cashDateConfirmed:true,instrumentId:m.instrument_id,operation:m.operation,costsProvisional:false,flags:[],reason:null,source:doc,gross:a.gross,accountingNet:a.net,fttActual:null,fttLegacy:null,fttEstimated:null};
 });
 // Daily sequence in the movement register is globally unique; date/sequence order retained.
 const projection=projectEvents({accounting,pending,asOf:pending.map(x=>x.event.date).sort().at(-1),deferOutsidePeriod:true});
 if(projection.deferred.length||projection.rows.length!==staged.length||projection.rows.some(r=>r.effective!=='0'||r.netEffective!==r.gross||r.components.length||r.status!=='calculated'))fail('Proiezione fiscale non coerente.');
 return {status:'documented_restricted_case',ready:true,rows,projection:projection.rows,certified:false};
}
function fiscalSignature(r){return [r.movementId,r.actual,r.estimated,r.effective,r.used,r.created,r.status,r.netEffective,r.evidenceStatus,r.reason,r.reconciliation];}
function verifyProjection(rows,entries){
 if(rows.length!==entries.length)fail('Proiezione fiscale incompleta.');
 for(const e of entries){const r=rows.find(x=>x.movementId===e.movement.id),v=e.rights.fiscalEffect??{actual:'0',used:'0',created:'0'};
  if(!r||r.status!=='calculated'||r.actual!==v.actual||r.estimated!==v.actual||r.effective!==v.actual||r.used!==v.used||r.created!==v.created||r.netEffective!==e.rights.expected.net||r.gross!==e.rights.expected.gross)fail('Proiezione fiscale non coerente con ritenute e minusvalenze documentate.');
 }
}
module.exports={review,validateEvidence,effectFor,fiscalSignature,verifyProjection};
