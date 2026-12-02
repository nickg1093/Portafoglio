'use strict';
// Resident individual, outside business activity, regime amministrato only.
// D.L. 66/2014 art. 3; D.Lgs. 461/1997 art. 6; Circ. AE 19/E 2014.
// Supported period: 2021-2026. Amounts in EUR, decimal strings, no IEEE-754 money arithmetic.
const S=10n**18n;
function d(v) {
  if(typeof v!=='string'||v.length>65||!/^[-+]?\d+(?:\.\d{1,18})?$/.test(v)) throw Error('Importo decimale non valido');
  const [a,b='']=v.replace(/^[-+]/,'').split('.');
  return (BigInt(a)*S+BigInt(b.padEnd(18,'0')))*(v[0]==='-'?-1n:1n);
}
function rnd(n,q) {return n<0n?-rnd(-n,q):(n+q/2n)/q;}
const mul=(a,b)=>rnd(a*b,S);
const fmt=n=>{if(n===null)return null;const a=n<0n?-n:n;const f=(a%S).toString().padStart(18,'0').replace(/0+$/,'');return (n<0n?'-':'')+(a/S)+(f?'.'+f:'');};
const money=n=>n===null?null:fmt(rnd(n,S/100n)*(S/100n));
const ordinary=d('0.26'), publicRate=d('0.125'), publicFactor=d('0.4808');
function date(v) {if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('Data non valida');const x=new Date(v+'T00:00:00Z');if(isNaN(x)||x.toISOString().slice(0,10)!==v)throw Error('Data non valida');return v;}
const VALID_FROM='2021-01-01',VALID_THROUGH='2026-12-31';
function validity(day){
 date(day);
 const daysRemaining=Math.round((Date.parse(VALID_THROUGH+'T00:00:00Z')-Date.parse(day+'T00:00:00Z'))/86400000);
 return {from:VALID_FROM,through:VALID_THROUGH,asOf:day,daysRemaining,status:day<VALID_FROM?'unsupported':day>VALID_THROUGH?'expired':daysRemaining<=30?'expiring':'valid'};
}
function period(v) {const s=validity(v);if(s.status==='unsupported'||s.status==='expired')throw Error('Periodo fiscale non verificato');}
function nonnegative(v){const n=d(v);if(n<0n)throw Error('Base negativa');return n;}
function factor(t,share){if(t==='ordinary')return S;if(t==='public')return publicFactor;if(t==='fund'){const q=nonnegative(share);if(q>S)throw Error('Quota white list non valida');return S-mul(q,S-publicFactor);}throw Error('Trattamento fiscale non verificato');}
// Explicit, independently established tax bases only. No classification from ticker/ISIN.
// Capital: positive statutory base, before withholding; adjustment: signed confirmed equalization base.
// Other: signed fiscal gain/loss, already net of applicable costs and separated from capital income.
function component(c){const n=d(c.basis);if(c.kind==='capital'&&n<0n)throw Error('Reddito di capitale negativo');if(!['capital','other','adjustment'].includes(c.kind))throw Error('Natura fiscale non valida');const f=factor(c.treatment,c.whiteListShare);if(c.kind==='other'){if(c.treatment==='fund'&&n>0n)throw Error('Plus OICR da classificare come reddito di capitale');return {capital:0n,other:mul(n,f)};}if(c.kind==='adjustment'&&c.treatment!=='public'&&c.treatment!=='ordinary')throw Error('Conguaglio non supportato');return {capital:c.treatment==='public'?mul(n,publicRate):mul(mul(n,f),ordinary),other:0n};}
// Each scope is a certified separate administered tax pool, with closing snapshot on asOf.
// A snapshot is never used for events on/before that date; balances must already be normalized.
function replayFiscal(events,scopes=[],asOf='2026-11-30',transfers=[]){
  period(asOf);const pools=new Map(),output=[],transferResults=[],transit=new Map();let last=null;
  for(const s of scopes){if(typeof s.id!=='string'||!s.id||pools.has(s.id)||s.regime!=='amministrato')throw Error('Rapporto fiscale non valido');date(s.asOf);if(s.asOf>asOf)throw Error('Saldo iniziale futuro');const y=Number(s.asOf.slice(0,4));const seen=new Set();const lots=s.losses.map(l=>{if(!Number.isInteger(l.year)||l.year>y||l.year+4<y||seen.has(l.year))throw Error('Anno minus non valido');seen.add(l.year);return {year:l.year,remaining:nonnegative(l.remaining)};}).sort((a,b)=>a.year-b.year);pools.set(s.id,{asOf:s.asOf,lots,blocked:false});}
  for(let j=1;j<events.length;j++){const a=events[j-1],b=events[j];if(b.date<a.date||b.date===a.date&&b.sequence<=a.sequence)throw Error('Ordine fiscale non valido');}
  const timeline=events.map(e=>({e,date:e.date,order:e.sequence}));
  // Closing debits and receipt credits occur AFTER ordinary events on that civil day.
  // Receipts may only fund later days. No synthetic taxable or monetary events.
  for(const t of transfers){
    if(t.closedOn<=asOf)timeline.push({t,date:t.closedOn,order:Infinity,leg:'out'});
    if(t.receivedOn<=asOf)timeline.push({t,date:t.receivedOn,order:Infinity,leg:'in'});
  }
  timeline.sort((a,b)=>a.date.localeCompare(b.date)||a.order-b.order||(a.leg==='out'?-1:1)-(b.leg==='out'?-1:1));
  for(const item of timeline){
    if(item.t){
      const t=item.t,src=pools.get(t.from),dst=pools.get(t.to),year=Number(item.date.slice(0,4));
      const block=()=>{if(src)src.blocked=true;if(dst)dst.blocked=true;};
      if(item.leg==='out'){
        const live=src?.lots.filter(l=>l.year+4>=year&&l.remaining>0n).sort((a,b)=>a.year-b.year)??[];
        const ok=t.valid===true&&src&&!src.blocked&&!src.closed&&item.date>src.asOf&&live.length===t.losses.length&&live.every((l,j)=>l.year===t.losses[j].year&&l.remaining===d(t.losses[j].remaining));
        if(!ok){block();transit.set(t.id,false);transferResults.push({id:t.id,leg:'out',status:'blocked'});}
        else{src.lots=[];src.closed=true;transit.set(t.id,true);transferResults.push({id:t.id,leg:'out',status:'applied'});}
      }else{
        const ok=transit.get(t.id)===true&&dst&&!dst.blocked&&!dst.closed&&item.date>dst.asOf&&t.losses.every(l=>l.year+4>=year);
        if(!ok){block();transferResults.push({id:t.id,leg:'in',status:'blocked'});}
        else{for(const l of t.losses){let lot=dst.lots.find(x=>x.year===l.year);if(!lot){lot={year:l.year,remaining:0n};dst.lots.push(lot);}lot.remaining+=d(l.remaining);}transferResults.push({id:t.id,leg:'in',status:'applied'});}
      }
      continue;
    }
    const e=item.e;period(e.date);if(e.date>asOf||!Number.isSafeInteger(e.sequence)||e.sequence<0||last&&(e.date<last.date||e.date===last.date&&e.sequence<=last.sequence))throw Error('Ordine fiscale non valido');last=e;const p=pools.get(e.scope);const eligible=p&&e.date>p.asOf&&!p.blocked&&!p.closed;const actual=e.actualTax==null?null:fmt(d(e.actualTax));const original=e.originalTax==null?null:fmt(d(e.originalTax));let cap=0n,used=0n,created=0n,otherTax=0n;let reason=null;
    const blockPossiblePools=()=>{for(const q of p?[p]:e.scopeKnown===true?[]:pools.values())if(e.date>q.asOf)q.blocked=true;};
    if(p?.closed&&e.mayAffectLosses!==false){p.blocked=true;reason='Evento fiscale dopo chiusura rapporto';}
    else if(e.unresolved){reason='Base fiscale o classificazione mancante';if(e.mayAffectLosses!==false)blockPossiblePools();}
    else {
      // Validate every component before touching the pool. Components of one event
      // represent the same fiscal realization, not independently ordered operations.
      let other=0n;
      for(const c of e.components){const x=component(c);cap+=x.capital;other+=x.other;}
      if(other!==0n){
        if(!eligible){reason='Zainetto non verificato alla data';if(!p)blockPossiblePools();}
        else {const year=Number(e.date.slice(0,4));
          if(other<0n){const a=-other;let l=p.lots.find(l=>l.year===year);if(!l){l={year,remaining:0n};p.lots.push(l);}l.remaining+=a;created=a;}
          else {let left=other;for(const l of p.lots.sort((a,b)=>a.year-b.year)){if(l.year+4<year||l.year>year)continue;const take=l.remaining<left?l.remaining:left;l.remaining-=take;left-=take;used+=take;if(!left)break;}otherTax=mul(left,ordinary);}
        }
      }
    }
    let estimated=reason?null:money(cap+otherTax);
    if(e.expectedLosses&&!reason&&(used!==nonnegative(e.expectedLosses.used)||created!==nonnegative(e.expectedLosses.created))){blockPossiblePools();reason='Compensazioni documentate non riconciliate';estimated=null;}
    const reconciliation=actual!==null&&estimated!==null&&money(d(actual))!==estimated;
    if(reconciliation&&(used!==0n||created!==0n||e.components.some(c=>c.kind==='other')))blockPossiblePools();
    output.push({sequence:e.sequence,estimated,actual,original,used:reason?null:fmt(used),created:reason?null:fmt(created),status:reason?'pending':reconciliation?'reconcile':'calculated',reason,reconciliation});
  }
  const y=Number(asOf.slice(0,4));return {rows:output,...(transfers.length?{transfers:transferResults}:{}),pools:[...pools].map(([id,p])=>({id,blocked:p.blocked,...(p.closed?{closed:true}:{}),losses:p.lots.filter(l=>l.year+4>=y&&l.remaining>0n).map(l=>({year:l.year,expires:l.year+4,remaining:fmt(l.remaining)}))}))};
}
// FTT on a VERIFIED daily net taxable base, not an individual gross acquisition.
// L. 228/2012 art. 1 c. 491; D.M. 21/2/2013 art. 6; L. 199/2025 art. 1 c. 29.
function tobin({date:day,taxable,market,netBase}){period(day);if(taxable===false)return '0';if(taxable!==true||!['regulated','otc'].includes(market)||netBase==null)return null;const rate=day<'2026-01-01'?(market==='regulated'?'0.001':'0.002'):(market==='regulated'?'0.002':'0.004');return money(mul(nonnegative(netBase),d(rate)));}
// Full-year indicative domestic stamp duty, only with the certified relevant base.
// DPR 642/1972 tariff art. 13 c. 2-bis/2-ter, DM 24/5/2012. Not IVAFE.
function annualBollo({date:day,kind,value,groupAverage,accountAverage}){period(day);if(kind==='securities')return value==null?null:money(mul(nonnegative(value),d('0.002')));if(kind==='currentAccount'){if(groupAverage==null||accountAverage==null)return null;return d(accountAverage)<0n||d(groupAverage)<=d('5000')?'0':'34.2';}return null;}
// Limited historical preview, never modifies the certified pools or uses current market data.
// Imported classifications and gross amounts are provisional, not verified legal/broker facts.
function estimateImported(rows,instruments,asOf='2026-11-30'){
  const master=new Map(instruments.map(i=>[i.id,i]));const labels=[];
  const events=Array.from(rows,m=>{const i=master.get(m.instrument_id),op=m.operation;let components=[],unresolved=false,source='no-income-tax-event';
    if(!i){unresolved=true;source='instrument-missing';}
    else if(op==='Acquisto'&&i.instrument_type!=='Titolo di Stato'&&i.instrument_type!=='Obbligazione'&&i.instrument_type!=='Certificato'&&m.accrued_eur==null){/* no income-tax component; Tobin separate */}
    else if(op==='Cedola'&&i.instrument_type==='Titolo di Stato'&&/^IT/.test(i.isin_held||'')&&m.amount_eur!=null){components=[{kind:'capital',basis:m.amount_eur,treatment:'public'}];source='imported-public-gross-provisional';}
    else if(op==='Dividendo'&&i.instrument_type==='Azione'&&/^IT/.test(i.isin_held||'')&&m.amount_eur!=null){components=[{kind:'capital',basis:m.amount_eur,treatment:'ordinary'}];source='imported-domestic-dividend-assumption';}
    else {unresolved=true;source='contract-or-tax-base-needed';}
    labels.push(source);return {date:m.settlement_date??m.operation_date,sequence:m.sequence_no,components,unresolved,actualTax:m.actual_tax_eur,originalTax:m.original_tax_eur};});
  const result=replayFiscal(events,[],asOf);return result.rows.map((r,j)=>({...r,source:labels[j],status:r.status==='calculated'?'provisional':r.status}));
}
// TUIR art. 68 c. 6: remove accrued unpaid capital income from both gross proceeds and gross cost.
// All inputs must refer to the disposed quantity, in EUR; costs must not be included twice.
function disposalBase({proceeds,cost,accruedAtSale,accruedAtCost,expenses,source}){
  if(typeof source!=='string'||!source.trim())throw Error('Fonte delle basi fiscali richiesta');
  return fmt(nonnegative(proceeds)-nonnegative(accruedAtSale)-nonnegative(cost)+nonnegative(accruedAtCost)-nonnegative(expenses));
}
// Signed adjustment for the D.Lgs.239/1996 equalization mechanism, only when applicable and confirmed.
function accruedAdjustment({operation,interest,discount,source}){
  if(typeof source!=='string'||!source.trim()||!['Acquisto','Vendita','Rimborso'].includes(operation))throw Error('Conguaglio non documentato');
  return fmt((nonnegative(interest)+nonnegative(discount))*(operation==='Acquisto'?-1n:1n));
}
// D.M. 21/02/2013 artt. 4,6: one complete, confirmed daily settlement group, same taxpayer,
// instrument, responsible intermediary and market category. Mixed groups need separate verification.
function dailyEquityFTT({date:day,taxable,market,executions,source,complete}){
  period(day);if(taxable===false)return {base:'0',tax:'0'};
  if(taxable!==true||complete!==true||typeof source!=='string'||!source.trim()||!['regulated','otc'].includes(market)||!Array.isArray(executions)||!executions.length)return null;
  let bought=0n,sold=0n,value=0n;
  for(const x of executions){if(x.date!==day||x.market!==market||!['buy','sell'].includes(x.side))return null;const q=nonnegative(x.quantity);if(q===0n)throw Error('Quantità FTT nulla');if(x.side==='buy'){bought+=q;value+=q*nonnegative(x.priceEur);}else sold+=q;}
  const base=bought>sold?rnd(value*(bought-sold),bought*S):0n;
  return {base:fmt(base),tax:tobin({date:day,taxable:true,market,netBase:fmt(base)})};
}
function summarizeFiscal(rows){
  const years=new Map();
  for(const r of rows){const year=date(r.fiscalDate).slice(0,4);let y=years.get(year);if(!y){y={year,count:0,estimatedCount:0,actualCount:0,effectiveCount:0,pendingCount:0,reconcileCount:0,estimated:0n,actual:0n,effective:0n};years.set(year,y);}
    y.count++;if(r.status==='pending')y.pendingCount++;if(r.reconciliation)y.reconcileCount++;
    for(const k of ['estimated','actual','effective'])if(r[k]!=null){y[k]+=d(r[k]);y[k+'Count']++;}
  }
  return [...years.values()].map(y=>({...y,estimated:fmt(y.estimated),actual:fmt(y.actual),effective:fmt(y.effective)}));
}
function netOfTax(gross,tax){return tax==null?null:fmt(d(gross)-d(tax));}
module.exports={validity,replayFiscal,tobin,annualBollo,estimateImported,netOfTax,disposalBase,accruedAdjustment,dailyEquityFTT,summarizeFiscal};
