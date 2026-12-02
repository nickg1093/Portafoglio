'use strict';
const { replay, historicalMovement } = require('./ledger');
const {cashDay}=require('./cash-dates');
const { replayFiscal, tobin, netOfTax, disposalBase, accruedAdjustment, dailyEquityFTT, summarizeFiscal } = require('./fiscal');
const trades = new Set(['Acquisto','Vendita','Rimborso']);
const income = new Set(['Cedola','Dividendo','Premio fedeltà','Altro provento']);
const neutral = new Set(['Frazionamento','Commissione/Spesa','Imposta di bollo','Versamento','Prelievo','Trasferimento uscita','Trasferimento entrata','Trasferimento titoli uscita','Trasferimento titoli entrata']);
const zero = v => typeof v === 'string' && /^[+-]?0+(?:\.0+)?$/.test(v);
const absentOrZero = v => v == null || zero(v);
const validProfile = p => p && ['equity','bond','fund','derivative','etc'].includes(p.kind) && (p.kind==='fund'?p.treatment==='fund':p.kind==='bond'?['ordinary','public'].includes(p.treatment):p.treatment==='ordinary') && typeof p.source === 'string' && p.source.trim();
function provisionalProfile(i) {
  if (!i) return null;
  const kind = {Azione:'equity', ETF:'fund', Fondo:'fund', ETC:'etc', 'Titolo di Stato':'bond', Obbligazione:'bond'}[i.instrument_type];
  if (!kind) return null;
  const treatment = kind==='fund'?'fund': i.instrument_type==='Titolo di Stato'?'public':'ordinary';
  return {kind,treatment,source:'Anagrafica importata: classificazione da confermare',verified:false};
}
// taxInput is per event, supplied by the caller, not inferred from a present-day quote.
// bases.other is the signed fiscal gain/loss after costs; bases.capital is nonnegative;
// bases.adjustment is a signed D.Lgs.239 equalization basis, never a generic refund.
function buildFiscalEvent(m, a, i, profile, taxInput = {}) {
  if(profile!=null&&!validProfile(profile)) throw Error('Profilo fiscale non valido');
  const p = profile ?? provisionalProfile(i);
  const date = taxInput.date ?? m.settlement_date ?? m.operation_date;
  const flags = [];
  if (!taxInput.date && !m.settlement_date) flags.push('DATA_FISCALE_NON_CONFERMATA');
  if(taxInput.scope!=null && !Number.isSafeInteger(taxInput.fiscalSequence)) flags.push('ORDINE_FISCALE_NON_CONFERMATO');
  if (p && !p.verified) flags.push('CLASSIFICAZIONE_NON_CONFERMATA');
  const components=[];
  const op=m.operation;
  if(taxInput.bases&&taxInput.bondCalculation)throw Error('Doppia fonte delle basi fiscali');
  const bases=taxInput.bondCalculation && p?.kind==='bond' && taxInput.basesConfirmed===true && taxInput.basesSource
    ? {...(taxInput.bondCalculation.equalization?{adjustment:accruedAdjustment({...taxInput.bondCalculation.equalization,operation:op,source:taxInput.basesSource})}:{}),
      ...(taxInput.bondCalculation.disposal?{other:disposalBase({...taxInput.bondCalculation.disposal,source:taxInput.basesSource})}:{})}
    :taxInput.bases;
  let unresolved=false, mayAffectLosses=false, reason=null;
  if(bases && !p?.verified) flags.push('PROFILO_FISCALE_NON_VERIFICATO');
  const fail=(code,affects)=>{unresolved=true;reason=code;mayAffectLosses=mayAffectLosses||affects;};
  function add(kind,basis){
    if(kind==='other')mayAffectLosses=true;
    if(p.treatment==='fund' && taxInput.whiteListShare==null){fail('QUOTA_WHITE_LIST_STORICA_MANCANTE',kind==='other');return;}
    components.push({kind,basis,treatment:p.treatment,whiteListShare:taxInput.whiteListShare});
  }
  if(neutral.has(op)) {/* no income tax; stamp duty/fees already in ledger */}
  else if(op==='Interessi conto') fail('INTERESSI_CONTO_BASE_DA_RICONCILIARE',false);
  else if (!p) fail('CLASSIFICAZIONE_MANCANTE',op!=='Acquisto');
  else if (bases && typeof taxInput.basesSource==='string' && taxInput.basesSource.trim() && taxInput.basesConfirmed===true) {
    if(op==='Acquisto'&&(bases.other!=null||bases.capital!=null))fail('BASE_ACQUISTO_NON_VALIDA',false);
    else if(p.kind==='bond'&&op==='Acquisto'&&bases.adjustment==null)fail('CONGUAGLIO_RATEO_SCARTO_DA_VERIFICARE',false);
    else if(p.kind==='bond'&&['Vendita','Rimborso'].includes(op)&&(bases.other==null||(bases.capital==null&&bases.adjustment==null)))fail('BASE_FISCALE_VENDITA_RIMBORSO_INCOMPLETA',true);
    else if(!['capital','other','adjustment'].some(k=>bases[k]!=null)) fail('BASI_FISCALI_MANCANTI',op!=='Acquisto');
    else for(const k of ['capital','other','adjustment']) if(bases[k]!=null) add(k,bases[k]);
  } else if (op==='Acquisto') {
    if(p.kind==='bond') {
      if(!absentOrZero(m.accrued_eur)||!absentOrZero(m.issue_discount_eur)) fail('CONGUAGLIO_RATEO_SCARTO_DA_VERIFICARE',false);
      else if(i && i.accrual_start===m.operation_date && i.issue_price==='100') flags.push('SOTTOSCRIZIONE_ALLA_PARI_DA_CONFERMARE');
      else if(i && i.structure==='Zero coupon' && i.issue_price && /^\d+(?:\.\d+)?$/.test(i.issue_price) && BigInt(i.issue_price.split('.')[0])>=100n) flags.push('ZERO_COUPON_SENZA_DISAGGIO_POSITIVO_DA_CONFERMARE');
      else fail('CONGUAGLIO_RATEO_SCARTO_DA_VERIFICARE',false);
    } else if(!absentOrZero(m.accrued_eur)||!absentOrZero(m.issue_discount_eur)) fail('CONGUAGLIO_NON_CLASSIFICATO',false);
  } else if (income.has(op)) {
    if(m.amount_eur==null) fail('IMPORTO_LORDO_MANCANTE',p.kind==='derivative');
    else if(p.kind==='derivative') {add('other',m.amount_eur);mayAffectLosses=true;}
    else if(p.kind==='bond' && ['Cedola','Premio fedeltà'].includes(op)) {add('capital',m.amount_eur);if(taxInput.basesConfirmed!==true)flags.push('BASE_LORDA_REGISTRATA_NON_RICONCILIATA');}
    else if(p.kind==='equity' && op==='Dividendo' && (taxInput.domesticDividend===true || (!p.verified && /^IT/.test(i.isin_held||'')))) {add('capital',m.amount_eur);if(taxInput.domesticDividend!==true)flags.push('RESIDENZA_EMITTENTE_DA_CONFERMARE');}
    else if(p.kind==='fund' && op==='Dividendo' && taxInput.basesConfirmed===true && taxInput.basesSource) add('capital',m.amount_eur);
    else fail('BASE_RITENUTE_O_NATURA_PROVENTO_MANCANTE',true);
  } else if(trades.has(op)) {
    if(p.kind==='fund' && taxInput.fundDifference!=null && taxInput.basesConfirmed===true && taxInput.basesSource){
      add(taxInput.fundDifference.startsWith('-')&&!zero(taxInput.fundDifference)?'other':'capital',taxInput.fundDifference);
    } else if(p.kind==='bond'||p.kind==='fund') fail('BASE_FISCALE_VENDITA_RIMBORSO_DA_VERIFICARE',true);
    else if(taxInput.costConfirmed===true && taxInput.basesSource && a && a.realized!=null){add('other',a.realized);mayAffectLosses=true;}
    else fail('COSTO_FISCALE_DA_VERIFICARE',true);
  } else fail('OPERAZIONE_NON_SUPPORTATA',true);
  if(taxInput.scope==null && mayAffectLosses) flags.push('RAPPORTO_FISCALE_NON_CONFERMATO');
  // Do not mutate a certified pool using a provisional date, classification or basis.
  const scope=taxInput.scope;
  if(mayAffectLosses&&scope!=null&&flags.length&&!unresolved)fail('DATI_FISCALI_NON_CONFERMATI',true);
  const event={sequence:taxInput.fiscalSequence??m.sequence_no,date,scope,components,unresolved,mayAffectLosses,actualTax:m.actual_tax_eur,originalTax:m.original_tax_eur};
  return {event,sourceSequence:m.sequence_no,sourceDate:m.operation_date,cashDate:cashDay(m)??m.operation_date,cashDateConfirmed:m.settlement_date!=null,instrumentId:m.instrument_id??null,operation:m.operation,costsProvisional:m.costsProvisional===true,flags,reason,source:p?.source??null,gross:a?.gross??null,accountingNet:a?.net??null,fttActual:m.import_batch_id!=null?m.actual_tobin_eur??null:m.tobin_eur??null,fttLegacy:m.import_batch_id!=null?m.tobin_eur??null:null,fttEstimated:taxInput.ftt ? (taxInput.ftt.executions?dailyEquityFTT(taxInput.ftt)?.tax??null:tobin(taxInput.ftt)):null};
}
// Offline replay: ledger order is trade order; fiscal replay uses fiscal date and sequence.
// The only retained per-movement structures are the fiscal input/output; no workbook cells copied.
function reconstruct({instruments,movements,scopes=[],asOf,profileFor=()=>null,inputFor=()=>({}),deferOutsidePeriod=false}) {
  if(typeof asOf!=='string') throw Error('Data di riferimento richiesta');
  const master=new Map(instruments.map(i=>[i.id,i]));
  const pending=[];const fttGroups=new Set();let current;
  function* resolved(){for(const row of movements){let m=row;if(typeof row.cached_json==='string'){const c=JSON.parse(row.cached_json);m={...historicalMovement(row,c),actual_tobin_eur:row.tobin_eur,original_tax_eur:c.AA??null,costsProvisional:trades.has(row.operation)&&(row.commission_eur==null||row.tobin_eur==null)};} current=m;yield m;}}
  const accounting=replay(instruments,resolved(),a=>{
    const i=master.get(current.instrument_id);
    const input=inputFor(current,i);
    if(input.ftt&&typeof input.ftt.source!=='string')throw Error('Fonte FTT richiesta');
    if(input.ftt?.taxable===true){
      if(typeof input.ftt.groupId!=='string'||!input.ftt.groupId||!input.ftt.source) throw Error('Base FTT giornaliera non documentata');
      if(fttGroups.has(input.ftt.groupId)) throw Error('Gruppo FTT duplicato');
      fttGroups.add(input.ftt.groupId);
    }
    pending.push({...buildFiscalEvent(current,a,i,profileFor(i,current),input),movementId:current.id??null,accountId:current.account_id??null});
  });
  return projectEvents({accounting,pending,scopes,asOf,deferOutsidePeriod});
}
function projectEvents({accounting,pending,scopes=[],asOf,deferOutsidePeriod=false,transfers=[]}){
  pending.sort((a,b)=>a.event.date.localeCompare(b.event.date)||a.event.sequence-b.event.sequence);
  const through=deferOutsidePeriod&&asOf>'2026-12-31'?'2026-12-31':asOf;
  const eligible=deferOutsidePeriod?pending.filter(x=>x.event.date>='2021-01-01'&&x.event.date<=through):pending;
  const fiscal=through<'2021-01-01'&&deferOutsidePeriod?{rows:[],pools:[]}:replayFiscal(eligible.map(x=>x.event),scopes,through,transfers);
  const project=(r,x)=>{
    const effective=r.actual??r.estimated;return {...r,movementId:x.movementId,accountId:x.accountId,...(Object.hasOwn(x,'relationshipId')?{relationshipId:x.relationshipId,depositId:x.depositId}:{}),components:x.event.components,sourceSequence:x.sourceSequence,sourceDate:x.sourceDate,cashDate:x.cashDate,cashDateConfirmed:x.cashDateConfirmed,instrumentId:x.instrumentId,operation:x.operation,costsProvisional:x.costsProvisional,fiscalDate:x.event.date,effective,gross:x.gross,netEffective:x.accountingNet,netEstimated:x.accountingNet??(x.gross==null||r.estimated==null?null:netOfTax(x.gross,r.estimated)),
      status:r.status==='pending'||r.status==='reconcile'?r.status:x.flags.length?'provisional':'calculated',flags:x.flags,reason:x.reason??r.reason,source:x.source,fttActual:x.fttActual,fttLegacy:x.fttLegacy,fttEstimated:x.fttEstimated};
  };
  const rows=fiscal.rows.map((r,j)=>project(r,eligible[j]));
  const deferred=deferOutsidePeriod?pending.filter(x=>x.event.date<'2021-01-01'||x.event.date>through).map(x=>project({sequence:x.event.sequence,estimated:null,actual:x.event.actualTax??null,original:x.event.originalTax??null,used:null,created:null,status:'pending',reason:x.event.date>asOf?'Regolamento fiscale futuro':'Periodo fiscale non verificato',reconciliation:false},x)):[];
  return {accounting,pools:fiscal.pools,rows,annual:summarizeFiscal(rows),deferred,...(transfers.length?{transferResults:fiscal.transfers??[]}: {})};
}
module.exports={buildFiscalEvent,reconstruct,projectEvents};
