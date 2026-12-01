'use strict';
// Parallel replay on explicitly mapped custody positions. It does NOT replace
// v2 ledger consumers. Never derive custody from a cash account or institution name.
const {createHash}=require('node:crypto');
const {replay,historicalMovement}=require('./ledger');
const S=10n**18n;
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function dec(v){if(typeof v!=='string'||!/^[-+]?\d+(?:\.\d{1,18})?$/.test(v))throw Error('CUSTODY_DECIMAL');const [a,b='']=v.replace(/^[-+]/,'').split('.');return (BigInt(a)*S+BigInt(b.padEnd(18,'0')))*(v.startsWith('-')?-1n:1n);}
function fmt(n){if(n==null)return null;const a=n<0n?-n:n,f=(a%S).toString().padStart(18,'0').replace(/0+$/,'');return (n<0n?'-':'')+a/S+(f?'.'+f:'');}
const add=(a,b)=>a==null||b==null?null:a+b;
const amount=v=>v==null?null:dec(v);
const CORPORATE_SPLIT='custody_corporate_split_v1',CORPORATE_MARKER='Evento societario documentato v1';
const SECURITY_TRANSFER='custody_security_transfer_v1',transferOps=new Set(['Trasferimento titoli uscita','Trasferimento titoli entrata']);
const MERGER='custody_merger_v1',SPINOFF='custody_spinoff_v1';
const BOOT='custody_merger_cash_v1',bootOps=new Set(['Concambio con conguaglio uscita','Concambio con conguaglio entrata']);
const mergerOps=new Set(['Concambio titoli uscita','Concambio titoli entrata']);
const spinoffOps=new Set(['Scissione costo uscita','Scissione titoli entrata']);
const CAPITAL='custody_capital_return_v1',capitalOp='Rimborso parziale capitale';
function capitalSettlement(t){
 if(t.lifecycle===1&&t.status==='pending'){if(t.settlementDate!==null||t.confirmPending!==true||t.confirmSettlement!=null)throw Error('CUSTODY_CAPITAL_SETTLEMENT');return null;}
 const s=t.settlementDate??t.date;
 if(t.settlementDate!=null&&(t.confirmSettlement!==true||require('./market-store').date(s)!==s||s<=t.date||s.slice(0,4)!==t.date.slice(0,4)||s<'2021-01-01'||s>'2026-12-31'))throw Error('CUSTODY_CAPITAL_SETTLEMENT');
 return s;
}
const RIGHTS='custody_rights_v1';
const FRACTION='custody_fraction_v1',fractionOp='Frazionamento con liquidazione frazione',corporateSettlement=require('./custody-corporate-settlement');
const rightsOps=new Set(["Assegnazione diritti costo uscita","Assegnazione diritti entrata","Esercizio diritti uscita","Esercizio azioni entrata","Vendita diritti","Scadenza diritti"]),rightsCash=new Set(['Esercizio azioni entrata','Vendita diritti']);
const totals=['qty','cost','gross','net','referenceNet','proceedsGross','proceedsNet','referenceProceedsNet','invested','realized'];
function validateIdentitySuccessions(instruments,entries){
 const master=new Map(instruments.map(i=>[i.id,i])),events=new Map(),origins=new Set(),targets=new Set();
 for(const e of entries){const t=e.merger;if(t?.eventKind==null)continue;if(t.eventKind!=='identity_successor')throw Error('CUSTODY_IDENTITY_KIND');events.set(hash(t),t);}
 for(const t of events.values()){
  const a=master.get(t.fromInstrumentId),z=master.get(t.toInstrumentId);
  if(!a||!z||a.id===z.id||a.isin_held!==t.fromIsin||z.isin_held!==t.toIsin||a.isin_held===z.isin_held||[a,z].some(i=>i.instrument_type!=='Azione'||i.currency!=='EUR'||i.quotation!=='Unità')||t.numerator!==1||t.denominator!==1||t.confirmSameEconomicInstrument!==true||typeof t.identityDocument!=='string'||!t.identityDocument.trim()||origins.has(a.id)||targets.has(z.id)||!Array.isArray(t.legs)||!t.legs.length)throw Error('CUSTODY_IDENTITY_SUCCESSION');
  origins.add(a.id);targets.add(z.id);
  const ids=new Set(t.legs.flatMap(l=>[l.outId,l.inId]));
  if(t.legs.some(l=>l.sourceQuantity!==l.receivedQuantity||l.sourceCost!==l.transferredCost||l.targetQuantityBefore!=='0'||l.targetCostBefore!=='0'))throw Error('CUSTODY_IDENTITY_SUCCESSION');
  if(entries.some(e=>{const m=e.movement;return m.instrument_id===a.id&&m.operation_date>=t.date&&!ids.has(m.id)||m.instrument_id===z.id&&m.operation_date<=t.date&&!ids.has(m.id);}))throw Error('CUSTODY_IDENTITY_DATE_BOUNDARY');
 }
}
function replayCustody(instruments,entries,{deposits=[],relationships=[],accountLinks=[],knownTransferIds=new Set(),allowMergerPreview=false,allowSpinoffPreview=false,allowCapitalPreview=false,allowRightsPreview=false,allowFractionPreview=false,allowBootPreview=false,knownMergerDigests=new Set(),knownSpinoffDigests=new Set(),knownCapitalDigests=new Set(),knownRightsDigests=new Set(),knownFractionDigests=new Set(),knownBootDigests=new Set(),identityEvents=[]}={}){
 const master=new Map(instruments.map(i=>[i.id,i])),dm=new Map(deposits.map(d=>[d.id,d])),fm=new Map(relationships.map(f=>[f.id,f])),am=new Map(accountLinks.map(a=>[a.account_id,a]));
 if(master.size!==instruments.length||dm.size!==deposits.length||fm.size!==relationships.length||am.size!==accountLinks.length)throw Error('CUSTODY_DUPLICATE_ID');
 const synthetic=[],keys=new Map(),descriptors=new Map(),transformed=[],issues=[],unmapped=new Set(),mapped=new Set();
 const ids=new Set(),inTransitByInstrument=new Map();
 validateIdentitySuccessions(instruments,entries);
 require('./custody-capital-lifecycle').validateBoundaries(entries);
 if(identityEvents.length)require('./custody-identity').validateBoundaries(entries,identityEvents,deposits,accountLinks);
 function position(i,d){
  const k=JSON.stringify([i.id,d?.id??null]);
  if(!keys.has(k)){const id=keys.size+1;keys.set(k,id);synthetic.push({...i,id});descriptors.set(id,{instrumentId:i.id,depositId:d?.id??null,intermediaryId:d?.intermediary_id??null,fiscalRelationshipId:d?.fiscal_relationship_id??null});}
  return keys.get(k);
 }
 for(const entry of entries){
  const m=entry.movement;if(!m||m.id==null||ids.has(m.id))throw Error('CUSTODY_MOVEMENT_ID');ids.add(m.id);
  if(bootOps.has(m.operation)!==!!entry.boot||entry.boot&&((!allowBootPreview&&!knownBootDigests.has(hash(entry.boot)))||entry.fraction||entry.rights||entry.capital||entry.spinoff||entry.merger||entry.transfer||entry.corporate))throw Error('CUSTODY_BOOT_PREVIEW_ONLY');
  if((m.operation===fractionOp)!==!!entry.fraction||entry.fraction&&((!allowFractionPreview&&!knownFractionDigests.has(hash(entry.fraction)))||entry.rights||entry.capital||entry.spinoff||entry.merger||entry.transfer||entry.corporate))throw Error('CUSTODY_FRACTION_PREVIEW_ONLY');
  if(rightsOps.has(m.operation)!==!!entry.rights||entry.rights&&((!allowRightsPreview&&!knownRightsDigests.has(hash(entry.rights)))||entry.capital||entry.spinoff||entry.merger||entry.transfer||entry.corporate))throw Error('CUSTODY_RIGHTS_PREVIEW_ONLY');
  if((m.operation===capitalOp)!==!!entry.capital||entry.capital&&((!allowCapitalPreview&&!knownCapitalDigests.has(hash(entry.capital)))||entry.merger||entry.spinoff||entry.transfer||entry.corporate))throw Error('CUSTODY_CAPITAL_PREVIEW_ONLY');
  if(spinoffOps.has(m.operation)!==!!entry.spinoff||entry.spinoff&&((!allowSpinoffPreview&&!knownSpinoffDigests.has(hash(entry.spinoff)))||entry.merger||entry.transfer||entry.corporate))throw Error('CUSTODY_SPINOFF_PREVIEW_ONLY');
  if(mergerOps.has(m.operation)!==!!entry.merger||entry.merger&&((!allowMergerPreview&&!knownMergerDigests.has(hash(entry.merger)))||entry.transfer||entry.corporate))throw Error('CUSTODY_MERGER_PREVIEW_ONLY');
  if(transferOps.has(m.operation)!==!!entry.transfer)throw Error('CUSTODY_TRANSFER_EVIDENCE');
  if((m.notes===CORPORATE_MARKER)!==!!entry.corporate||entry.corporate&&m.operation!=='Frazionamento')throw Error('CUSTODY_CORPORATE_EVIDENCE');
  if(m.instrument_id==null){if(entry.mapping||entry.transfer||entry.corporate||entry.merger||entry.spinoff||entry.capital||entry.rights||entry.fraction||entry.boot)throw Error('CUSTODY_CASH_ONLY_MAPPING');transformed.push(m);continue;}
  const i=master.get(m.instrument_id);if(!i)throw Error('CUSTODY_INSTRUMENT_MISSING');
  const pending=inTransitByInstrument.get(i.id);
  if(pending&&(m.operation!=='Trasferimento titoli entrata'||entry.transfer?.out.id!==pending.out.id))throw Error('CUSTODY_TRANSFER_TRANSIT_CONFLICT');
  let d=null;
  if(entry.mapping){
   const map=entry.mapping;if(map.movement_id!==m.id||map.movement_revision!==entry.revision)throw Error('CUSTODY_STALE_MAPPING');
   d=dm.get(map.deposit_id);if(!d)throw Error('CUSTODY_DEPOSIT_MISSING');
   if(d.fiscal_relationship_id!=null&&fm.get(d.fiscal_relationship_id)?.intermediary_id!==d.intermediary_id)throw Error('CUSTODY_FISCAL_MISMATCH');
   if(d.fiscal_relationship_id==null||fm.get(d.fiscal_relationship_id)?.regime==='unknown')issues.push({code:'FISCAL_RELATIONSHIP_UNKNOWN',movementId:m.id});
   const link=am.get(m.account_id);
   if(link&&link.intermediary_id!==d.intermediary_id)throw Error('CUSTODY_CASH_INTERMEDIARY_MISMATCH');
   if(!link&&!entry.transfer&&!entry.corporate&&!entry.merger&&!entry.spinoff&&!entry.rights&&!entry.fraction&&!entry.boot)issues.push({code:'CASH_RELATIONSHIP_UNKNOWN',movementId:m.id});
   mapped.add(i.id);
  }else{unmapped.add(i.id);issues.push({code:'CUSTODY_UNKNOWN',movementId:m.id});}
  if(entry.transfer){
   const t=entry.transfer,out=m.operation==='Trasferimento titoli uscita',partial=t.lifecycle===2,leg=out?t.out:partial?t.receipts.find(r=>r.id===m.id):t.in;
   const source=dm.get(t.from),dest=dm.get(t.to),rel=fm.get(t.relationshipId),receiver=fm.get(t.destinationRelationshipId??t.relationshipId),received=t.status==='pending'?null:t.receivedOn??t.date,legDate=out?t.date:partial?leg?.date:received;
   if(partial)require('./custody-transfer-parts').validate(t);
   const cross=rel?.id!==receiver?.id;
   if(cross&&!partial&&!t.basisEvidence&&(t.confirmFiscalContinuity!==true||typeof t.fiscalBasisRef!=='string'||!t.fiscalBasisRef.trim()||t.receivedCost!==t.cost))throw Error('CUSTODY_TRANSFER_FISCAL_EVIDENCE');
   if(!d||!leg||leg.id!==m.id||leg.revision!==entry.revision||d.id!==(out?t.from:t.to)||t.instrumentId!==m.instrument_id||m.account_id!=null||m.operation_date!==legDate||m.settlement_date!==legDate||received!=null&&received<t.date||t.status==='pending'&&!out&&!partial||m.quantity!==(partial&&!out?leg.quantity:t.quantity)||!source||!dest||source.id===dest.id||source.fiscal_relationship_id!==t.relationshipId||dest.fiscal_relationship_id!==receiver?.id||!rel||rel.regime!=='amministrato'||!receiver||receiver.regime!=='amministrato'||source.intermediary_id!==rel.intermediary_id||dest.intermediary_id!==receiver.intermediary_id)throw Error('CUSTODY_TRANSFER_EVIDENCE');
   if(out&&(partial||received==null||received>t.date))inTransitByInstrument.set(i.id,t);
   if(!out&&(!partial||t.status==='received'&&leg.id===t.receipts.at(-1)?.id))inTransitByInstrument.delete(i.id);
  }
  if(entry.corporate){
   const t=entry.corporate,leg=t.legs.find(x=>x.id===m.id);
   if(!d||!leg||leg.revision!==entry.revision||leg.depositId!==d.id||t.instrumentId!==m.instrument_id||m.operation_date!==t.date||m.settlement_date!==t.date||m.account_id!=null||m.quantity!==leg.delta||i.quotation!=='Unità'||!Number.isSafeInteger(t.numerator)||!Number.isSafeInteger(t.denominator)||t.numerator<1||t.denominator<1||t.numerator===t.denominator||t.confirmNoCash!==true||t.confirmSameIdentity!==true||!fm.has(d.fiscal_relationship_id)||fm.get(d.fiscal_relationship_id).regime!=='amministrato')throw Error('CUSTODY_CORPORATE_EVIDENCE');
   if(dec(leg.before)<=0n||dec(leg.after)<=0n||dec(leg.before)*BigInt(t.numerator)!==dec(leg.after)*BigInt(t.denominator)||dec(leg.after)-dec(leg.before)!==dec(leg.delta))throw Error('CUSTODY_CORPORATE_RATIO');
  }
  if(entry.merger){
   const t=entry.merger,out=m.operation==='Concambio titoli uscita',leg=t.legs?.find(x=>x.depositId===d?.id),other=master.get(out?t.toInstrumentId:t.fromInstrumentId);
   if(!d||!leg||!other||t.fromInstrumentId===t.toInstrumentId||!i.isin_held||!other.isin_held||i.isin_held===other.isin_held||!i.currency||i.currency!==other.currency||i.quotation!=='Unità'||other.quotation!=='Unità'||m.instrument_id!==(out?t.fromInstrumentId:t.toInstrumentId)||m.operation_date!==t.date||m.settlement_date!==t.date||m.account_id!=null||m.id!==(out?leg.outId:leg.inId)||m.quantity!==(out?leg.sourceQuantity:leg.receivedQuantity)||fm.get(d.fiscal_relationship_id)?.regime!=='amministrato'||inTransitByInstrument.has(other.id))throw Error('CUSTODY_MERGER_EVIDENCE');
   if(t.confirmNoCash!==true||t.confirmCostContinuity!==true||leg.sourceCost!==leg.transferredCost||typeof leg.documentRef!=='string'||!leg.documentRef.trim())throw Error('CUSTODY_MERGER_EVIDENCE');
  }
  if(entry.spinoff){
   const t=entry.spinoff,out=m.operation==='Scissione costo uscita',leg=t.legs?.find(x=>x.depositId===d?.id),other=master.get(out?t.toInstrumentId:t.fromInstrumentId);
   if(!d||!leg||!other||i.id===other.id||!i.isin_held||!other.isin_held||i.isin_held===other.isin_held||!i.currency||i.currency!==other.currency||i.quotation!=='Unità'||other.quotation!=='Unità'||m.instrument_id!==(out?t.fromInstrumentId:t.toInstrumentId)||m.operation_date!==t.date||m.settlement_date!==t.date||m.account_id!=null||m.id!==(out?leg.outId:leg.inId)||m.quantity!==(out?leg.sourceQuantity:leg.receivedQuantity)||fm.get(d.fiscal_relationship_id)?.regime!=='amministrato'||inTransitByInstrument.has(other.id))throw Error('CUSTODY_SPINOFF_EVIDENCE');
   if(t.confirmNoCash!==true||t.confirmCostContinuity!==true||t.confirmSourceQuantityUnchanged!==true||leg.sourceQuantity!==leg.sourceQuantityAfter||dec(leg.sourceCostAfter)<0n||dec(leg.allocatedCost)<0n||dec(leg.sourceCostAfter)+dec(leg.allocatedCost)!==dec(leg.sourceCost)||typeof leg.documentRef!=='string'||!leg.documentRef.trim())throw Error('CUSTODY_SPINOFF_EVIDENCE');
  }
  if(entry.capital){
   const t=entry.capital,leg=t.legs?.find(x=>x.depositId===d?.id),link=am.get(m.account_id);
   if(!d||!leg||!link||!i.isin_held||i.currency!=='EUR'||i.quotation!=='Unità'||t.instrumentId!==i.id||m.operation_date!==t.date||m.settlement_date!==capitalSettlement(t)||m.id!==leg.id||m.account_id!==leg.accountId||link.intermediary_id!==d.intermediary_id||link.fiscal_relationship_id!==d.fiscal_relationship_id||fm.get(d.fiscal_relationship_id)?.regime!=='amministrato'||m.amount_eur!==leg.gross||m.actual_tax_eur!==(t.status==='pending'?null:leg.tax)||t.confirmQuantityUnchanged!==true||t.confirmCapitalReduction!==true||typeof leg.documentRef!=='string'||!leg.documentRef.trim()||(t.status==='pending'?leg.creditRef!==null||typeof leg.claimRef!=='string'||!leg.claimRef.trim():typeof leg.creditRef!=='string'||!leg.creditRef.trim()))throw Error('CUSTODY_CAPITAL_EVIDENCE');
   if(dec(leg.sourceCost)-dec(leg.reduction)!==dec(leg.costAfter)||dec(leg.gross)!==dec(leg.reduction)||dec(leg.gross)-dec(leg.tax)!==dec(leg.net))throw Error('CUSTODY_CAPITAL_EVIDENCE');
  }
  if(entry.rights){
   const t=entry.rights,other=master.get(t.otherInstrumentId),link=am.get(m.account_id),cash=rightsCash.has(m.operation);
   if(!d||!other||i.id===other.id||!i.isin_held||!other.isin_held||i.isin_held===other.isin_held||i.currency!=='EUR'||other.currency!=='EUR'||i.quotation!=='Unità'||other.quotation!=='Unità'||fm.get(d.fiscal_relationship_id)?.regime!=='amministrato'||t.depositId!==d.id||t.movementId!==m.id||inTransitByInstrument.has(other.id)||m.operation_date!==t.date||m.settlement_date!==(t.meta.settlementDate??t.date)||!cash&&t.meta.settlementDate!=null||cash&&(m.account_id==null||!link||link.fiscal_relationship_id!==d.fiscal_relationship_id||link.intermediary_id!==d.intermediary_id)||!cash&&m.account_id!=null)throw Error('CUSTODY_RIGHTS_EVIDENCE');
  }
  if(entry.fraction){
   const t=entry.fraction,leg=t.legs?.find(x=>x.depositId===d?.id),link=am.get(m.account_id);
   if(!d||!leg||i.instrument_type!=='Azione'||i.currency!=='EUR'||i.quotation!=='Unità'||!i.isin_held||t.instrumentId!==i.id||m.operation_date!==t.date||m.settlement_date!==corporateSettlement.legDate(t,leg.cash)||m.id!==leg.id||m.quantity!==leg.quantityAfter||m.account_id!==(leg.cash?.accountId??null)||m.amount_eur!==(leg.cash?.gross??null)||m.actual_tax_eur!==(leg.cash?.tax??null)||leg.cash&&(!link||link.fiscal_relationship_id!==d.fiscal_relationship_id||link.intermediary_id!==d.intermediary_id)||fm.get(d.fiscal_relationship_id)?.regime!=='amministrato'||t.confirmSameIdentity!==true||typeof leg.documentRef!=='string'||!leg.documentRef.trim())throw Error('CUSTODY_FRACTION_EVIDENCE');
  }
  if(entry.boot){
   const t=entry.boot,out=m.operation==='Concambio con conguaglio uscita',leg=t.legs?.find(x=>x.depositId===d?.id),other=master.get(out?t.toInstrumentId:t.fromInstrumentId),p=out?leg?.cash:null,link=am.get(m.account_id);
   if(!d||!leg||!other||i.id===other.id||!i.isin_held||!other.isin_held||i.isin_held===other.isin_held||i.currency!=='EUR'||other.currency!=='EUR'||i.instrument_type!=='Azione'||other.instrument_type!=='Azione'||i.quotation!=='Unità'||other.quotation!=='Unità'||m.instrument_id!==(out?t.fromInstrumentId:t.toInstrumentId)||m.operation_date!==t.date||m.settlement_date!==corporateSettlement.legDate(t,p)||m.id!==(out?leg.outId:leg.inId)||m.quantity!==(out?leg.sourceQuantity:leg.receivedQuantity)||m.account_id!==(p?.accountId??null)||m.amount_eur!==(p?.gross??null)||m.actual_tax_eur!==(p?.tax??null)||p&&(!link||link.fiscal_relationship_id!==d.fiscal_relationship_id||link.intermediary_id!==d.intermediary_id)||fm.get(d.fiscal_relationship_id)?.regime!=='amministrato'||inTransitByInstrument.has(other.id)||t.confirmDocumentedAllocation!==true||dec(leg.transferredCost)+dec(leg.cashBasis)!==dec(leg.sourceCost)||typeof leg.documentRef!=='string'||!leg.documentRef.trim())throw Error('CUSTODY_BOOT_EVIDENCE');
  }
  // A mapped and an unmapped trade cannot safely share quantities or cost.
  const id=position(i,d);
  transformed.push({...m,instrument_id:id,account_id:d?d.id:m.account_id,...(entry.transfer?{custodyTransfer:{id:entry.transfer.out.id,cost:entry.transfer.lifecycle===2&&m.id!==entry.transfer.out.id?entry.transfer.receipts.find(r=>r.id===m.id).cost:entry.transfer.cost,receivedOn:entry.transfer.receivedOn??entry.transfer.date,pending:entry.transfer.status==='pending',partial:entry.transfer.lifecycle===2}}:{}),...(entry.merger?{corporateExchange:{id:entry.merger.legs.find(x=>x.depositId===d.id).outId,numerator:entry.merger.numerator,denominator:entry.merger.denominator,cost:entry.merger.legs.find(x=>x.depositId===d.id).transferredCost}}:{}),...(entry.spinoff?{corporateExchange:{id:entry.spinoff.legs.find(x=>x.depositId===d.id).outId,numerator:entry.spinoff.numerator,denominator:entry.spinoff.denominator,cost:entry.spinoff.legs.find(x=>x.depositId===d.id).allocatedCost,sourceCost:entry.spinoff.legs.find(x=>x.depositId===d.id).sourceCost}}:{}),...(entry.rights?{rightsEvent:entry.rights.meta}:{}),...(entry.boot?{mergerCash:{...entry.boot.legs.find(x=>x.depositId===d.id),id:entry.boot.legs.find(x=>x.depositId===d.id).outId,numerator:entry.boot.numerator,denominator:entry.boot.denominator,cash:m.operation==='Concambio con conguaglio uscita'?entry.boot.legs.find(x=>x.depositId===d.id).cash:null}}:{}),...(entry.fraction?{fractionSettlement:{...entry.fraction.legs.find(x=>x.depositId===d.id),numerator:entry.fraction.numerator,denominator:entry.fraction.denominator}}:{}),...(entry.capital?{capitalReturn:{id:m.id,...(entry.capital.status==='pending'?{pending:true,settlementDate:null}:entry.capital.settlementDate?{settlementDate:capitalSettlement(entry.capital)}:{}),quantity:entry.capital.legs.find(x=>x.depositId===d.id).quantity,sourceCost:entry.capital.legs.find(x=>x.depositId===d.id).sourceCost,reduction:entry.capital.legs.find(x=>x.depositId===d.id).reduction,net:entry.capital.legs.find(x=>x.depositId===d.id).net}}:{})});
 }
 const mixed=[...mapped].filter(id=>unmapped.has(id));
 if(mixed.length)throw Error('CUSTODY_PARTIAL_INSTRUMENT_MAPPING');
 const calculations=[],cash=new Map(),positionQty=new Map();let ix=0,unassigned=0,splitPending=null,mergerPending=null,spinoffPending=null,capitalPending=null,fractionPending=null,bootPending=null;
 const r=replay(synthetic,transformed,a=>{
  const e=entries[ix++],m=e.movement,dep=e.mapping?.deposit_id??null,key=JSON.stringify([m.instrument_id,dep]);
  if(splitPending&&(!e.corporate||e.corporate.legs[0].id!==splitPending.event.legs[0].id||m.id!==splitPending.event.legs[splitPending.index].id))throw Error('CUSTODY_CORPORATE_ATOMIC');
  if(mergerPending&&(!e.merger||hash(e.merger)!==mergerPending.digest||m.id!==mergerPending.ids[mergerPending.index]))throw Error('CUSTODY_MERGER_ATOMIC');
  if(capitalPending&&(!e.capital||hash(e.capital)!==capitalPending.digest||m.id!==capitalPending.ids[capitalPending.index]))throw Error('CUSTODY_CAPITAL_ATOMIC');
  if(e.capital){
   const t=e.capital,leg=t.legs.find(x=>x.depositId===dep);
   if(!capitalPending){
    const active=[...positionQty].filter(([k,v])=>JSON.parse(k)[0]===t.instrumentId&&v>0n).map(([k])=>JSON.parse(k)[1]).sort((a,b)=>a-b);
    if(m.id!==t.legs[0].id||hash(active)!==hash(t.legs.map(x=>x.depositId).sort((a,b)=>a-b)))throw Error('CUSTODY_CAPITAL_COVERAGE');
    capitalPending={digest:hash(t),ids:t.legs.map(x=>x.id),index:0};
   }
   if(a.qtyBefore!==leg.quantity||a.costBefore!==leg.sourceCost||a.delta!=='0'||dec(a.costDelta)!==-dec(leg.reduction)||a.gross!==(t.status==='pending'?'0':leg.gross)||a.net!==(t.status==='pending'?'0':leg.net)||a.realized!=='0')throw Error('CUSTODY_CAPITAL_STALE');
   if(++capitalPending.index===capitalPending.ids.length)capitalPending=null;
  }
  if(spinoffPending&&(!e.spinoff||hash(e.spinoff)!==spinoffPending.digest||m.id!==spinoffPending.ids[spinoffPending.index]))throw Error('CUSTODY_SPINOFF_ATOMIC');
  if(e.spinoff){
   const t=e.spinoff,leg=t.legs.find(x=>x.depositId===dep),out=m.operation==='Scissione costo uscita';
   if(!spinoffPending){
    const active=[...positionQty].filter(([k,v])=>JSON.parse(k)[0]===t.fromInstrumentId&&v>0n).map(([k])=>JSON.parse(k)[1]).sort((a,b)=>a-b);
    const expected=t.legs.map(x=>x.depositId).sort((a,b)=>a-b);
    if(!out||m.id!==t.legs[0].outId||hash(active)!==hash(expected))throw Error('CUSTODY_SPINOFF_COVERAGE');
    spinoffPending={digest:hash(t),ids:t.legs.flatMap(x=>[x.outId,x.inId]),index:0};
   }
   if(a.qtyBefore!==(out?leg.sourceQuantity:leg.targetQuantityBefore)||a.costBefore!==(out?leg.sourceCost:leg.targetCostBefore)||dec(a.delta)!==(out?0n:dec(leg.receivedQuantity))||dec(a.costDelta)!==(out?-dec(leg.allocatedCost):dec(leg.allocatedCost))||a.gross!=='0'||a.net!=='0'||a.realized!=='0')throw Error('CUSTODY_SPINOFF_STALE');
   if(++spinoffPending.index===spinoffPending.ids.length)spinoffPending=null;
  }
  if(e.merger){
   const t=e.merger,leg=t.legs.find(x=>x.depositId===dep),out=m.operation==='Concambio titoli uscita';
   if(!mergerPending){
    const active=[...positionQty].filter(([k,v])=>JSON.parse(k)[0]===t.fromInstrumentId&&v>0n).map(([k])=>JSON.parse(k)[1]).sort((a,b)=>a-b);
    const expected=t.legs.map(x=>x.depositId).sort((a,b)=>a-b);
    if(!out||m.id!==t.legs[0].outId||hash(active)!==hash(expected))throw Error('CUSTODY_MERGER_COVERAGE');
    mergerPending={digest:hash(t),ids:t.legs.flatMap(x=>[x.outId,x.inId]),index:0};
   }
   if(a.qtyBefore!==(out?leg.sourceQuantity:leg.targetQuantityBefore)||a.costBefore!==(out?leg.sourceCost:leg.targetCostBefore)||dec(a.delta)!==(out?-dec(leg.sourceQuantity):dec(leg.receivedQuantity))||dec(a.costDelta)!==(out?-dec(leg.transferredCost):dec(leg.transferredCost))||a.gross!=='0'||a.net!=='0'||a.realized!=='0')throw Error('CUSTODY_MERGER_STALE');
   if(++mergerPending.index===mergerPending.ids.length)mergerPending=null;
  }
  if(e.corporate){
   const t=e.corporate,leg=t.legs.find(x=>x.id===m.id);
   if(!splitPending){
    if(m.id!==t.legs[0].id)throw Error('CUSTODY_CORPORATE_ATOMIC');
    const active=[...positionQty].filter(([k,v])=>JSON.parse(k)[0]===m.instrument_id&&v>0n).map(([k])=>JSON.parse(k)[1]).sort((a,b)=>a-b);
    const expected=t.legs.map(x=>x.depositId).sort((a,b)=>a-b);
    if(hash(active)!==hash(expected))throw Error('CUSTODY_CORPORATE_COVERAGE');
    splitPending={event:t,index:0};
   }
   if(a.qtyBefore!==leg.before||a.costBefore!==leg.cost||a.delta!==leg.delta||a.costDelta!=='0'||a.gross!=='0'||a.net!=='0')throw Error('CUSTODY_CORPORATE_STALE');
   if(++splitPending.index===t.legs.length)splitPending=null;
  }
  if(fractionPending&&(!e.fraction||hash(e.fraction)!==fractionPending.digest||m.id!==fractionPending.ids[fractionPending.index]))throw Error('CUSTODY_FRACTION_ATOMIC');
  if(e.fraction){
   const t=e.fraction,leg=t.legs.find(x=>x.depositId===dep);
   if(!fractionPending){
    const active=[...positionQty].filter(([k,v])=>JSON.parse(k)[0]===t.instrumentId&&v>0n).map(([k])=>JSON.parse(k)[1]).sort((a,b)=>a-b);
    if(m.id!==t.legs[0].id||hash(active)!==hash(t.legs.map(x=>x.depositId).sort((a,b)=>a-b)))throw Error('CUSTODY_FRACTION_COVERAGE');
    fractionPending={digest:hash(t),ids:t.legs.map(x=>x.id),index:0};
   }
   if(a.qtyBefore!==leg.quantityBefore||a.costBefore!==leg.sourceCost||dec(a.delta)!==dec(leg.quantityAfter)-dec(leg.quantityBefore)||dec(a.costDelta)!==-dec(leg.removedCost)||a.gross!==(leg.cash?.gross??'0')||a.net!==(leg.cash?.net??'0')||a.realized!==leg.economicResult)throw Error('CUSTODY_FRACTION_STALE');
   if(++fractionPending.index===fractionPending.ids.length)fractionPending=null;
  }
  if(bootPending&&(!e.boot||hash(e.boot)!==bootPending.digest||m.id!==bootPending.ids[bootPending.index]))throw Error('CUSTODY_BOOT_ATOMIC');
  if(e.boot){
   const t=e.boot,l=t.legs.find(x=>x.depositId===dep),out=m.operation==='Concambio con conguaglio uscita';
   if(!bootPending){
    const active=[...positionQty].filter(([k,v])=>JSON.parse(k)[0]===t.fromInstrumentId&&v>0n).map(([k])=>JSON.parse(k)[1]).sort((a,b)=>a-b);
    if(!out||m.id!==t.legs[0].outId||hash(active)!==hash(t.legs.map(x=>x.depositId).sort((a,b)=>a-b)))throw Error('CUSTODY_BOOT_COVERAGE');
    bootPending={digest:hash(t),ids:t.legs.flatMap(x=>[x.outId,x.inId]),index:0};
   }
   if(a.qtyBefore!==(out?l.sourceQuantity:l.targetQuantityBefore)||a.costBefore!==(out?l.sourceCost:l.targetCostBefore)||dec(a.delta)!==(out?-dec(l.sourceQuantity):dec(l.receivedQuantity))||dec(a.costDelta)!==(out?-dec(l.sourceCost):dec(l.transferredCost))||a.gross!==(out?l.cash?.gross??'0':'0')||a.net!==(out?l.cash?.net??'0':'0')||a.realized!==(out?l.economicResult:'0'))throw Error('CUSTODY_BOOT_STALE');
   if(++bootPending.index===bootPending.ids.length)bootPending=null;
  }
  if(e.rights){
   const t=e.rights.expected;
   if(a.delta!==t.delta||a.costDelta!==t.costDelta||a.gross!==t.gross||a.net!==t.net||a.realized!==t.realized)throw Error('CUSTODY_RIGHTS_STALE');
  }
  if(m.instrument_id!=null)positionQty.set(key,(positionQty.get(key)??0n)+dec(a.delta));
  calculations.push({movementId:m.id,...a});
  if(transferOps.has(m.operation)||e.corporate||e.merger||e.spinoff||e.rights&&!rightsCash.has(m.operation)||e.fraction&&m.account_id==null||e.boot&&m.account_id==null)return;
  if(m.account_id==null){unassigned++;return;}
  const c=cash.get(m.account_id)??{gross:0n,net:0n};
  c.gross+=dec(a.gross);c.net=add(c.net,amount(a.net));cash.set(m.account_id,c);
 },{allowCustodyTransfers:true,allowHistoricalTransit:true,allowCorporateExchanges:allowMergerPreview||knownMergerDigests.size>0,allowCorporateSpinoffs:allowSpinoffPreview||knownSpinoffDigests.size>0,allowCapitalReturns:allowCapitalPreview||knownCapitalDigests.size>0,allowRights:allowRightsPreview||knownRightsDigests.size>0,allowFractionSettlements:allowFractionPreview||knownFractionDigests.size>0,allowMergerCash:allowBootPreview||knownBootDigests.size>0});
 if(bootPending)throw Error('CUSTODY_BOOT_ATOMIC');
 if(fractionPending)throw Error('CUSTODY_FRACTION_ATOMIC');
 if(capitalPending)throw Error('CUSTODY_CAPITAL_ATOMIC');
 if(spinoffPending)throw Error('CUSTODY_SPINOFF_ATOMIC');
 if(mergerPending)throw Error('CUSTODY_MERGER_ATOMIC');
 if(splitPending)throw Error('CUSTODY_CORPORATE_ATOMIC');
 const transferById=new Map(entries.filter(e=>e.transfer).map(e=>[e.transfer.out.id,e.transfer]));
 const transit=r.transit.map(p=>{const t=transferById.get(p.id);if(!t||!knownTransferIds.has(p.id))throw Error('CUSTODY_TRANSFER_PAIR');return {...p,instrumentId:t.instrumentId,from:t.from,to:t.to,date:t.date,receivedOn:t.receivedOn??null,...(t.status==='pending'?{pending:true}:{})};});
 require('./custody-transfer-basis').replay(instruments,entries,calculations);
 const positions=r.positions.map(p=>({...p,...descriptors.get(p.id),id:undefined}));
 const aggregated=new Map(instruments.map(i=>[i.id,Object.fromEntries(totals.map(k=>[k,0n]))]));
 for(const p of positions){const a=aggregated.get(p.instrumentId);for(const k of totals)a[k]=add(a[k],amount(p[k]));}
 for(const p of transit){const a=aggregated.get(p.instrumentId);a.qty+=dec(p.qty);a.cost+=dec(p.cost);}
 const aggregate=[...aggregated].map(([id,a])=>({id,...Object.fromEntries(totals.map(k=>[k,fmt(a[k])]))}));
 return {positions,aggregate,transit,accountFlows:[...cash].map(([id,c])=>({id,gross:fmt(c.gross),net:fmt(c.net)})),unassigned,calculations,issues,complete:issues.length===0,certified:false};
}
function load(db){
 if(db.prepare('PRAGMA user_version').get().user_version!==3)throw Error('CUSTODY_SCHEMA_REQUIRED');
 const instruments=db.prepare('SELECT * FROM instruments ORDER BY id LIMIT 101').all().map(r=>({...r,indexed:['BTP Italia','BTP€i'].includes(r.structure)}));
 const rows=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all();
 const read=t=>db.prepare('SELECT * FROM '+t+' LIMIT 2001').all();
 const deposits=read('securities_deposits'),relationships=read('fiscal_relationships'),accountLinks=read('cash_account_relationships'),maps=read('movement_custody');
 if(instruments.length>100||rows.length>2000||[deposits,relationships,accountLinks,maps].some(x=>x.length>2000))throw Error('CUSTODY_LIMIT');
 const byId=new Map(maps.map(m=>[m.movement_id,m])),transfersByLeg=new Map(),knownTransferIds=new Set(),rowById=new Map(rows.map(m=>[m.id,m]));
 const transferRows=db.prepare('SELECT entity_id,actor,occurred_at,action,after_json FROM audit_log WHERE entity=? ORDER BY id LIMIT 2001').all(SECURITY_TRANSFER);
 if(transferRows.length>2000)throw Error('CUSTODY_TRANSFER_LIMIT');
 const transferEvents=new Map();
 for(const r of transferRows){
  const x=JSON.parse(r.after_json),t=x?.payload;
  if(!t||hash(t)!==x.digest||r.entity_id!==String(t.out?.id)||t.sameHolders!==true||t.confirmNoDisposal!==true)throw Error('CUSTODY_TRANSFER_EVIDENCE');
  if(t.lifecycle===2){require('./custody-transfer-parts').audit(transferEvents.get(t.out.id),t,r);}
  else if(r.action==='create'){
   if(transferEvents.has(t.out.id)||t.lifecycle!=null||r.actor!==t.actor||r.occurred_at!==t.recordedAt)throw Error('CUSTODY_TRANSFER_EVIDENCE');
  }else if(r.action==='open'){
   if(transferEvents.has(t.out.id)||t.lifecycle!==1||t.status!=='pending'||t.in!==null||t.receiptRef!==null||t.receivedOn!==null||t.destinationRelationshipId!=null||r.actor!==t.actor||r.occurred_at!==t.recordedAt)throw Error('CUSTODY_TRANSFER_EVIDENCE');
  }else if(r.action==='receive'){
   const old=transferEvents.get(t.out.id);
   if(!old||old.status!=='pending'||t.lifecycle!==1||t.status!=='received'||t.openingDigest!==hash(old)||typeof t.receivedOn!=='string'||t.receivedOn<=old.date||!t.in||typeof t.receiptRef!=='string'||!t.receiptRef.trim()||typeof t.receiptSource!=='string'||!t.receiptSource.trim()||typeof t.receiptReason!=='string'||!t.receiptReason.trim()||r.actor!==t.receiptActor||r.occurred_at!==t.receiptRecordedAt||t.receiptRecordedAt<old.recordedAt)throw Error('CUSTODY_TRANSFER_EVIDENCE');
   const expected={...old,status:'received',receivedOn:t.receivedOn,receiptRef:t.receiptRef,in:t.in,receiptSource:t.receiptSource,receiptReason:t.receiptReason,receiptActor:t.receiptActor,receiptRecordedAt:t.receiptRecordedAt,openingDigest:t.openingDigest};
   if(hash(expected)!==hash(t))throw Error('CUSTODY_TRANSFER_EVIDENCE');
  }else throw Error('CUSTODY_TRANSFER_EVIDENCE');
  transferEvents.set(t.out.id,t);
 }
 const refs=new Set();
 for(const t of transferEvents.values()){
  for(const [kind,ref] of [['out',t.sourceRef],...(t.lifecycle===2?t.receipts.map(r=>['in',r.receiptRef]):[['in',t.receiptRef]])]){
   if(ref==null&&kind==='in'&&t.status==='pending')continue;
   const k=JSON.stringify([t.instrumentId,kind,ref]);if(typeof ref!=='string'||!ref.trim()||refs.has(k))throw Error('CUSTODY_TRANSFER_EVIDENCE');refs.add(k);
  }
  const specs=[[t.out,'Trasferimento titoli uscita',t.date,t.from]];
  if(t.lifecycle===2)specs.push(...t.receipts.map(r=>[r,'Trasferimento titoli entrata',r.date,t.to]));
  else if(t.status!=='pending')specs.push([t.in,'Trasferimento titoli entrata',t.receivedOn??t.date,t.to]);
  for(const [leg,op,day,deposit] of specs){
   const m=rowById.get(leg?.id),map=byId.get(leg?.id);
   if(!leg||transfersByLeg.has(leg.id)||!m||m.operation!==op||m.operation_date!==day||m.settlement_date!==day||m.instrument_id!==t.instrumentId||m.quantity!==(t.lifecycle===2&&op==='Trasferimento titoli entrata'?leg.quantity:t.quantity)||map?.deposit_id!==deposit||m.cached_json!=null||m.import_batch_id!=null)throw Error('CUSTODY_TRANSFER_EVIDENCE');
   if(t.lifecycle===2&&(map.source!==(op==='Trasferimento titoli uscita'?t.source:leg.source)||map.recorded_at!==(op==='Trasferimento titoli uscita'?t.recordedAt:leg.recordedAt)))throw Error('CUSTODY_TRANSFER_EVIDENCE');
   if(t.lifecycle===1&&(map.source!==(op==='Trasferimento titoli uscita'?t.source:t.receiptSource)||map.recorded_at!==(op==='Trasferimento titoli uscita'?t.recordedAt:t.receiptRecordedAt)))throw Error('CUSTODY_TRANSFER_EVIDENCE');
   const {cached_json,...raw}=m;if(hash(raw)!==leg.revision||map.movement_revision!==leg.revision)throw Error('CUSTODY_TRANSFER_EVIDENCE');
   transfersByLeg.set(leg.id,t);
  }
  knownTransferIds.add(t.out.id);
 }
 const splitsByLeg=new Map(),splitKeys=new Set();
 const corporateRows=db.prepare('SELECT entity_id,actor,occurred_at,action,after_json FROM audit_log WHERE entity=? ORDER BY id LIMIT 1001').all(CORPORATE_SPLIT);
 if(corporateRows.length>1000)throw Error('CUSTODY_CORPORATE_LIMIT');
 for(const r of corporateRows){
  const x=JSON.parse(r.after_json),t=x?.payload,k=t?.instrumentId+':'+t?.date;
  if(!t||!Array.isArray(t.legs)||!t.legs.length||splitKeys.has(k))throw Error('CUSTODY_CORPORATE_EVIDENCE');
  splitKeys.add(k);
  let prev=null;
  for(const leg of t.legs){
   const m=rowById.get(leg.id),map=byId.get(leg.id);
   if(!m||m.operation!=='Frazionamento'||m.operation_date!==t.date||m.instrument_id!==t.instrumentId||m.cached_json!=null||m.import_batch_id!=null||map?.deposit_id!==leg.depositId||splitsByLeg.has(leg.id)||transfersByLeg.has(leg.id)||prev!=null&&m.sequence_no!==prev+1)throw Error('CUSTODY_CORPORATE_EVIDENCE');
   const {cached_json,...raw}=m;if(hash(raw)!==leg.revision||map.movement_revision!==leg.revision)throw Error('CUSTODY_CORPORATE_EVIDENCE');
   prev=m.sequence_no;splitsByLeg.set(leg.id,t);
  }
 }
 const mergersByLeg=new Map(),knownMergerDigests=new Set(),mergerKeys=new Set();
 const events=db.prepare('SELECT entity_id,actor,occurred_at,action,after_json FROM audit_log WHERE entity=? ORDER BY id LIMIT 1001').all(MERGER);
 if(events.length>1000)throw Error('CUSTODY_MERGER_LIMIT');
 for(const r of events){
  const x=JSON.parse(r.after_json),t=x?.payload,k=JSON.stringify([t?.fromInstrumentId,t?.reference]);
  if(!t||hash(t)!==x.digest||r.entity_id!==String(t.legs?.[0]?.outId)||r.actor!==t.actor||r.occurred_at!==t.recordedAt||r.action!=='create'||!Array.isArray(t.legs)||!t.legs.length||mergerKeys.has(k)||!Array.isArray(t.fiscalEvidence)||t.fiscalEvidence.length!==t.legs.length||t.date<'2021-01-01'||t.date>'2026-12-31')throw Error('CUSTODY_MERGER_AUDIT');
  mergerKeys.add(k);
  let prev=null;const seen=new Set();
  for(const leg of t.legs){
   const dep=deposits.find(d=>d.id===leg.depositId),rel=relationships.find(r=>r.id===dep?.fiscal_relationship_id),ev=t.fiscalEvidence.find(x=>x.depositId===leg.depositId);
   if(seen.has(leg.depositId)||!rel||rel.regime!=='amministrato'||!ev||ev.relationshipId!==rel.id||ev.confirmContinuity!==true||ev.confirmSameHolders!==true||typeof ev.documentRef!=='string'||!ev.documentRef.trim()||ev.sourceFiscalCost!==leg.sourceCost||ev.receivedFiscalCost!==leg.transferredCost||['taxWithheld','realizedTaxable','lossCreated','lossUsed'].some(k=>ev[k]!=='0'))throw Error('CUSTODY_MERGER_FISCAL');
   seen.add(leg.depositId);
   for(const [id,revision,op,instrument,qty] of [[leg.outId,leg.outRevision,'Concambio titoli uscita',t.fromInstrumentId,leg.sourceQuantity],[leg.inId,leg.inRevision,'Concambio titoli entrata',t.toInstrumentId,leg.receivedQuantity]]){
    const m=rowById.get(id),map=byId.get(id);
    if(!m||m.operation!==op||m.instrument_id!==instrument||m.operation_date!==t.date||m.settlement_date!==t.date||m.quantity!==qty||m.account_id!=null||m.cached_json!=null||m.import_batch_id!=null||map?.deposit_id!==leg.depositId||map.source!==t.source||map.recorded_at!==t.recordedAt||mergersByLeg.has(id)||splitsByLeg.has(id)||transfersByLeg.has(id)||prev!=null&&m.sequence_no!==prev+1)throw Error('CUSTODY_MERGER_AUDIT');
    const {cached_json,...raw}=m;if(hash(raw)!==revision||map.movement_revision!==revision)throw Error('CUSTODY_MERGER_AUDIT');
    prev=m.sequence_no;mergersByLeg.set(id,t);
   }
  }
  knownMergerDigests.add(hash(t));
 }
 const spinoffsByLeg=new Map(),knownSpinoffDigests=new Set(),spinoffKeys=new Set();
 const spinEvents=db.prepare('SELECT entity_id,actor,occurred_at,action,after_json FROM audit_log WHERE entity=? ORDER BY id LIMIT 1001').all(SPINOFF);
 if(spinEvents.length>1000)throw Error('CUSTODY_SPINOFF_LIMIT');
 for(const r of spinEvents){
  const x=JSON.parse(r.after_json),t=x?.payload,k=JSON.stringify([t?.fromInstrumentId,t?.reference]);
  if(!t||hash(t)!==x.digest||r.entity_id!==String(t.legs?.[0]?.outId)||r.actor!==t.actor||r.occurred_at!==t.recordedAt||r.action!=='create'||!Array.isArray(t.legs)||!t.legs.length||spinoffKeys.has(k)||!Array.isArray(t.fiscalEvidence)||t.fiscalEvidence.length!==t.legs.length||t.date<'2021-01-01'||t.date>'2026-12-31')throw Error('CUSTODY_SPINOFF_AUDIT');
  spinoffKeys.add(k);
  let prev=null;const seen=new Set();
  for(const leg of t.legs){
   const dep=deposits.find(d=>d.id===leg.depositId),rel=relationships.find(r=>r.id===dep?.fiscal_relationship_id),ev=t.fiscalEvidence.find(x=>x.depositId===leg.depositId);
   if(seen.has(leg.depositId)||!rel||rel.regime!=='amministrato'||!ev||ev.relationshipId!==rel.id||ev.confirmContinuity!==true||ev.confirmSameHolders!==true||typeof ev.documentRef!=='string'||!ev.documentRef.trim()||ev.sourceFiscalCost!==leg.sourceCost||ev.sourceFiscalCostAfter!==leg.sourceCostAfter||ev.receivedFiscalCost!==leg.allocatedCost||['taxWithheld','realizedTaxable','lossCreated','lossUsed'].some(k=>ev[k]!=='0'))throw Error('CUSTODY_SPINOFF_FISCAL');
   seen.add(leg.depositId);
   for(const [id,revision,op,instrument,qty] of [[leg.outId,leg.outRevision,'Scissione costo uscita',t.fromInstrumentId,leg.sourceQuantity],[leg.inId,leg.inRevision,'Scissione titoli entrata',t.toInstrumentId,leg.receivedQuantity]]){
    const m=rowById.get(id),map=byId.get(id);
    if(!m||m.operation!==op||m.instrument_id!==instrument||m.operation_date!==t.date||m.settlement_date!==t.date||m.quantity!==qty||m.account_id!=null||m.cached_json!=null||m.import_batch_id!=null||map?.deposit_id!==leg.depositId||map.source!==t.source||map.recorded_at!==t.recordedAt||spinoffsByLeg.has(id)||mergersByLeg.has(id)||splitsByLeg.has(id)||transfersByLeg.has(id)||prev!=null&&m.sequence_no!==prev+1)throw Error('CUSTODY_SPINOFF_AUDIT');
    const {cached_json,...raw}=m;if(hash(raw)!==revision||map.movement_revision!==revision)throw Error('CUSTODY_SPINOFF_AUDIT');
    prev=m.sequence_no;spinoffsByLeg.set(id,t);
   }
  }
  knownSpinoffDigests.add(hash(t));
 }
 const capitalByLeg=new Map(),knownCapitalDigests=new Set(),capitalKeys=new Set(),creditKeys=new Set();
 const capitalEvents=db.prepare('SELECT entity_id,actor,occurred_at,action,after_json FROM audit_log WHERE entity=? ORDER BY id LIMIT 1001').all(CAPITAL);
 if(capitalEvents.length>1000)throw Error('CUSTODY_CAPITAL_LIMIT');
 const capitalRecords=require('./custody-capital-lifecycle').records(capitalEvents,rowById);
 for(const r of capitalRecords){
  const t=r.payload,k=JSON.stringify([t?.instrumentId,t?.reference]);
  if(!t||!Array.isArray(t.legs)||!t.legs.length||capitalKeys.has(k)||!Array.isArray(t.fiscalEvidence)||t.fiscalEvidence.length!==t.legs.length||t.date<'2021-01-01'||t.date>'2026-12-31'||t.confirmNotPreviouslyRecorded!==true)throw Error('CUSTODY_CAPITAL_AUDIT');
  capitalKeys.add(k);
  let prev=null;const seen=new Set(),eventCreditKeys=new Set();
  for(const leg of t.legs){
   const dep=deposits.find(d=>d.id===leg.depositId),rel=relationships.find(r=>r.id===dep?.fiscal_relationship_id),ev=t.fiscalEvidence.find(x=>x.depositId===leg.depositId);
   if(seen.has(leg.depositId)||!rel||rel.regime!=='amministrato'||!ev||ev.relationshipId!==rel.id||ev.confirmCapitalOnly!==true||ev.confirmSameHolders!==true||typeof ev.documentRef!=='string'||!ev.documentRef.trim()||ev.sourceFiscalCost!==leg.sourceCost||ev.residualFiscalCost!==leg.costAfter||ev.capitalReturned!==leg.gross||leg.tax!=='0'||['taxWithheld','taxableCapital','taxableOther','lossCreated','lossUsed'].some(k=>ev[k]!=='0'))throw Error('CUSTODY_CAPITAL_FISCAL');
   seen.add(leg.depositId);
   const id=leg.id,m=rowById.get(id),map=byId.get(id),account=db.prepare('SELECT currency FROM accounts WHERE id=?').get(leg.accountId),creditKey=t.status==='pending'?null:JSON.stringify([leg.accountId,capitalSettlement(t),leg.creditRef]);
   if(creditKey!=null){if(creditKeys.has(creditKey))throw Error('CUSTODY_CAPITAL_DUPLICATE_CREDIT');eventCreditKeys.add(creditKey);}
   if(!m||m.operation!==capitalOp||m.instrument_id!==t.instrumentId||m.operation_date!==t.date||m.settlement_date!==capitalSettlement(t)||m.quantity!=null||m.account_id!==leg.accountId||account?.currency!=='EUR'||m.cached_json!=null||m.import_batch_id!=null||map?.deposit_id!==leg.depositId||map.source!==t.source||map.recorded_at!==t.recordedAt||capitalByLeg.has(id)||spinoffsByLeg.has(id)||mergersByLeg.has(id)||splitsByLeg.has(id)||transfersByLeg.has(id)||prev!=null&&m.sequence_no!==prev+1)throw Error('CUSTODY_CAPITAL_AUDIT');
   const {cached_json,...raw}=m;if(hash(raw)!==leg.revision||map.movement_revision!==leg.revision)throw Error('CUSTODY_CAPITAL_AUDIT');
   prev=m.sequence_no;capitalByLeg.set(id,t);
  }
  for(const k of eventCreditKeys)creditKeys.add(k);
  knownCapitalDigests.add(hash(t));
 }
 const rightsByLeg=new Map(),knownRightsDigests=new Set(),rightsEvents=[],rightsKeys=new Set();
 const rightsAudit=db.prepare('SELECT entity_id,actor,occurred_at,action,after_json FROM audit_log WHERE entity=? ORDER BY id LIMIT 1001').all(RIGHTS);
 if(rightsAudit.length>1000)throw Error('CUSTODY_RIGHTS_LIMIT');
 for(const a of rightsAudit){
  const x=JSON.parse(a.after_json),t=x?.payload,k=JSON.stringify([t?.instrumentId,t?.reference]);
  if(!t||hash(t)!==x.digest||a.entity_id!==String(t.manifest?.[0]?.id)||a.actor!==t.actor||a.occurred_at!==t.recordedAt||a.action!=='create'||!Array.isArray(t.legs)||!t.legs.length||!Array.isArray(t.manifest)||!t.manifest.length||rightsKeys.has(k)||t.confirmNotPreviouslyRecorded!==true||t.confirmFreeAllocation!==true||t.confirmSameShare!==true||t.legs.some(l=>l.disposition!=='closed'||l.rightsQuantityAfter!=='0'||l.rightsCostAfter!=='0'))throw Error('CUSTODY_RIGHTS_AUDIT');
  rightsKeys.add(k);
  const tax=require('./custody-rights-fiscal').validateEvidence(t,{deposits,relationships},t.fiscalEvidence);
  if(hash(tax)!==hash(t.fiscalEvidence))throw Error('CUSTODY_RIGHTS_FISCAL');
  const groups=require('./rights-event').buildGroups(t);
  if(groups.reduce((n,g)=>n+g.rows.length,0)!==t.manifest.length)throw Error('CUSTODY_RIGHTS_COVERAGE');
  let ix=0,prev=null,prevDate=null;const deps=new Set();
  for(const l of t.legs){if(deps.has(l.depositId))throw Error('CUSTODY_RIGHTS_COVERAGE');deps.add(l.depositId);}
  for(const g of groups){
   const pairId=t.manifest[ix].id;
   for(const v of g.rows){
    const l=t.manifest[ix++],m=rowById.get(l.id),map=byId.get(l.id),ev=tax.find(e=>e.depositId===g.depositId);
    const expected={movementId:l.id,otherInstrumentId:v.other,depositId:g.depositId,date:g.date,actionReference:g.actionReference,meta:{...v.meta,id:pairId},expected:v.expected};
    if(hash(expected)!==hash(l.rights)||!m||m.operation!==v.operation||m.instrument_id!==v.instrument||m.operation_date!==g.date||m.settlement_date!==(v.meta.settlementDate??g.date)||m.account_id!==(v.account??null)||m.quantity!==v.quantity||m.amount_eur!==(v.amount??null)||m.actual_tax_eur!==(v.tax??null)||m.cached_json!=null||m.import_batch_id!=null||map?.deposit_id!==g.depositId||map.source!==t.source||map.recorded_at!==t.recordedAt||rightsByLeg.has(l.id)||capitalByLeg.has(l.id)||spinoffsByLeg.has(l.id)||mergersByLeg.has(l.id)||splitsByLeg.has(l.id)||transfersByLeg.has(l.id)||prevDate===g.date&&m.sequence_no!==prev+1||v.account!=null&&db.prepare('SELECT currency FROM accounts WHERE id=?').get(v.account)?.currency!=='EUR')throw Error('CUSTODY_RIGHTS_AUDIT');
    const {cached_json,...raw}=m;if(hash(raw)!==l.revision||map.movement_revision!==l.revision)throw Error('CUSTODY_RIGHTS_AUDIT');
    const fiscalDocument=g.actionReference==null?ev?.documentRef:ev?.actions.find(x=>x.reference===g.actionReference)?.documentRef;
    if(!fiscalDocument)throw Error('CUSTODY_RIGHTS_FISCAL');
    const effect=require('./custody-rights-fiscal').effectFor(ev?.actions.find(x=>x.reference===g.actionReference),v.operation);
    const data={...l.rights,eventId:t.manifest[0].id,eventDigest:x.digest,fiscalDocument,...(effect?{fiscalEffect:effect}:{})};
    rightsByLeg.set(l.id,data);knownRightsDigests.add(hash(data));prev=m.sequence_no;prevDate=g.date;
   }
  }
  rightsEvents.push(t);
 }
 const fractionByLeg=new Map(),knownFractionDigests=new Set(),fractionKeys=new Set(),fractionCredits=new Set();
 const fractionAudit=db.prepare('SELECT entity_id,actor,occurred_at,action,after_json FROM audit_log WHERE entity=? ORDER BY id LIMIT 1001').all(FRACTION);
 if(fractionAudit.length>1000)throw Error('CUSTODY_FRACTION_LIMIT');
 for(const a of fractionAudit){
  const x=JSON.parse(a.after_json),t=x?.payload,k=JSON.stringify([t?.instrumentId,t?.reference]);
  if(!t||hash(t)!==x.digest||a.entity_id!==String(t.legs?.[0]?.id)||a.actor!==t.actor||a.occurred_at!==t.recordedAt||a.action!=='create'||!Array.isArray(t.legs)||!t.legs.length||fractionKeys.has(k)||t.confirmNotPreviouslyRecorded!==true||t.confirmSameIdentity!==true||t.confirmWholeUnits!==true||!t.legs.some(l=>l.cash))throw Error('CUSTODY_FRACTION_AUDIT');
  fractionKeys.add(k);
  const tax=require('./custody-fraction-fiscal').validateEvidence(t,{deposits,relationships},t.fiscalEvidence);
  if(hash(tax)!==hash(t.fiscalEvidence))throw Error('CUSTODY_FRACTION_FISCAL');
  let prev=null;const seen=new Set(),credits=new Set();
  for(const l of t.legs){
   const id=l.id,m=rowById.get(id),map=byId.get(id);
   if(seen.has(l.depositId)||!m||m.operation!==fractionOp||m.instrument_id!==t.instrumentId||m.operation_date!==t.date||m.settlement_date!==corporateSettlement.legDate(t,l.cash)||m.quantity!==l.quantityAfter||m.account_id!==(l.cash?.accountId??null)||m.amount_eur!==(l.cash?.gross??null)||m.actual_tax_eur!==(l.cash?.tax??null)||m.cached_json!=null||m.import_batch_id!=null||map?.deposit_id!==l.depositId||map.source!==t.source||map.recorded_at!==t.recordedAt||fractionByLeg.has(id)||rightsByLeg.has(id)||capitalByLeg.has(id)||spinoffsByLeg.has(id)||mergersByLeg.has(id)||splitsByLeg.has(id)||transfersByLeg.has(id)||prev!=null&&m.sequence_no!==prev+1)throw Error('CUSTODY_FRACTION_AUDIT');
   const {cached_json,...raw}=m;if(hash(raw)!==l.revision||map.movement_revision!==l.revision)throw Error('CUSTODY_FRACTION_AUDIT');
   if(l.cash){const credit=JSON.stringify([l.cash.accountId,corporateSettlement.eventDate(t),l.cash.creditRef]);if(fractionCredits.has(credit)||creditKeys.has(credit)||db.prepare('SELECT currency FROM accounts WHERE id=?').get(l.cash.accountId)?.currency!=='EUR'||l.cash.settlementDate!==corporateSettlement.eventDate(t)||typeof l.cash.creditRef!=='string'||!l.cash.creditRef.trim())throw Error('CUSTODY_FRACTION_DUPLICATE_CREDIT');credits.add(credit);}
   seen.add(l.depositId);prev=m.sequence_no;fractionByLeg.set(id,t);
  }
  for(const k of credits)fractionCredits.add(k);knownFractionDigests.add(hash(t));
 }
 const bootByLeg=new Map(),knownBootDigests=new Set(),bootKeys=new Set(),bootCredits=new Set();
 const bootAudit=db.prepare('SELECT entity_id,actor,occurred_at,action,after_json FROM audit_log WHERE entity=? ORDER BY id LIMIT 1001').all(BOOT);
 if(bootAudit.length>1000)throw Error('CUSTODY_BOOT_LIMIT');
 for(const a of bootAudit){
  const x=JSON.parse(a.after_json),t=x?.payload,k=JSON.stringify([t?.fromInstrumentId,t?.reference]);
  if(!t||hash(t)!==x.digest||a.entity_id!==String(t.legs?.[0]?.outId)||a.actor!==t.actor||a.occurred_at!==t.recordedAt||a.action!=='create'||!Array.isArray(t.legs)||!t.legs.length||bootKeys.has(k)||t.confirmNotPreviouslyRecorded!==true||t.confirmDocumentedAllocation!==true||!t.legs.some(l=>l.cash))throw Error('CUSTODY_BOOT_AUDIT');
  bootKeys.add(k);
  const fiscal=require('./custody-merger-cash-fiscal'),tax=fiscal.validateEvidence(t,{deposits,relationships},t.fiscalEvidence);
  if(hash(tax)!==hash(t.fiscalEvidence))throw Error('CUSTODY_BOOT_FISCAL');
  let prev=null;const seen=new Set(),credits=new Set();
  for(const l of t.legs){
   if(seen.has(l.depositId))throw Error('CUSTODY_BOOT_COVERAGE');seen.add(l.depositId);
   if(l.cash){const credit=JSON.stringify([l.cash.accountId,corporateSettlement.eventDate(t),l.cash.creditRef]);if(bootCredits.has(credit)||credits.has(credit)||fractionCredits.has(credit)||creditKeys.has(credit)||db.prepare('SELECT currency FROM accounts WHERE id=?').get(l.cash.accountId)?.currency!=='EUR'||l.cash.settlementDate!==corporateSettlement.eventDate(t)||typeof l.cash.creditRef!=='string'||!l.cash.creditRef.trim())throw Error('CUSTODY_BOOT_DUPLICATE_CREDIT');credits.add(credit);}
   for(const out of [true,false]){
    const id=out?l.outId:l.inId,m=rowById.get(id),map=byId.get(id),cash=out?l.cash:null;
    if(!m||m.operation!==(out?'Concambio con conguaglio uscita':'Concambio con conguaglio entrata')||m.instrument_id!==(out?t.fromInstrumentId:t.toInstrumentId)||m.operation_date!==t.date||m.settlement_date!==corporateSettlement.legDate(t,cash)||m.quantity!==(out?l.sourceQuantity:l.receivedQuantity)||m.account_id!==(cash?.accountId??null)||m.amount_eur!==(cash?.gross??null)||m.actual_tax_eur!==(cash?.tax??null)||m.cached_json!=null||m.import_batch_id!=null||map?.deposit_id!==l.depositId||map.source!==t.source||map.recorded_at!==t.recordedAt||bootByLeg.has(id)||fractionByLeg.has(id)||rightsByLeg.has(id)||capitalByLeg.has(id)||spinoffsByLeg.has(id)||mergersByLeg.has(id)||splitsByLeg.has(id)||transfersByLeg.has(id)||prev!=null&&m.sequence_no!==prev+1)throw Error('CUSTODY_BOOT_AUDIT');
    const {cached_json,...raw}=m,rev=out?l.outRevision:l.inRevision;if(hash(raw)!==rev||map.movement_revision!==rev)throw Error('CUSTODY_BOOT_AUDIT');
    bootByLeg.set(id,t);prev=m.sequence_no;
   }
  }
  for(const k of credits)bootCredits.add(k);knownBootDigests.add(hash(t));
 }
 const entries=rows.map(({cached_json,...m})=>{
  if(m.import_batch_id!=null&&typeof cached_json!=='string')throw Error('HISTORICAL_INPUT_MISSING');
  return {movement:m.import_batch_id!=null?historicalMovement(m,JSON.parse(cached_json)):m,revision:m.import_batch_id!=null?hash([m,cached_json]):hash(m),mapping:byId.get(m.id)??null, ...(transfersByLeg.has(m.id)?{transfer:transfersByLeg.get(m.id)}:{}),...(splitsByLeg.has(m.id)?{corporate:splitsByLeg.get(m.id)}:{}),...(mergersByLeg.has(m.id)?{merger:mergersByLeg.get(m.id)}:{}),...(spinoffsByLeg.has(m.id)?{spinoff:spinoffsByLeg.get(m.id)}:{}),...(capitalByLeg.has(m.id)?{capital:capitalByLeg.get(m.id)}:{}),...(rightsByLeg.has(m.id)?{rights:rightsByLeg.get(m.id)}:{}),...(fractionByLeg.has(m.id)?{fraction:fractionByLeg.get(m.id),fractionFiscal:fractionByLeg.get(m.id).fiscalEvidence.find(x=>x.depositId===byId.get(m.id)?.deposit_id)}:{}),...(bootByLeg.has(m.id)?{boot:bootByLeg.get(m.id),bootFiscal:require('./custody-merger-cash-fiscal').legEvidence({movement:m,mapping:byId.get(m.id)},bootByLeg.get(m.id).fiscalEvidence)}:{})};
 });
 validateIdentitySuccessions(instruments,entries);
 // Bind the pre-event source histories of both instruments (including mappings).
 for(const t of new Set([...mergersByLeg.values(),...spinoffsByLeg.values()])){
  const prefix=entries.filter(e=>[t.fromInstrumentId,t.toInstrumentId].includes(e.movement.instrument_id)&&e.movement.operation_date<t.date);
  if(hash(prefix)!==t.historyDigest)throw Error('CUSTODY_MERGER_HISTORY_STALE');
  const a=instruments.find(i=>i.id===t.fromInstrumentId),b=instruments.find(i=>i.id===t.toInstrumentId);
  if(!a||!b||a.isin_held!==t.fromIsin||b.isin_held!==t.toIsin||a.currency!==t.currency||b.currency!==t.currency)throw Error('CUSTODY_MERGER_IDENTITY');
 }
 for(const t of new Set(capitalByLeg.values())){
  const prefix=entries.filter(e=>e.movement.instrument_id===t.instrumentId&&e.movement.operation_date<t.date);
  if(hash(prefix)!==t.historyDigest)throw Error('CUSTODY_CAPITAL_HISTORY_STALE');
  const i=instruments.find(i=>i.id===t.instrumentId);
  if(!i||i.isin_held!==t.isin||i.currency!=='EUR'||i.quotation!=='Unità')throw Error('CUSTODY_CAPITAL_IDENTITY');
  // Do not silently duplicate a return as a generic cash deposit, including later edits.
  const credits=new Map();for(const l of t.legs)credits.set(l.accountId,(credits.get(l.accountId)??0n)+dec(l.net));
  if(t.status!=='pending'&&entries.some(e=>{const m=e.movement;return m.operation==='Versamento'&&m.instrument_id==null&&m.settlement_date===capitalSettlement(t)&&credits.has(m.account_id)&&m.amount_eur!=null&&(dec(m.amount_eur)===credits.get(m.account_id)||t.legs.some(l=>l.accountId===m.account_id&&dec(l.net)===dec(m.amount_eur)));}))throw Error('CUSTODY_CAPITAL_DUPLICATE_CREDIT');
 }
 for(const t of rightsEvents){
  const involved=entries.filter(e=>[t.instrumentId,t.rightsInstrumentId].includes(e.movement.instrument_id));
  if(hash(involved.filter(e=>e.movement.operation_date<t.allocationDate))!==t.historyDigest)throw Error('CUSTODY_RIGHTS_HISTORY_STALE');
  const end=t.manifest.at(-1).rights.date,ids=new Set(t.manifest.map(l=>l.id));
  if(involved.some(e=>e.movement.operation_date>=t.allocationDate&&e.movement.operation_date<=end&&!ids.has(e.movement.id)))throw Error('CUSTODY_RIGHTS_HISTORY_STALE');
  const i=instruments.find(i=>i.id===t.instrumentId),r=instruments.find(i=>i.id===t.rightsInstrumentId);
  if(!i||!r||i.isin_held!==t.shareIsin||r.isin_held!==t.rightsIsin||i.instrument_type!=='Azione'||r.instrument_type!=='Diritto di opzione'||i.currency!=='EUR'||r.currency!=='EUR'||i.quotation!=='Unità'||r.quotation!=='Unità'||r.maturity_date!=null&&r.maturity_date!==t.expiryDate)throw Error('CUSTODY_RIGHTS_IDENTITY');
  const daily=new Map();
  for(const l of t.manifest){const m=rowById.get(l.id);if(m.account_id==null)continue;const k=JSON.stringify([m.account_id,m.settlement_date]),v=daily.get(k)??[];v.push(dec(l.rights.expected.net));daily.set(k,v);}
  if(entries.some(e=>{const m=e.movement,v=daily.get(JSON.stringify([m.account_id,m.settlement_date]));if(!v||m.instrument_id!=null||m.amount_eur==null||!['Versamento','Prelievo'].includes(m.operation))return false;const n=dec(m.amount_eur)*(m.operation==='Prelievo'?-1n:1n);return v.includes(n)||n===v.reduce((a,b)=>a+b,0n)||n===v.filter(x=>(x>0n)===(n>0n)).reduce((a,b)=>a+b,0n);}))throw Error('CUSTODY_RIGHTS_DUPLICATE_CASH');
 }
 for(const t of new Set(fractionByLeg.values())){
  const involved=entries.filter(e=>e.movement.instrument_id===t.instrumentId),i=instruments.find(x=>x.id===t.instrumentId),ids=new Set(t.legs.map(l=>l.id));
  if(!i||i.isin_held!==t.isin||i.currency!=='EUR'||i.quotation!=='Unità'||i.instrument_type!=='Azione')throw Error('CUSTODY_FRACTION_IDENTITY');
  if(hash(involved.filter(e=>e.movement.operation_date<t.date))!==t.historyDigest||involved.some(e=>e.movement.operation_date===t.date&&!ids.has(e.movement.id)))throw Error('CUSTODY_FRACTION_HISTORY_STALE');
  const credits=new Map();for(const l of t.legs){if(!l.cash)continue;const a=credits.get(l.cash.accountId)??[];a.push(dec(l.cash.net));credits.set(l.cash.accountId,a);}
  if(entries.some(e=>{const m=e.movement,v=credits.get(m.account_id);return v&&m.instrument_id==null&&m.operation==='Versamento'&&m.settlement_date===corporateSettlement.eventDate(t)&&m.amount_eur!=null&&(v.includes(dec(m.amount_eur))||dec(m.amount_eur)===v.reduce((a,b)=>a+b,0n));}))throw Error('CUSTODY_FRACTION_DUPLICATE_CREDIT');
 }
 for(const t of new Set(bootByLeg.values())){
  const involved=entries.filter(e=>[t.fromInstrumentId,t.toInstrumentId].includes(e.movement.instrument_id)),i=instruments.find(x=>x.id===t.fromInstrumentId),z=instruments.find(x=>x.id===t.toInstrumentId),ids=new Set(t.legs.flatMap(l=>[l.outId,l.inId]));
  if(!i||!z||i.id===z.id||i.isin_held!==t.fromIsin||z.isin_held!==t.toIsin||[i,z].some(x=>x.currency!=='EUR'||x.quotation!=='Unità'||x.instrument_type!=='Azione'))throw Error('CUSTODY_BOOT_IDENTITY');
  if(hash(involved.filter(e=>e.movement.operation_date<t.date))!==t.historyDigest||involved.some(e=>e.movement.operation_date===t.date&&!ids.has(e.movement.id)))throw Error('CUSTODY_BOOT_HISTORY_STALE');
  const credits=new Map();for(const l of t.legs){if(!l.cash)continue;const a=credits.get(l.cash.accountId)??[];a.push(dec(l.cash.net));credits.set(l.cash.accountId,a);}
  if(entries.some(e=>{const m=e.movement,v=credits.get(m.account_id);return v&&m.instrument_id==null&&m.operation==='Versamento'&&m.settlement_date===corporateSettlement.eventDate(t)&&m.amount_eur!=null&&(v.includes(dec(m.amount_eur))||dec(m.amount_eur)===v.reduce((a,b)=>a+b,0n));}))throw Error('CUSTODY_BOOT_DUPLICATE_CREDIT');
 }
 const identityEvents=require('./custody-identity').read(db,{instruments,entries,deposits,relationships,accountLinks});
 return {instruments,entries,deposits,relationships,accountLinks,maps,knownTransferIds,knownMergerDigests,knownSpinoffDigests,knownCapitalDigests,knownRightsDigests,knownFractionDigests,knownBootDigests,rightsEvents,identityEvents};
}
function inspect(db){const c=load(db);return replayCustody(c.instruments,c.entries,c);}
module.exports={replayCustody,inspect,load,revision:hash,SECURITY_TRANSFER,transferOps,CORPORATE_SPLIT,CORPORATE_MARKER,MERGER,mergerOps,SPINOFF,spinoffOps,CAPITAL,capitalOp,RIGHTS,rightsOps,FRACTION,fractionOp,BOOT,bootOps};
