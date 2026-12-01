'use strict';
// Accounting only. Decimal strings in/out; no network, fiscal-rate lookup or database side effects.
// 18 decimal places internally; division/multiplication rounded half away from zero.
const SCALE = 10n ** 18n;
function rounded(n,d) {
  if (d <= 0n) throw new Error('Divisore non valido');
  return n < 0n ? -rounded(-n,d) : (n+d/2n)/d;
}
function decimal(v) {
  if (typeof v !== 'string' || v.length > 80) throw new Error('Atteso numero decimale testuale');
  const m = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,2}))?$/.exec(v);
  if (!m) throw new Error('Numero decimale non valido');
  const f=m[3]||'', e=18+Number(m[4]||0)-f.length;
  if (Math.abs(e)>80 || m[2].length+f.length>60) throw new Error('Precisione fuori limite');
  const n=BigInt(m[2]+f)*(m[1]==='-'?-1n:1n);
  if(e>=0) return n*10n**BigInt(e);
  const d=10n**BigInt(-e);
  if(n%d!==0n) throw new Error('Input oltre 18 decimali');
  return n/d;
}
function format(n) {
  if(n===null) return null;
  const sign=n<0n?'-':''; n=n<0n?-n:n;
  const f=(n%SCALE).toString().padStart(18,'0').replace(/0+$/,'');
  return sign+(n/SCALE).toString()+(f?'.'+f:'');
}
const mul=(a,b)=>rounded(a*b,SCALE);
const div=(a,b)=>rounded(a*SCALE,b);
const zero=v=>v==null?0n:decimal(v);
function nonnegative(v) { const n=decimal(v); if(n<0n) throw new Error('Valore negativo non ammesso'); return n; }
function positive(v) { const n=nonnegative(v); if(n===0n) throw new Error('Valore positivo richiesto'); return n; }
const income=new Set(['Dividendo','Cedola','Premio fedeltà','Altro provento']);
const expenses=new Set(['Commissione/Spesa','Imposta di bollo']);
const trade=new Set(['Acquisto','Vendita','Rimborso']);
const cashOnly=new Set(['Versamento','Prelievo','Trasferimento uscita','Trasferimento entrata','Interessi conto']);
const valid=new Set([...trade,...income,...expenses,'Frazionamento',...cashOnly]);
const addNet=(a,b)=>a===null||b===null?null:a+b;
function dateOK(s) { if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d=new Date(s+'T00:00:00Z'); return !isNaN(d)&&d.toISOString().slice(0,10)===s; }
const securitiesTransfer=new Set(['Trasferimento titoli uscita','Trasferimento titoli entrata']);
const bootOps=new Set(['Concambio con conguaglio uscita','Concambio con conguaglio entrata']);
const corporateExchangeOps=new Set(['Concambio titoli uscita','Concambio titoli entrata']);
const rightsOps=new Set(["Assegnazione diritti costo uscita","Assegnazione diritti entrata","Esercizio diritti uscita","Esercizio azioni entrata","Vendita diritti","Scadenza diritti"]);
const corporateSpinoffOps=new Set(['Scissione costo uscita','Scissione titoli entrata']);
function replay(instruments, movements, onMovement=()=>{}, {allowCustodyTransfers=false,allowHistoricalTransit=false,allowCorporateExchanges=false,allowCorporateSpinoffs=false,allowCapitalReturns=false,allowRights=false,allowFractionSettlements=false,allowMergerCash=false}={}) {
  const states=new Map(), accounts=new Map(); let previous=null, unassigned=0;const pendingTransfers=new Map(),exchangeIds=new Set(),capitalIds=new Set();let pendingExchange=null,pendingRights=null,pendingBoot=null;const bootIds=new Set();const rightsIds=new Set(),fractionIds=new Set();
  for(const i of instruments) {
    if(i.id==null||states.has(i.id)||!['Unità','% nominale'].includes(i.quotation)) throw new Error('Anagrafica non valida');
    states.set(i.id,{i,qty:0n,cost:0n,gross:0n,net:0n,referenceNet:0n,proceedsGross:0n,proceedsNet:0n,referenceProceedsNet:0n,invested:0n,realized:0n,account:undefined});
  }
  for(const m of movements) {
    const op=m.operation, key=m.instrument_id, s=states.get(key),internal=allowCustodyTransfers&&securitiesTransfer.has(op),spinoff=allowCorporateSpinoffs&&corporateSpinoffOps.has(op),exchange=allowCorporateExchanges&&corporateExchangeOps.has(op)||spinoff,capital=allowCapitalReturns&&op==='Rimborso parziale capitale',rights=allowRights&&rightsOps.has(op),fraction=allowFractionSettlements&&op==='Frazionamento con liquidazione frazione',boot=allowMergerCash&&bootOps.has(op);
    if(pendingBoot&&(!boot||op!=='Concambio con conguaglio entrata'||m.mergerCash?.id!==pendingBoot.id))throw Error('CUSTODY_BOOT_PAIR');
    if(pendingRights&&(!rights||m.rightsEvent?.id!==pendingRights.id||op!==pendingRights.next))throw Error('CUSTODY_RIGHTS_PAIR');
    if(pendingExchange&&(!exchange||op!==(pendingExchange.spinoff?'Scissione titoli entrata':'Concambio titoli entrata')||m.corporateExchange?.id!==pendingExchange.id))throw Error('CUSTODY_EXCHANGE_PAIR');
    if([...pendingTransfers.values()].some(p=>p.date===p.receivedOn&&(op!=='Trasferimento titoli entrata'||m.custodyTransfer?.id!==p.id)))throw Error('CUSTODY_TRANSFER_PAIR');
    if(!dateOK(m.operation_date)||!Number.isSafeInteger(m.sequence_no)||m.sequence_no<0||!valid.has(op)&&!internal&&!exchange&&!capital&&!rights&&!fraction&&!boot) throw new Error('Movimento non valido');
    if(previous&&(m.operation_date<previous.operation_date||(m.operation_date===previous.operation_date&&m.sequence_no<=previous.sequence_no))) throw new Error('Ordine movimenti non valido');
    previous=m;
    if(s?.i.instrument_type==='Diritto di opzione'&&!rights)throw Error('CUSTODY_RIGHTS_REGISTER_REQUIRED');
    if(key!=null&&!s) throw new Error('Strumento sconosciuto');
    if((trade.has(op)||income.has(op)||op==='Frazionamento')&&!s) throw new Error('Strumento richiesto');
    if(cashOnly.has(op)&&(s||m.account_id==null)) throw new Error('Conto richiesto senza strumento');
    if(s) {const a=m.account_id??null; if(s.account!==undefined&&s.account!==a) throw new Error('Riconciliare il conto dello strumento'); s.account=a;}
    let ctv=0n, commission=0n, tobin=0n, delta=0n, costDelta=0n, realized=0n, gross=0n;
    const qtyBefore=s?s.qty:0n, costBefore=s?s.cost:0n;
    if(boot){
      const t=m.mergerCash,out=op==='Concambio con conguaglio uscita';
      if(!s||!t||!Number.isSafeInteger(t.id)||t.id<1||s.i.currency!=='EUR'||s.i.quotation!=='Unità'||s.i.instrument_type!=='Azione'||m.account_id==null||m.settlement_date!==(t.cash?.settlementDate??m.operation_date)||m.settlement_date<m.operation_date||['reference_tax_eur','price','accrued_eur','commission_eur','tobin_eur','fx_rate','index_ratio','issue_discount_eur'].some(k=>m[k]!=null))throw Error('CUSTODY_BOOT_FIELDS');
      if(!Number.isSafeInteger(t.numerator)||!Number.isSafeInteger(t.denominator)||t.numerator<1||t.denominator<1||t.numerator>1e9||t.denominator>1e9)throw Error('CUSTODY_BOOT_RATIO');
      const q=positive(m.quantity),basis=nonnegative(t.transferredCost),cashBasis=nonnegative(t.cashBasis),sourceCost=nonnegative(t.sourceCost);
      if(basis+cashBasis!==sourceCost)throw Error('CUSTODY_BOOT_BASIS');
      if(out){
       if(pendingBoot||bootIds.has(t.id)||q!==qtyBefore||sourceCost!==costBefore)throw Error('CUSTODY_BOOT_BASIS');
       const scaled=q*BigInt(t.numerator),den=BigInt(t.denominator);
       if(scaled%den||scaled/den<=0n)throw Error('CUSTODY_BOOT_RATIO');
       if(t.cash==null){if(cashBasis!==0n||m.amount_eur!=null||m.actual_tax_eur!=null)throw Error('CUSTODY_BOOT_CASH');}
       else{const p=t.cash,proceeds=positive(p.proceeds),fees=nonnegative(p.fees),tax=nonnegative(m.actual_tax_eur);if(fees>proceeds||tax>proceeds-fees||nonnegative(m.amount_eur)!==proceeds-fees||nonnegative(p.net)!==proceeds-fees-tax)throw Error('CUSTODY_BOOT_CASH');gross=proceeds-fees;realized=gross-cashBasis;}
       pendingBoot={id:t.id,key,date:m.operation_date,seq:m.sequence_no,account:m.account_id,qty:scaled/den,basis,cashBasis,sourceCost,n:t.numerator,d:t.denominator};bootIds.add(t.id);delta=-q;costDelta=-sourceCost;
      }else{
       const p=pendingBoot;
       if(!p||p.id!==t.id||p.key===key||p.date!==m.operation_date||p.seq+1!==m.sequence_no||p.account!==m.account_id||p.qty!==q||p.basis!==basis||p.cashBasis!==cashBasis||p.sourceCost!==sourceCost||p.n!==t.numerator||p.d!==t.denominator||t.cash!=null||m.amount_eur!=null||m.actual_tax_eur!=null)throw Error('CUSTODY_BOOT_PAIR');
       delta=q;costDelta=basis;pendingBoot=null;
      }
    } else if(fraction){
      const t=m.fractionSettlement;
      if(!s||!t||!Number.isSafeInteger(t.id)||t.id<1||fractionIds.has(t.id)||s.i.currency!=='EUR'||s.i.quotation!=='Unità'||s.i.instrument_type!=='Azione'||m.account_id==null||m.settlement_date!==(t.cash?.settlementDate??m.operation_date)||m.settlement_date<m.operation_date||['reference_tax_eur','price','accrued_eur','commission_eur','tobin_eur','fx_rate','index_ratio','issue_discount_eur'].some(k=>m[k]!=null))throw Error('CUSTODY_FRACTION_FIELDS');
      if(!Number.isSafeInteger(t.numerator)||!Number.isSafeInteger(t.denominator)||t.numerator<1||t.denominator<1||t.numerator>1e9||t.denominator>1e9||t.numerator>=t.denominator||qtyBefore<=0n||qtyBefore%SCALE)throw Error('CUSTODY_FRACTION_RATIO');
      const units=qtyBefore/SCALE*BigInt(t.numerator),den=BigInt(t.denominator),whole=units/den*SCALE,rem=units%den,basis=rounded(costBefore*rem,units);
      if(nonnegative(m.quantity)!==whole||positive(t.quantityBefore)!==qtyBefore||nonnegative(t.sourceCost)!==costBefore||nonnegative(t.removedCost)!==basis||nonnegative(t.costAfter)!==costBefore-basis)throw Error('CUSTODY_FRACTION_BASIS');
      if(rem===0n){if(m.amount_eur!=null||m.actual_tax_eur!=null||t.cash!=null)throw Error('CUSTODY_FRACTION_CASH');}
      else{
       const p=t.cash,proceeds=positive(p?.proceeds),fees=nonnegative(p?.fees),tax=nonnegative(m.actual_tax_eur);
       if(fees>proceeds||tax>proceeds-fees||nonnegative(m.amount_eur)!==proceeds-fees||nonnegative(p.net)!==proceeds-fees-tax)throw Error('CUSTODY_FRACTION_CASH');
       gross=proceeds-fees;realized=gross-basis;
      }
      fractionIds.add(t.id);delta=whole-qtyBefore;costDelta=-basis;
    } else if(rights){
      const t=m.rightsEvent;
      if(!s||!t||!Number.isSafeInteger(t.id)||t.id<1||s.i.currency!=='EUR'||s.i.quotation!=='Unità'||m.account_id==null||m.settlement_date!==(t.settlementDate??m.operation_date)||m.settlement_date<m.operation_date||t.settlementDate!=null&&!['Esercizio azioni entrata','Vendita diritti'].includes(op)||['reference_tax_eur','price','accrued_eur','commission_eur','tobin_eur','fx_rate','index_ratio','issue_discount_eur'].some(k=>m[k]!=null))throw Error('CUSTODY_RIGHTS_FIELDS');
      const q=positive(m.quantity),basis=nonnegative(t.cost),isRight=s.i.instrument_type==='Diritto di opzione',isShare=s.i.instrument_type==='Azione';
      if(q%SCALE||!isRight&&!isShare)throw Error('CUSTODY_RIGHTS_QUANTITY');
      const allocation=op==='Assegnazione diritti costo uscita'||op==='Assegnazione diritti entrata',exercise=op==='Esercizio diritti uscita'||op==='Esercizio azioni entrata';
      if(allocation||exercise){
       const outgoing=op==='Assegnazione diritti costo uscita'||op==='Esercizio diritti uscita',cashLeg=op==='Esercizio azioni entrata';
       if(!Number.isSafeInteger(t.numerator)||!Number.isSafeInteger(t.denominator)||t.numerator<1||t.denominator<1||t.numerator>1e9||t.denominator>1e9||(!cashLeg&&(m.amount_eur!=null||m.actual_tax_eur!=null)))throw Error('CUSTODY_RIGHTS_FIELDS');
       if(outgoing){
        if(pendingRights||rightsIds.has(t.id)||(allocation?(!isShare||q!==qtyBefore||basis>costBefore):(!isRight||q>qtyBefore||basis!==(q===qtyBefore?costBefore:rounded(costBefore*q,qtyBefore)))))throw Error('CUSTODY_RIGHTS_BASIS');
        const scaled=q*BigInt(t.numerator),den=BigInt(t.denominator);
        if(scaled%den||scaled/den%SCALE||scaled/den<=0n)throw Error('CUSTODY_RIGHTS_RATIO');
        pendingRights={id:t.id,key,date:m.operation_date,seq:m.sequence_no,account:m.account_id,quantity:scaled/den,basis,n:t.numerator,d:t.denominator,next:allocation?'Assegnazione diritti entrata':'Esercizio azioni entrata'};
        rightsIds.add(t.id);delta=allocation?0n:-q;costDelta=-basis;
       }else{
        const p=pendingRights;
        if(!p||p.id!==t.id||p.key===key||p.date!==m.operation_date||p.seq+1!==m.sequence_no||p.account!==m.account_id||p.quantity!==q||p.basis!==basis||p.n!==t.numerator||p.d!==t.denominator||(allocation?(!isRight||qtyBefore!==0n||costBefore!==0n):!isShare))throw Error('CUSTODY_RIGHTS_PAIR');
        delta=q;costDelta=basis;
        if(cashLeg){const payment=positive(t.payment),fees=nonnegative(t.fees),price=positive(t.subscriptionPrice);if(q*price%SCALE||q*price/SCALE!==payment||nonnegative(m.amount_eur)!==payment+fees||m.actual_tax_eur!=='0')throw Error('CUSTODY_RIGHTS_CASH');gross=-(payment+fees);costDelta+=payment+fees;}
        pendingRights=null;
       }
      }else{
       if(pendingRights||rightsIds.has(t.id)||!isRight||q>qtyBefore||basis!==(q===qtyBefore?costBefore:rounded(costBefore*q,qtyBefore)))throw Error('CUSTODY_RIGHTS_BASIS');
       rightsIds.add(t.id);delta=-q;costDelta=-basis;
       if(op==='Scadenza diritti'){if(q!==qtyBefore||m.amount_eur!=null||m.actual_tax_eur!=null)throw Error('CUSTODY_RIGHTS_FIELDS');realized=-basis;}
       else {const proceeds=positive(t.proceeds),fees=nonnegative(t.fees),tax=nonnegative(m.actual_tax_eur);if(fees>proceeds||tax>proceeds-fees||nonnegative(m.amount_eur)!==proceeds-fees)throw Error('CUSTODY_RIGHTS_CASH');gross=proceeds-fees;realized=gross-basis;}
      }
    } else if(capital){
      const t=m.capitalReturn;
      if(!s||!t||!Number.isSafeInteger(t.id)||t.id<1||capitalIds.has(t.id)||s.i.quotation!=='Unità'||s.i.currency!=='EUR'||m.account_id==null||m.settlement_date!==(t.pending===true?null:t.settlementDate??m.operation_date)||t.pending!==true&&m.settlement_date<m.operation_date||m.quantity!=null||(t.pending===true?m.actual_tax_eur!==null:m.actual_tax_eur==null)||['reference_tax_eur','price','accrued_eur','commission_eur','tobin_eur','fx_rate','index_ratio','issue_discount_eur'].some(k=>m[k]!=null))throw Error('CUSTODY_CAPITAL_FIELDS');
      const paid=positive(m.amount_eur),tax=t.pending===true?0n:nonnegative(m.actual_tax_eur),basis=positive(t.reduction);
      if(qtyBefore<=0n||positive(t.quantity)!==qtyBefore||nonnegative(t.sourceCost)!==costBefore||basis!==paid||basis>costBefore||tax>paid||nonnegative(t.net)!==paid-tax)throw Error('CUSTODY_CAPITAL_BASIS');
      capitalIds.add(t.id);gross=t.pending===true?0n:paid;costDelta=-basis;
    } else if(exchange){
      // A paired, fully documented non-cash conversion in a hypothetical replay.
      // Fiscal eligibility is NOT decided by this ledger. Callers must validate evidence.
      const t=m.corporateExchange;
      if(!s||!t||!Number.isSafeInteger(t.id)||t.id<1||s.i.quotation!=='Unità'||m.account_id==null||m.settlement_date!==m.operation_date||
        ['actual_tax_eur','reference_tax_eur','price','amount_eur','accrued_eur','commission_eur','tobin_eur','fx_rate','index_ratio','issue_discount_eur'].some(k=>m[k]!=null))throw Error('CUSTODY_EXCHANGE_FIELDS');
      if(!Number.isSafeInteger(t.numerator)||!Number.isSafeInteger(t.denominator)||t.numerator<1||t.denominator<1||t.numerator>1000000000||t.denominator>1000000000)throw Error('CUSTODY_EXCHANGE_RATIO');
      const qty=positive(m.quantity),basis=nonnegative(t.cost);
      if(op==='Concambio titoli uscita'||op==='Scissione costo uscita'){
        if(pendingExchange||exchangeIds.has(t.id)||qty!==qtyBefore||(spinoff?basis>costBefore||nonnegative(t.sourceCost)!==costBefore:basis!==costBefore))throw Error('CUSTODY_EXCHANGE_BASIS');
        const scaled=qty*BigInt(t.numerator),den=BigInt(t.denominator);
        if(scaled%den!==0n||scaled/den<=0n)throw Error('CUSTODY_EXCHANGE_RATIO');
        pendingExchange={id:t.id,key,date:m.operation_date,sequence:m.sequence_no,account:m.account_id,currency:s.i.currency,received:scaled/den,basis,numerator:t.numerator,denominator:t.denominator,spinoff};
        exchangeIds.add(t.id);delta=spinoff?0n:-qty;costDelta=-basis;
      }else{
        const p=pendingExchange;
        if(!p||p.spinoff!==spinoff||p.id!==t.id||p.key===key||p.date!==m.operation_date||p.sequence+1!==m.sequence_no||p.account!==m.account_id||!p.currency||p.currency!==s.i.currency||p.received!==qty||p.basis!==basis||p.numerator!==t.numerator||p.denominator!==t.denominator)throw Error('CUSTODY_EXCHANGE_PAIR');
        delta=qty;costDelta=basis;pendingExchange=null;
      }
    } else if(internal){
      const t=m.custodyTransfer;
      if(!s||!t||m.settlement_date!==m.operation_date||m.actual_tax_eur!=null||['price','amount_eur','accrued_eur','commission_eur','tobin_eur','fx_rate','index_ratio','issue_discount_eur'].some(k=>m[k]!=null))throw Error('CUSTODY_TRANSFER_FIELDS');
      const qty=positive(m.quantity),basis=nonnegative(t.cost);
      if(op==='Trasferimento titoli uscita'){
        if(pendingTransfers.has(t.id)||qty>qtyBefore)throw Error('CUSTODY_TRANSFER_QUANTITY');
        const removed=qty===qtyBefore?costBefore:rounded(costBefore*qty,qtyBefore);
        if(removed!==basis)throw Error('CUSTODY_TRANSFER_BASIS');
        delta=-qty;costDelta=-basis;pendingTransfers.set(t.id,{id:t.id,key,date:m.operation_date,receivedOn:t.partial===true||t.pending===true?null:t.receivedOn??m.operation_date,sequence:m.sequence_no,qty,basis,partial:t.partial===true,totalQty:qty,totalBasis:basis});
      }else{
        const p=pendingTransfers.get(t.id);
        if(t.partial===true){
         if(!p||!p.partial||p.key===key||m.operation_date<=p.date||qty>p.qty||basis!==rounded(p.totalBasis*(p.totalQty-p.qty+qty),p.totalQty)-(p.totalBasis-p.basis))throw Error('CUSTODY_TRANSFER_PAIR');
         delta=qty;costDelta=basis;p.qty-=qty;p.basis-=basis;if(p.qty===0n){if(p.basis!==0n)throw Error('CUSTODY_TRANSFER_BASIS');pendingTransfers.delete(t.id);}
        }else{
         if(!p||p.partial||p.id!==t.id||p.key===key||p.receivedOn!==m.operation_date||p.date===p.receivedOn&&p.sequence+1!==m.sequence_no||p.qty!==qty||p.basis!==basis)throw Error('CUSTODY_TRANSFER_PAIR');
         delta=qty;costDelta=basis;pendingTransfers.delete(t.id);
        }
      }
    } else if(trade.has(op)) {
      const qty=positive(m.quantity), price=positive(m.price);
      const fx=positive(m.fx_rate??(s.i.currency==='EUR'?'1':null));
      const ci=positive(m.index_ratio??(s.i.indexed?null:'1'));
      const divisor=s.i.quotation==='% nominale'?100n*SCALE:SCALE;
      ctv=div(mul(qty,price),divisor); ctv=mul(div(ctv,fx),ci);
      commission=nonnegative(m.commission_eur); tobin=nonnegative(m.tobin_eur);
      const rateo=nonnegative(m.accrued_eur??'0');
      if(op==='Acquisto') {
        delta=qty; costDelta=ctv+commission+tobin; gross=-(costDelta+rateo);
      } else {
        if(qty>qtyBefore) throw new Error('Quantità superiore alla posizione');
        if(tobin!==0n) throw new Error('Tobin in vendita/rimborso da verificare');
        delta=-qty; const removed=qty===qtyBefore?costBefore:rounded(costBefore*qty,qtyBefore);
        costDelta=-removed; realized=ctv-commission-removed-nonnegative(m.issue_discount_eur??'0'); gross=ctv-commission+rateo;
      }
    } else if(op==='Frazionamento') {
      delta=decimal(m.quantity); if(qtyBefore<=0n||qtyBefore+delta<=0n||delta===0n) throw new Error('Frazionamento non valido');
    } else {
      const amount=nonnegative(m.amount_eur);
      gross=expenses.has(op)||op==='Prelievo'||op==='Trasferimento uscita'?-amount:amount;
    }
    // Confirmed tax only; a historical estimate can reproduce the old view but never becomes actual cash.
    const actual=m.actual_tax_eur==null?null:decimal(m.actual_tax_eur);
    const estimate=m.reference_tax_eur==null?null:decimal(m.reference_tax_eur);
    const noTax=capital&&m.capitalReturn.pending===true||internal||exchange||boot&&m.amount_eur==null||fraction&&m.amount_eur==null||rights&&op!=='Vendita diritti'||expenses.has(op)||op==='Frazionamento'||cashOnly.has(op)&&op!=='Interessi conto';
    const net=actual!==null?gross-actual:noTax?gross:null;
    const reference=net!==null?net:estimate!==null?gross-estimate:null;
    if(s) {
      s.qty+=delta; s.cost+=costDelta; s.gross+=gross; s.net=addNet(s.net,net); s.referenceNet=addNet(s.referenceNet,reference); s.realized+=realized;
      if(op==='Acquisto'||rights&&op==='Esercizio azioni entrata') s.invested-=gross;
      if(income.has(op)) {s.proceedsGross+=gross;s.proceedsNet=addNet(s.proceedsNet,net);s.referenceProceedsNet=addNet(s.referenceProceedsNet,reference);}
    }
    if(internal||exchange||boot&&m.amount_eur==null||fraction&&m.amount_eur==null||rights&&!['Esercizio azioni entrata','Vendita diritti'].includes(op)){}else if(m.account_id==null) unassigned++;
    else {const a=accounts.get(m.account_id)||{gross:0n,net:0n};a.gross+=gross;a.net=addNet(a.net,net);accounts.set(m.account_id,a);}
    onMovement({sequence_no:m.sequence_no,qtyBefore:format(qtyBefore),costBefore:format(costBefore),ctv:format(ctv),commission:format(commission),tobin:format(tobin),delta:format(delta),costDelta:format(costDelta),realized:format(realized),gross:format(gross),net:format(net),referenceNet:format(reference)});
  }
  if(pendingBoot)throw Error('CUSTODY_BOOT_PAIR');
  if(pendingRights)throw Error('CUSTODY_RIGHTS_PAIR');
  if(pendingExchange)throw Error('CUSTODY_EXCHANGE_PAIR');
  if(pendingTransfers.size&&(!allowHistoricalTransit||[...pendingTransfers.values()].some(p=>p.receivedOn!=null&&p.receivedOn<=previous.operation_date)))throw Error('CUSTODY_TRANSFER_PAIR');
  return {positions:[...states].map(([id,s])=>({id,qty:format(s.qty),cost:format(s.cost),pmc:s.qty>0n?format(div(s.cost*(s.i.quotation==='% nominale'?100n:1n),s.qty)):null,proceedsGross:format(s.proceedsGross),proceedsNet:format(s.proceedsNet),referenceProceedsNet:format(s.referenceProceedsNet),gross:format(s.gross),net:format(s.net),referenceNet:format(s.referenceNet),invested:format(s.invested),realized:format(s.realized)})),accountFlows:[...accounts].map(([id,a])=>({id,gross:format(a.gross),net:format(a.net)})),unassigned,...(allowCustodyTransfers?{transit:[...pendingTransfers.values()].map(p=>({id:p.id,qty:format(p.qty),cost:format(p.basis)}))}:{})};
}
// Resolve historical inputs from preserved cells only, never current defaults/market prices.
function historicalMovement(row, cached) {
  const required=k=>{const v=cached[k];if(typeof v!=='string'||v==='')throw new Error('Risultato storico mancante: '+k);return v;};
  const isTrade=trade.has(row.operation);
  return {...row,commission_eur:isTrade?(row.commission_eur??required('Q')):row.commission_eur,tobin_eur:isTrade?(row.tobin_eur??required('R')):row.tobin_eur,fx_rate:isTrade?(row.fx_rate??required('AK')):row.fx_rate,index_ratio:isTrade?(row.index_ratio??required('AM')):row.index_ratio,reference_tax_eur:required('AB')};
}
module.exports={replay,historicalMovement};
