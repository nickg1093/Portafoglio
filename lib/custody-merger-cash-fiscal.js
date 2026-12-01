'use strict';
// Documented fiscal allocation of mixed share/cash exchange and explicit order; no automatic classification.
const {fiscalSignature}=require('./custody-rights-fiscal');
const S=10n**18n;
function fail(s){const e=Error(s);e.status=409;throw e;}
function amount(v,signed=false){if(typeof v!=='string'||!(signed?/^-?\d{1,35}(?:\.\d{1,18})?$/:/^\d{1,35}(?:\.\d{1,18})?$/).test(v))fail('Importo fiscale non valido.');const neg=v.startsWith('-'),[a,b='']=v.replace(/^-/,'').split('.');return (BigInt(a)*S+BigInt(b.padEnd(18,'0')))*(neg?-1n:1n);}
function fmt(n){const a=n<0n?-n:n,f=(a%S).toString().padStart(18,'0').replace(/0+$/,'');return (n<0n?'-':'')+a/S+(f?'.'+f:'');}
function validateEvidence(event,c,evidence){
 if(event.date<'2021-01-01'||event.date>'2026-12-31')fail('Periodo fiscale fuori dal perimetro verificato.');
 if(!Array.isArray(evidence)||evidence.length!==event.legs.length)fail('Documentare fiscalmente tutti i depositi.');
 const byDeposit=new Map(),seq=new Map();
 for(const x of evidence){
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!['depositId','relationshipId','documentRef','sequence','sourceFiscalCost','removedFiscalCost','residualFiscalCost','taxableOther','taxWithheld','lossCreated','lossUsed','confirmSameHolders','confirmDocumentedTreatment','treatment'].includes(k))||!Number.isSafeInteger(x.depositId)||byDeposit.has(x.depositId))fail('Evidenza fiscale non valida o duplicata.');
  byDeposit.set(x.depositId,x);
 }
 return event.legs.map(l=>{
  const x=byDeposit.get(l.depositId),d=c.deposits.find(v=>v.id===l.depositId),r=c.relationships.find(v=>v.id===d?.fiscal_relationship_id);
  if(!x||!r||r.regime!=='amministrato'||x.relationshipId!==r.id||x.confirmSameHolders!==true||x.confirmDocumentedTreatment!==true||typeof x.documentRef!=='string'||!x.documentRef.trim()||x.documentRef.length>500||/[\u0000-\u001f\u007f]/.test(x.documentRef))fail('Rapporto e trattamento fiscale da documentare.');
  if(!Number.isSafeInteger(x.sequence)||x.sequence<1||x.sequence<=(seq.get(r.id)??0))fail('Ordine fiscale documentato non coerente con le gambe del rapporto.');
  seq.set(r.id,x.sequence);
  const basis=amount(x.taxableOther,true),tax=amount(x.taxWithheld),used=amount(x.lossUsed),created=amount(x.lossCreated);
  if(amount(x.sourceFiscalCost)!==amount(l.sourceCost)||amount(x.removedFiscalCost)!==amount(l.cashBasis)||amount(x.residualFiscalCost)!==amount(l.transferredCost)||basis!==amount(l.economicResult,true)||tax!==amount(l.cash?.tax??'0'))fail('Basi fiscali o ritenuta divergenti.');
  if(basis===0n){if(tax||used||created)fail('Effetti fiscali non nulli per base zero.');}
  else if(x.treatment!=='ordinary_other'||basis<0n&&(created!==-basis||used||tax)||basis>0n&&(created||used>basis))fail('Trattamento ordinario e compensazioni da documentare.');
  return {depositId:l.depositId,relationshipId:r.id,documentRef:x.documentRef.trim(),sequence:x.sequence,sourceFiscalCost:l.sourceCost,removedFiscalCost:l.cashBasis,residualFiscalCost:l.transferredCost,taxableOther:fmt(basis),taxWithheld:fmt(tax),lossCreated:fmt(created),lossUsed:fmt(used),confirmSameHolders:true,confirmDocumentedTreatment:true,...(basis!==0n?{treatment:'ordinary_other'}:{})};
 });
}
function verifyProjection(rows,entries){
 if(rows.length!==entries.length)fail('Proiezione fiscale incompleta.');
 for(const e of entries){const l=e.boot.legs.find(x=>x.outId===e.movement.id||x.inId===e.movement.id),v=e.bootFiscal,r=rows.find(x=>x.movementId===e.movement.id),cash=l.outId===e.movement.id?l.cash:null;
  if(!r||!v||r.status!=='calculated'||r.actual!==v.taxWithheld||r.estimated!==v.taxWithheld||r.effective!==v.taxWithheld||r.created!==v.lossCreated||r.used!==v.lossUsed||r.gross!==(cash?.gross??'0')||r.netEffective!==(cash?.net??'0'))fail('Proiezione fiscale non coerente con ritenute e minusvalenze documentate.');
 }
}
const poolSignature=r=>r.certificates.map(x=>[x.relationshipId,x.status,x.losses]);
const transferSignature=r=>r.transfers.map(x=>[x.id,x.status,x.legs]);
const signatures=rows=>rows.map(fiscalSignature).sort((a,b)=>a[0]-b[0]);
function review(db,event,c,evidence,staged,ordered,asOf){
 if(evidence==null)return {status:'not_determined',ready:false,rows:[],certified:false};
 const rows=validateEvidence(event,c,evidence),engine=require('./custody-fiscal'),original=engine.project(db,asOf),ids=new Set(staged.map(e=>e.movement.id));
 const decorated=staged.map(e=>({...e,bootFiscal:legEvidence(e,rows)})),map=new Map(decorated.map(e=>[e.movement.id,e]));
 const scopes=new Set(rows.filter(x=>x.taxableOther!=='0').map(x=>x.relationshipId));
 const harmless=new Set(['Acquisto','Frazionamento','Commissione/Spesa','Imposta di bollo','Versamento','Prelievo','Trasferimento uscita','Trasferimento entrata','Trasferimento titoli uscita','Trasferimento titoli entrata','Concambio titoli uscita','Concambio titoli entrata','Scissione costo uscita','Scissione titoli entrata','Rimborso parziale capitale']);
 for(const id of scopes){
  const cert=original.certificates.find(x=>x.relationshipId===id);
  if(cert?.status!=='calculated'||cert.certificate.asOf>=event.date)fail('Zainetto fiscale documentato e antecedente obbligatorio.');
  if(original.rows.some(r=>[event.date,event.settlementDate??event.date].includes(r.fiscalDate)&&(r.relationshipId==null||r.relationshipId===id)&&!harmless.has(r.operation)))fail('Ordine fiscale intragiornaliero da riconciliare separatamente.');
 }
 const result=engine.project(db,asOf,{entries:ordered.map(e=>map.get(e.movement.id)??e)}),projection=result.rows.filter(x=>ids.has(x.movementId));
 verifyProjection(projection,decorated);
 const existing=signatures(original.rows);
 if(JSON.stringify(existing)!==JSON.stringify(signatures(result.rows.filter(x=>!ids.has(x.movementId))))||JSON.stringify(transferSignature(original))!==JSON.stringify(transferSignature(result)))fail('Effetti fiscali su eventi esistenti: riconciliazione congiunta obbligatoria.');
 const pools=poolSignature(result);
 if(result.certificates.some(x=>scopes.has(x.relationshipId)&&x.status!=='calculated')||JSON.stringify(pools.filter(x=>!scopes.has(x[0])))!==JSON.stringify(poolSignature(original).filter(x=>!scopes.has(x[0]))))fail('Zainetto fiscale non riconciliato.');
 return {status:'documented_restricted_case',ready:true,rows,projection,reconciliation:{asOf,existing,affected:signatures(projection),pools,transfers:transferSignature(result)},certified:false};
}
function verifyCommit(result,entries,proof){
 const ids=new Set(entries.map(e=>e.movement.id)),rows=result.rows.filter(x=>ids.has(x.movementId));verifyProjection(rows,entries);
 if(JSON.stringify([signatures(rows),signatures(result.rows.filter(x=>!ids.has(x.movementId))),poolSignature(result),transferSignature(result)])!==JSON.stringify([proof.affected,proof.existing,proof.pools,proof.transfers]))fail('Proiezione fiscale cambiata: registrazione annullata.');
}
function legEvidence(e,rows){const x=rows.find(x=>x.depositId===e.mapping.deposit_id);if(!x)fail('Evidenza fiscale mancante.');return e.movement.operation==='Concambio con conguaglio entrata'?{...x,taxableOther:'0',taxWithheld:'0',lossCreated:'0',lossUsed:'0'}:x;}
module.exports={validateEvidence,review,verifyCommit,legEvidence};
