'use strict';
// Exact-date closing observations only. No interpolation, stale quote, tax
// estimate as actual cash, or inferred intraday TWR checkpoint.
const {replay,historicalMovement}=require('./ledger');
const {performanceReport}=require('./performance');
const {createStore,select,date}=require('./market-store');
const {borsaSpec,priceKey}=require('./market/quotes');
const {valueHolding}=require('./market-valuations');
const {instrumentAdapter,bondValues}=require('./market-db-history');
const {createBondContext}=require('./market-bond-context');
const {contractFor}=require('./market-contracts');
const {sessionDate}=require('./portfolio-summary');
const {milanSession}=require('./market-calendar');
const cash=require('./liquidity');
const S=10n**24n,trade=new Set(['Acquisto','Vendita','Rimborso']),external=new Set(['Versamento','Prelievo']),transfer=new Set(['Trasferimento uscita','Trasferimento entrata']);
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function civil(v){try{return date(v);}catch{fail('Data non valida.');}}
const shift=(v,n)=>new Date(Date.parse(v+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
function dec(v){if(typeof v!=='string'||!/^[-+]?\d+(?:\.\d{1,24})?$/.test(v)||v.length>65)throw Error('HISTORY_DECIMAL');const [a,b='']=v.replace(/^[-+]/,'').split('.');return (BigInt(a)*S+BigInt(b.padEnd(24,'0')))*(v.startsWith('-')?-1n:1n);}
function fmt(n){const a=n<0n?-n:n,f=(a%S).toString().padStart(24,'0').replace(/0+$/,'');return (n<0n?'-':'')+a/S+(f?'.'+f:'');}
const sum=vs=>fmt(vs.reduce((n,v)=>n+dec(v),0n)),nonzero=v=>v!=null&&dec(v)!==0n;
const isSession=v=>{try{return milanSession(v);}catch{return false;}};
const eligibleSources=new Set(['AUTHORIZED_HISTORY','BROKER_EXPORT','BORSA_REFERENCE','BORSA_LAST']);
function price(store,key,day,now){
 if(!key)return null;
 return select(store.exact('price',key,day).filter(r=>{const m=JSON.parse(r.metadata_json);return eligibleSources.has(r.source)&&['close','officialClose'].includes(m.priceType)&&m.splitAdjustment==='raw';}),{expectedPeriod:day,now});
}
function dates(from,to,frequency){
 const out=new Set([from,to]),buckets=new Map();
 for(let d=from;d<=to;d=shift(d,1)){
  if(!isSession(d))continue;
  const k=frequency==='daily'?d:frequency==='monthly'?d.slice(0,7):shift(d,-((new Date(d+'T00:00:00Z').getUTCDay()+6)%7));
  buckets.set(k,d);
 }
 for(const v of buckets.values())out.add(v);
 if(out.size>132)fail('Troppi punti: scegli un intervallo più breve o una frequenza minore.');
 return [...out].sort();
}
function load(db,to){
 const instruments=db.prepare('SELECT * FROM instruments ORDER BY id LIMIT 101').all().map(r=>({...r,indexed:['BTP Italia','BTP€i'].includes(r.structure)}));
 const accounts=db.prepare('SELECT * FROM accounts ORDER BY id LIMIT 101').all();
 const rows=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row WHERE m.operation_date<=? ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all(to);
 if(instruments.length>100||accounts.length>100||rows.length>2000)fail('Limite archivio raggiunto.',409);
 const calc=[],resolved=rows.map(r=>{if(r.import_batch_id!=null&&typeof r.cached_json!=='string')fail('Archivio storico incompleto.',409);return r.import_batch_id!=null?historicalMovement(r,JSON.parse(r.cached_json)):r;});
 const accounting=replay(instruments,resolved,a=>calc.push(a));
 return {instruments,accounts,rows,calc,accounting};
}
function options(c){
 const classes=[...new Set(c.instruments.map(i=>i.asset_class??'unclassified'))];
 return [{key:'portfolio',name:'Patrimonio completo'},{key:'securities',name:'Soli titoli'},...classes.map(x=>({key:'class:'+x,name:'Classe · '+(x==='unclassified'?'Non classificato':x)})),...c.instruments.map(i=>({key:'instrument:'+i.id,name:i.ticker+' — '+i.name}))];
}
function inScope(i,key){return key==='portfolio'||key==='securities'||key==='instrument:'+i.id||key==='class:'+(i.asset_class??'unclassified');}
const unavailable=reason=>({value:null,status:'unavailable',reason});
function report(db,{now=new Date().toISOString(),from=null,to=null,scope='securities',frequency='monthly',reference=null}={}){
 const last=sessionDate(now);to=civil(to??last);
 if(from==null){from=shift(to,-365);for(let n=0;n<10&&!isSession(from);n++)from=shift(from,-1);}
 from=civil(from);
 if(from>=to||to>last||Date.parse(to)-Date.parse(from)>3661*86400000)fail('Intervallo non valido: massimo 10 anni e ultima sessione completata.');
 if(!['daily','weekly','monthly'].includes(frequency))fail('Frequenza non valida.');
 const c=load(db,to),choices=options(c);
 if(!choices.some(o=>o.key===scope))fail('Perimetro non valido.');
 const ids=new Set(c.instruments.filter(i=>inScope(i,scope)).map(i=>i.id)),portfolio=scope==='portfolio';
 const store=createStore(db),ctx=createBondContext(store,{now,contractFor}),master=c.instruments.map(i=>{
  let key=null,ins=null;try{key=priceKey(borsaSpec(i));}catch{}
  try{ins=instrumentAdapter(i,db.prepare('SELECT * FROM coupon_plans WHERE instrument_id=? ORDER BY date_from').all(i.id));}catch{}
  return {...i,key,ins};
 });
 const refOptions=master.filter(i=>i.currency==='EUR'&&i.quotation==='Unità'&&i.key).map(i=>({id:i.id,name:i.ticker+' — '+i.name}));
 const ref=reference==null?null:master.find(i=>String(i.id)===String(reference)&&refOptions.some(r=>r.id===i.id));
 if(reference!=null&&!ref)fail('Serie di riferimento non valida.');
 const sample=dates(from,to,frequency),qty=new Map(),points=[],issues=new Set();
 const relevant=(m)=>portfolio||ids.has(m.instrument_id);
 const pendingAt=day=>c.rows.some((m,j)=>relevant(m)&&m.operation_date<=day&&m.settlement_date!=null&&m.settlement_date>day&&(nonzero(c.calc[j].gross)||nonzero(c.calc[j].delta)));
 let ix=0,refStart=null;
 const refSplit=ref&&c.rows.some(m=>m.instrument_id===ref.id&&m.operation==='Frazionamento'&&m.operation_date>from);
 for(const day of sample){
  while(ix<c.rows.length&&c.rows[ix].operation_date<=day){const m=c.rows[ix],a=c.calc[ix];if(m.instrument_id!=null)qty.set(m.instrument_id,(qty.get(m.instrument_id)??0n)+dec(a.delta));ix++;}
  const values=[],missing=[],held=master.filter(i=>ids.has(i.id)&&(qty.get(i.id)??0n)>0n);
  for(const i of held){
   let v={value:null,reason:'CONDITIONS_MISSING'};
   try{
    if(!isSession(day)){v={value:null,reason:'NO_VERIFIED_SESSION'};}
    else {
     const quotation=i.quotation==='% nominale'?'nominal100':'unit',p=price(store,i.key,day,now),fx=i.currency==='EUR'?null:select(store.exact('fx',i.currency+':EUR',day),{expectedPeriod:day,now,priority:['ECB']});
     const bond=quotation==='nominal100'&&i.ins?bondValues(i.ins,day,ctx):{};
     v=valueHolding({id:i.id,quantity:fmt(qty.get(i.id)),currency:i.currency,quotation,indexed:i.indexed,price:p,fx,...bond},day);
    }
   }catch{}
   if(v.value==null)missing.push({id:i.id,ticker:i.ticker,reason:v.reason??'VALUATION_MISSING'});
   else values.push(v.value);
  }
  const securities=missing.length?null:sum(values),li=portfolio?cash.balances(db,day,c.rows.slice(0,ix),c.calc.slice(0,ix)):null;
  const mixed=pendingAt(day),liquidity=li?.value??null;
  // Trade-date holdings and settled cash must not be added during unsettled operations.
  const value=portfolio?(securities!=null&&liquidity!=null&&!mixed?sum([securities,liquidity]):null):securities;
  const relevantRows=c.rows.slice(0,ix).map((m,j)=>({m,a:c.calc[j]})).filter(({m})=>relevant(m)&&(m.settlement_date??m.operation_date)>from&&(m.settlement_date??m.operation_date)<=day);
  const externalRows=portfolio?relevantRows.filter(({m})=>external.has(m.operation)):[];
  const capital=portfolio&&externalRows.every(({m})=>m.settlement_date!=null&&m.account_id!=null)?sum(externalRows.map(({a})=>a.gross)):null;
  let referenceValue=null,referenceChange=null;
  if(ref&&!refSplit&&isSession(day)){
   const r=price(store,ref.key,day,now);
   if(r?.status==='verified'){referenceValue=r.value;if(day===from)refStart=r.value;if(refStart!=null&&dec(refStart)>0n)referenceChange=fmt((dec(r.value)-dec(refStart))*S/dec(refStart));}
  }
  points.push({date:day,value,securities,partial:sum(values),cash:liquidity,coverage:{known:values.length,total:held.length},missing,status:value==null?'missing':portfolio?'provisional':'verified',pending:mixed,external:capital,referenceValue,referenceChange});
 }
 const start=points[0],end=points.at(-1),flows=[];
 let fiscal=null;try{fiscal=require('./fiscal-register').project(db,to);}catch{issues.add('Fiscalità non ricostruibile: utilizzati soltanto flussi contabili effettivi.');}
 const fiscalRows=new Map((fiscal?.rows??[]).map(r=>[r.movementId,r]));
 for(let j=0;j<c.rows.length;j++){
  const m=c.rows[j],a=c.calc[j],day=m.settlement_date??m.operation_date;
  if(day<=from||day>to)continue;
  const f=fiscalRows.get(m.id)??{};
  // No fiscal estimate is substituted for an actual cash flow, including
  // events whose fiscal date is outside the verified legislative period.
  flows.push({...f,sourceDate:m.operation_date,sourceSequence:m.sequence_no,cashDate:day,cashDateConfirmed:m.settlement_date!=null,fiscalDate:f.fiscalDate??day,instrumentId:m.instrument_id,accountId:m.account_id,operation:m.operation,gross:a.gross,netEffective:a.net,netEstimated:a.net??f.netEstimated??null,actual:m.actual_tax_eur,estimated:f.estimated??null,costsProvisional:m.import_batch_id!=null&&trade.has(m.operation)&&(m.commission_eur==null||m.tobin_eur==null),movementId:m.id});
 }
 let complete=true;
 const block=reason=>{issues.add(reason);complete=false;};
 if(c.rows.some((m,j)=>relevant(m)&&m.settlement_date==null&&(nonzero(c.calc[j].gross)||nonzero(c.calc[j].delta))&&m.operation_date>from))block('Date valuta mancanti nel periodo.');
 if(pendingAt(from)||pendingAt(to))block('Regolamenti pendenti agli estremi: basi temporali non omogenee.');
 if(portfolio){
  if(!c.accounts.length||c.accounts.some(a=>a.currency!=='EUR'||a.opening_date==null||a.opening_balance==null||a.opening_date>from))block('Saldi iniziali dei conti non disponibili per tutto il periodo.');
  if(flows.some(r=>nonzero(r.gross)&&(r.accountId==null||r.netEffective==null)))block('Movimenti di cassa non assegnati o importi netti effettivi mancanti.');
  if(c.rows.some((m,j)=>m.settlement_date==null&&nonzero(c.calc[j].gross)))block('Date di cassa storiche incomplete.');
  const valid=new Set(cash.list(db,{now,asOf:to}).events.filter(e=>e.valid&&e.operation==='Trasferimento interno').flatMap(e=>e.ids));
  if(c.rows.some(m=>transfer.has(m.operation)&&!valid.has(m.id)))block('Giroconti non riconciliati.');
  if(points.some(p=>p.cash==null))block('Liquidità storica non completamente ricostruibile.');
 }
 if(start.value==null||end.value==null)issues.add('Valorizzazioni iniziale o finale mancanti alla data esatta.');
 if(start.value!=null&&dec(start.value)<0n||end.value!=null&&dec(end.value)<0n)block('Valore patrimoniale negativo non supportato.');
 if(refSplit)issues.add('Serie di riferimento esclusa: frazionamento registrato nel periodo.');
 if(ref&&refStart==null)issues.add('Prezzo iniziale della serie di riferimento non verificato.');
 const base={start:start.value,end:end.value,basis:'market',verified:false,source:'Chiusure alla data esatta e registro dei movimenti, completezza documentale non certificata'};
 // Start is AFTER all flows on from. Only (from,to] is passed to the inclusive engine.
 // Checkpoints in the legacy table have no revision binding: do not infer
 // attestation or order from a daily close or from an old checkpoint.
 const perf=performanceReport({instruments:c.instruments,fiscal:{rows:flows},period:{start:from,end:to},valuations:{[scope]:{complete,net:base,...(portfolio?{}:{gross:base,estimated:base})}}}).groups[scope];
 if(portfolio){perf.gross={xirr:unavailable('PATRIMONIO_LORDO_DISTINTO_MANCANTE'),twr:unavailable('PATRIMONIO_LORDO_DISTINTO_MANCANTE'),profit:null,warnings:[]};}
 const activeFlows=flows.filter(r=>portfolio?external.has(r.operation):ids.has(r.instrumentId));
 const externalNet=portfolio?end.external:null;
 const invested=portfolio?null:sum(activeFlows.filter(r=>r.operation==='Acquisto').map(r=>fmt(-dec(r.gross))));
 const received=portfolio?null:sum(activeFlows.filter(r=>['Vendita','Rimborso','Cedola','Dividendo','Premio fedeltà','Altro provento'].includes(r.operation)).map(r=>r.gross));
 const closed=c.accounting.positions.filter(p=>p.qty==='0'&&c.rows.some(m=>m.instrument_id===p.id&&m.operation==='Acquisto')).map(p=>{
  const i=c.instruments.find(i=>i.id===p.id),rr=c.rows.filter(m=>m.instrument_id===p.id),first=rr.find(m=>m.operation==='Acquisto'),lastTrade=rr.filter(m=>trade.has(m.operation)).at(-1);
  return {id:i.id,ticker:i.ticker,name:i.name,first:first.operation_date,last:lastTrade.operation_date,invested:p.invested,realized:p.realized,proceedsGross:p.proceedsGross,proceedsNet:p.proceedsNet,gross:p.gross,net:p.net};
 });
 const archived=db.prepare('SELECT id,name,isin,opening_date,closing_date,invested,proceeds,net_result,total_return,irr FROM legacy_closed_positions WHERE closing_date<=? OR closing_date IS NULL ORDER BY closing_date DESC,id LIMIT 201').all(to);
 const observed=db.prepare('SELECT as_of_date,securities_value,cash_value,source,notes FROM portfolio_snapshots WHERE as_of_date BETWEEN ? AND ? ORDER BY as_of_date,id LIMIT 201').all(from,to);
 if(archived.length>200||observed.length>200)issues.add('Archivio osservazioni limitato alle prime 200 righe.');
 return {status:'ready',from,to,last,frequency,scope,choices,reference:ref?.id??null,refOptions,points,performance:perf,flows:{count:activeFlows.length,externalNet,invested,received},closed,archived:archived.slice(0,200),observed:observed.slice(0,200),issues:[...issues],coverage:{known:points.filter(p=>p.value!=null).length,total:points.length},basis:'Chiusura iniziale esclusa dai flussi; chiusura finale inclusa; nominali a data operazione, cassa a data valuta.'};
}
module.exports={report};
