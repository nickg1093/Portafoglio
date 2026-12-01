'use strict';
// Historical performance, EUR. Monetary values and rates use fixed-point BigInt,
// never IEEE-754. 30 internal decimal places; public rates rounded to 12 places.
const S=10n**30n, DAY=86400000n;
function rounded(n,d){if(d<=0n)throw Error('Denominatore non valido');return n<0n?-rounded(-n,d):(n+d/2n)/d;}
function dec(v){if(typeof v!=='string'||v.length>65)throw Error('Atteso importo decimale testuale');const m=/^([+-]?)(\d+)(?:\.(\d{1,30}))?$/.exec(v);if(!m)throw Error('Decimale non valido');return (BigInt(m[2])*S+BigInt((m[3]||'').padEnd(30,'0')))*(m[1]==='-'?-1n:1n);}
function fmt(n){const a=n<0n?-n:n,f=(a%S).toString().padStart(30,'0').replace(/0+$/,'');return (n<0n?'-':'')+(a/S)+(f?'.'+f:'');}
const mul=(a,b)=>rounded(a*b,S),div=(a,b)=>rounded(a*S,b),rate=n=>fmt(rounded(n,10n**18n)*10n**18n);
function power(x,n){let y=S;for(;n>0;n=Math.floor(n/2)){if(n%2)y=mul(y,x);if(n>1)x=mul(x,x);}return y;}
function day(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('Data non valida');const t=new Date(v+'T00:00:00Z');if(isNaN(t)||t.toISOString().slice(0,10)!==v)throw Error('Data non valida');return Number(BigInt(t.getTime())/DAY);}
const missing=reason=>({value:null,status:'unavailable',reason});
// q=(1+r)^(-1/365). Evaluate the equivalent polynomial using bounded powers
// (reverse it for q>1). No fractional exponent, overflow, or floating money.
function xirr(flows){
  const dates=new Map();for(const f of flows){const t=day(f.date);dates.set(t,(dates.get(t)||0n)+dec(f.amount));}
  const a=[...dates].filter(x=>x[1]!==0n).sort((x,y)=>x[0]-y[0]);
  if(a.length<2)return missing('DATE_O_FLUSSI_INSUFFICIENTI');
  let changes=0;for(let i=1;i<a.length;i++)if((a[i][1]>0n)!==(a[i-1][1]>0n))changes++;
  if(!changes)return missing('SEGNI_OPPOSTI_MANCANTI');
  if(a.at(-1)[0]-a[0][0]>36525)return missing('ORIZZONTE_SUPERIORE_A_100_ANNI');
  const evalQ=q=>{const rev=q>S,b=rev?div(S,q):q;let j=rev?0:a.length-1,acc=a[j][1];for(let i=j+(rev?1:-1);i>=0&&i<a.length;i+=rev?1:-1){acc=mul(acc,power(b,Math.abs(a[i][0]-a[j][0])))+a[i][1];j=i;}return acc;};
  const lo=dec('0.95'),hi=dec('1.05'),roots=[];
  function root(l,h,fl){for(let i=0;i<100&&h-l>100n;i++){const m=(l+h)/2n,f=evalQ(m);if(!f)return m;if((f>0n)===(fl>0n)){l=m;fl=f;}else h=m;}return (l+h)/2n;}
  let l=lo,fl=evalQ(l);if(!fl)roots.push(l);
  const grid=changes===1?[hi]:[];
  if(changes>1){for(let q=lo+dec('0.0005');q<dec('0.995');q+=dec('0.0005'))grid.push(q);for(let q=dec('0.995');q<=dec('1.005');q+=dec('0.000025'))grid.push(q);for(let q=dec('1.0055');q<=hi;q+=dec('0.0005'))grid.push(q);}
  for(const h of grid){const fh=evalQ(h);if(!fh)roots.push(h);else if(fl&&(fl>0n)!==(fh>0n))roots.push(root(l,h,fl));l=h;fl=fh;}
  if(!roots.length)return missing('RADICE_NON_ISOLATA_NEL_DOMINIO');
  const candidates=[...new Set(roots.map(q=>rate(power(div(S,q),365)-S)))];
  if(roots.length!==1)return {value:null,status:'ambiguous',reason:'RADICI_MULTIPLE',candidates};
  return {value:candidates[0],status:changes===1?'calculated':'indicative',reason:changes===1?null:'UNICITA_NON_DIMOSTRATA',basis:'ACT/365',signChanges:changes};
}
// External flows use investor sign: negative contribution, positive withdrawal.
// Each checkpoint is the value just BEFORE its associated flow. After = before - flow.
// All nonzero flows need their own checkpoint, including same-day flows.
function twr({start,end,flows,checkpoints=[]}){
  if(start==null||end==null)return missing('VALUTAZIONI_ESTREME_MANCANTI');
  let previous=dec(start),terminal=dec(end),factor=S,periods=0;
  if(previous<0n||terminal<0n)return missing('VALORE_NEGATIVO_NON_SUPPORTATO');
  const cp=new Map();for(const c of checkpoints){if(cp.has(c.key))throw Error('Valutazione duplicata');cp.set(c.key,c.before);}
  const link=v=>{if(v<0n||previous===0n&&v!==0n)return false;if(previous>0n){factor=mul(factor,div(v,previous));periods++;}return true;};
  for(const f of flows){if(f.amount==null)return missing('FLUSSO_MANCANTE');const n=dec(f.amount);if(!n)continue;if(cp.get(f.key)==null)return missing('VALUTAZIONE_PRE_FLUSSO_MANCANTE');const v=dec(cp.get(f.key));if(!link(v)||v-n<0n)return missing('VALUTAZIONE_O_FLUSSO_INCOERENTE');previous=v-n;}
  if(!link(terminal))return missing('VALUTAZIONE_FINALE_INCOERENTE');
  return periods?{value:rate(factor-S),status:'calculated',reason:null,periods}:missing('NESSUN_CAPITALE_ESPOSTO');
}
const expenses=new Set(['Commissione/Spesa','Imposta di bollo']);
const transfers=new Set(['Versamento','Prelievo']);
const mergerPerformance=require('./merger-performance'),rightsPerformance=require('./rights-performance');
// Endpoint values are supplied, not inferred from today's quotes. All values EUR.
// Each scope declares complete flow history for the selected period. Gross = pre
// income tax/stamp, after trading fees and FTT, like the old workbook. Net includes
// recorded income tax and assigned stamp; estimated net is a separate scenario. Endpoint net may be liquidation
// or market (different methods explicitly labelled).
function performanceReport({instruments,fiscal,period,valuations={}}){
  const from=day(period.start),to=day(period.end);if(from>=to)throw Error('Periodo non valido');
  const groups=new Map(),master=new Map(),members=new Map();
  const group=k=>{if(!groups.has(k))groups.set(k,{rows:[],warnings:new Set()});return groups.get(k);};
  group('securities');group('portfolio');
  for(const i of instruments){if(i.id==null||master.has(i.id))throw Error('Strumento duplicato');master.set(i.id,i);group('instrument:'+i.id);const cls='class:'+(i.asset_class??'unclassified');group(cls);for(const k of [cls,'securities']){if(!members.has(k))members.set(k,[]);members.get(k).push('instrument:'+i.id);}}
  const exchange=mergerPerformance.review(fiscal.rows.filter(r=>mergerPerformance.ops.has(r.operation)&&day(r.cashDate)>=from&&day(r.cashDate)<=to),master);
  const rights=rightsPerformance.review(fiscal.rows.filter(r=>rightsPerformance.ops.has(r.operation)&&day(r.cashDate)>=from&&day(r.cashDate)<=to),master);
  const keys=new Set();let unallocated=0;
  for(const r of fiscal.rows){const key=r.sourceDate+':'+r.sourceSequence;if(keys.has(key))throw Error('Movimento duplicato');keys.add(key);day(r.sourceDate);const t=day(r.cashDate);if(t<from||t>to)continue;
    if(!Number.isSafeInteger(r.sourceSequence)||r.sourceSequence<0)throw Error('Sequenza non valida');
    const i=master.get(r.instrumentId);if(r.instrumentId!=null&&!i)throw Error('Strumento non trovato');
    if(mergerPerformance.ops.has(r.operation)||rightsPerformance.ops.has(r.operation)&&!rightsPerformance.cashOps.has(r.operation))continue;
    if(transfers.has(r.operation)){if(i)throw Error('Trasferimento con strumento');group('portfolio').rows.push({...r,key});continue;}
    if(['Trasferimento uscita','Trasferimento entrata','Interessi conto'].includes(r.operation)){if(i)throw Error('Movimento di liquidità con strumento');continue;}
    if(!i){if(expenses.has(r.operation))unallocated++;else if(r.operation!=='Frazionamento')group('securities').warnings.add('MOVIMENTO_SENZA_STRUMENTO');continue;}
    if(['Frazionamento','Trasferimento titoli uscita','Trasferimento titoli entrata'].includes(r.operation))continue;
    const entry={...r,key};for(const g of [group('instrument:'+i.id),group('class:'+(i.asset_class??'unclassified')),group('securities')])g.rows.push(entry);
  }
  if(unallocated)group('securities').warnings.add('COSTI_NON_ATTRIBUITI_ESCLUSI');
  function aggregate(k){const list=members.get(k);if(!list||!list.length)return {};const vals=list.map(id=>valuations[id]||{});const out={complete:vals.every(v=>v.complete===true)};for(const mode of ['gross','net','estimated']){const bs=vals.map(v=>v[mode]||{});if(bs.every(b=>b.start!=null&&b.end!=null&&b.source&&b.basis===bs[0].basis)){out[mode]={start:fmt(bs.reduce((a,b)=>a+dec(b.start),0n)),end:fmt(bs.reduce((a,b)=>a+dec(b.end),0n)),basis:bs[0].basis,verified:bs.every(b=>b.verified===true),source:'Somma valorizzazioni strumenti alla stessa data'};}}return out;}
  const result={};for(const [k,g] of groups){const v=valuations[k]||aggregate(k);g.rows.sort((a,b)=>a.cashDate.localeCompare(b.cashDate)||a.sourceDate.localeCompare(b.sourceDate)||a.sourceSequence-b.sourceSequence);
    for(const r of g.rows){if(!r.cashDateConfirmed)g.warnings.add('DATA_CASSA_NON_CONFERMATA');if(r.costsProvisional)g.warnings.add('COSTI_STORICI_STIMATI');if(r.fttEstimated!=null&&r.fttLegacy!=null&&dec(r.fttEstimated)!==dec(r.fttLegacy))g.warnings.add('FTT_DA_RICONCILIARE');if(r.fiscalDate!==r.cashDate)g.warnings.add('DATA_IMPOSTA_DIVERSA_DA_CASSA');}
    const modes={};for(const mode of ['gross','net','estimated']){const b=v[mode]||{},warnings=new Set(g.warnings);
      if(exchange.blocked.has(k)||rights.blocked.has(k)){const reason=exchange.blocked.get(k)??rights.blocked.get(k);modes[mode]={xirr:missing(reason),twr:missing(reason),profit:null,warnings:[...warnings,reason]};continue;}
      if(mode==='estimated'&&k==='portfolio'){modes[mode]={xirr:missing('PATRIMONIO_STIMATO_DISTINTO_MANCANTE'),twr:missing('PATRIMONIO_STIMATO_DISTINTO_MANCANTE'),profit:null,warnings:[...warnings]};continue;}
      if(v.complete!==true){modes[mode]={xirr:missing('STORICO_FLUSSI_NON_COMPLETO'),twr:missing('STORICO_FLUSSI_NON_COMPLETO'),profit:null,warnings:[...warnings]};continue;}
      if(k==='portfolio'&&mode==='gross'&&b.taxBasis!=='pre-income-tax-stamp'){modes[mode]={xirr:missing('PATRIMONIO_LORDO_DISTINTO_MANCANTE'),twr:missing('PATRIMONIO_LORDO_DISTINTO_MANCANTE'),profit:null,warnings:[...warnings]};continue;}
      if(b.start==null||b.end==null){modes[mode]={xirr:missing('VALUTAZIONI_ESTREME_MANCANTI'),twr:missing('VALUTAZIONI_ESTREME_MANCANTI'),profit:null,warnings:[...warnings]};continue;}
      if(typeof b.source!=='string'||!b.source.trim()||!['market','liquidation'].includes(b.basis))throw Error('Fonte o criterio valutazione mancante');
      const start=dec(b.start),end=dec(b.end);if(start<0n||end<0n)throw Error('Valutazione negativa non supportata');if(b.verified!==true)warnings.add('VALUTAZIONE_NON_CONFERMATA');
      const flows=g.rows.map(r=>{let amount=mode==='gross'?(r.operation==='Imposta di bollo'?'0':r.gross):mode==='estimated'?(r.netEstimated??r.netEffective):r.netEffective;
        if(k==='portfolio'){amount=r.gross==null?null:fmt(-dec(r.gross));} // deposit positive in ledger, negative to investor
        else if(mode==='estimated'&&r.netEffective==null&&r.netEstimated!=null)warnings.add('IMPOSTE_STIMATE');
        if(mode!=='gross'&&r.status==='reconcile')warnings.add('IMPOSTE_DA_RICONCILIARE');if(mode!=='gross'&&r.status==='pending')warnings.add('BASE_FISCALE_NON_RICONCILIATA');return {date:r.cashDate,key:r.key,amount};});
      if(mode==='estimated')warnings.add('SCENARIO_NETTO_STIMATO');
      if(flows.some(f=>f.amount==null)){modes[mode]={xirr:missing('FLUSSO_MANCANTE'),twr:missing('FLUSSO_MANCANTE'),profit:null,warnings:[...warnings]};continue;}
      const all=[{date:period.start,amount:fmt(-start)},...flows,{date:period.end,amount:fmt(end)}];
      const profit=fmt(all.reduce((sum,f)=>sum+dec(f.amount),0n));
      const xr=xirr(all),tv=b.twr||b;
      const nonzero=flows.filter(f=>dec(f.amount)!==0n);const sameDay=nonzero.some((f,j)=>j>0&&f.date===nonzero[j-1].date);
      const tr=tv.basis!=='market'?missing('TWR_RICHIEDE_VALUTAZIONI_DI_MERCATO'):!tv.source?missing('FONTE_VALUTAZIONI_TWR_MANCANTE'):k==='portfolio'&&mode==='gross'&&tv.taxBasis!=='pre-income-tax-stamp'?missing('PATRIMONIO_LORDO_DISTINTO_MANCANTE'):sameDay&&tv.orderVerified!==true?missing('ORDINE_INTRAGIORNALIERO_NON_CONFERMATO'):twr({start:tv.start,end:tv.end,flows,checkpoints:tv.checkpoints});
      if(warnings.size&&xr.status==='calculated')xr.status='provisional';
      if(warnings.size||tv.verified!==true){if(tr.status==='calculated')tr.status='provisional';}
      if(tv!==b&&tv.verified!==true)warnings.add('VALUTAZIONI_TWR_NON_CONFERMATE');
      modes[mode]={xirr:xr,twr:tr,profit,basis:b.basis,source:b.source,warnings:[...warnings]};
    }result[k]=modes;
  }
  return {period,currency:'EUR',grossConvention:'PRE_INCOME_TAX_STAMP_AFTER_TRADING_COSTS',groups:result,unallocatedExpenses:unallocated};
}
module.exports={xirr,twr,performanceReport};
