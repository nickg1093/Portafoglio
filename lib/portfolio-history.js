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
function loadCustody(db,to){
 const c=require('./custody-ledger').load(db),entries=c.entries.filter(e=>e.movement.operation_date<=to);
 const accounting=require('./custody-ledger').replayCustody(c.instruments,entries,c);
 const accounts=db.prepare('SELECT * FROM accounts ORDER BY id LIMIT 101').all();
 if(accounts.length>100)fail('Limite conti raggiunto.',409);
 const rows=entries.map(e=>({...e.movement,depositId:e.mapping?.deposit_id??null,...((e.merger||e.spinoff)?{merger:{pairId:(e.merger??e.spinoff).legs.find(l=>l.depositId===e.mapping.deposit_id).outId,depositId:e.mapping.deposit_id,documented:true}}:{}),...(e.rights||e.boot?{rights:{pairId:e.rights?.meta.id??e.boot.legs.find(l=>l.depositId===e.mapping.deposit_id).outId,depositId:e.mapping.deposit_id,documented:true}}:{})}));
 return {...c,entries,accounts,rows,calc:accounting.calculations,accounting};
}
function report(db,options={}){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Schema v3: usare lo storico per deposito.',409);
 return reportCore(db,options,false);
}
function reportCustody(db,options={}){
 db.exec('BEGIN');try{const r=reportCore(db,options,true);db.exec('COMMIT');return {...r,status:'staging',schema:3,certified:false,productionReady:false};}catch(e){db.exec('ROLLBACK');throw e;}
}
function reportCore(db,{now=new Date().toISOString(),from=null,to=null,scope='securities',frequency='monthly',reference=null}={},v3){
 const last=sessionDate(now);to=civil(to??last);
 if(from==null){from=shift(to,-365);for(let n=0;n<10&&!isSession(from);n++)from=shift(from,-1);}
 from=civil(from);
 if(from>=to||to>last||Date.parse(to)-Date.parse(from)>3661*86400000)fail('Intervallo non valido: massimo 10 anni e ultima sessione completata.');
 if(!['daily','weekly','monthly'].includes(frequency))fail('Frequenza non valida.');
 const c=v3?loadCustody(db,to):load(db,to),choices=options(c);
 if(v3){for(const d of c.deposits)choices.push({key:'deposit:'+d.id,name:'Soli titoli · '+d.name});for(const p of c.accounting.positions){if(p.depositId!=null){const i=c.instruments.find(i=>i.id===p.instrumentId);choices.push({key:'position:'+p.instrumentId+':'+p.depositId,name:i.ticker+' · '+c.deposits.find(d=>d.id===p.depositId).name});}}}
 if(!choices.some(o=>o.key===scope))fail('Perimetro non valido.');
 const depositScope=scope.startsWith('deposit:'),positionScope=scope.startsWith('position:');
 const ids=new Set(c.instruments.filter(i=>depositScope||positionScope?depositScope||String(i.id)===scope.split(':')[1]:inScope(i,scope)).map(i=>i.id)),portfolio=scope==='portfolio';
 const selectedDeposit=depositScope?Number(scope.split(':')[1]):positionScope?Number(scope.split(':')[2]):null;
 const selected=m=>ids.has(m.instrument_id)&&(selectedDeposit==null||m.depositId===selectedDeposit);
 const positionKey=m=>v3?m.instrument_id+':'+(m.depositId??'unknown'):String(m.instrument_id);
 const resolve=v3?require('./instrument-versions').resolver(db):i=>i;
 const store=createStore(db),ctx=createBondContext(store,{now,contractFor}),master=c.instruments.map(i=>{
  let key=null,ins=null;try{key=priceKey(borsaSpec(i));}catch{}
  try{ins=instrumentAdapter(i,db.prepare('SELECT * FROM coupon_plans WHERE instrument_id=? ORDER BY date_from').all(i.id));}catch{}
  return {...i,key,ins};
 });
 const temporal=(i,day)=>{if(!v3)return i;const t=resolve(i,day);let key=null;try{if(!t.versionBlocked)key=priceKey(borsaSpec(t));}catch{}let ins=i.ins;try{if(t.versionPlans)ins=instrumentAdapter(t,t.versionPlans);}catch{ins=null;}return {...t,key,ins};};
 const byMaster=new Map(master.map(i=>[i.id,i]));
 const refOptions=master.filter(i=>i.currency==='EUR'&&i.quotation==='Unità'&&temporal(i,to).key).map(i=>({id:i.id,name:i.ticker+' — '+i.name}));
 const ref=reference==null?null:master.find(i=>String(i.id)===String(reference)&&refOptions.some(r=>r.id===i.id));
 if(reference!=null&&!ref)fail('Serie di riferimento non valida.');
 const sample=dates(from,to,frequency),qty=new Map(),points=[],issues=new Set();
 const relevant=m=>portfolio||selected(m);
 const securityTransfers=v3?c.entries.filter(e=>e.transfer?.out.id===e.movement.id&&(e.transfer.status==='pending'||e.transfer.receivedOn&&e.transfer.receivedOn>e.transfer.date)).map(e=>e.transfer):[];
 const transitAt=day=>securityTransfers.filter(t=>ids.has(t.instrumentId)&&(selectedDeposit==null||[t.from,t.to].includes(selectedDeposit))&&t.date<=day&&(t.status==='pending'||day<t.receivedOn)).map(t=>t.lifecycle===2?{...t,...require('./custody-transfer-parts').remaining(t,day)}:t);
 const datedRows=c.rows.filter((m,j)=>relevant(m)&&(nonzero(c.calc[j].gross)||nonzero(c.calc[j].delta)||m.operation==='Rimborso parziale capitale'&&nonzero(c.calc[j].costDelta)));
 const unresolvedAt=day=>v3&&datedRows.some(m=>m.operation_date<=day&&m.settlement_date==null);
 const pendingAt=day=>datedRows.some(m=>m.operation_date<=day&&m.settlement_date!=null&&m.settlement_date>day);
 const eligiblePositions=v3?c.accounting.positions.filter(p=>selected({instrument_id:p.instrumentId,depositId:p.depositId})):[];
 let ix=0,refStart=null;
 const seriesChanged=new Set();let referenceChanged=false;
 // Inspect all dated versions, including changes between sampled closures.
 if(v3)for(const i of master){
  const versions=require('./instrument-versions').timeline(db,i.id,from,to);
  if(versions.blocked||versions.changed)seriesChanged.add(i.id);
  if(ref?.id===i.id)referenceChanged=versions.blocked||versions.changed;
 }
 const refSplit=ref&&c.rows.some(m=>m.instrument_id===ref.id&&(m.operation==='Frazionamento'||m.merger||m.rights||m.operation==='Rimborso parziale capitale'||m.operation==='Frazionamento con liquidazione frazione')&&m.operation_date>from);
 for(const day of sample){
  while(ix<c.rows.length&&c.rows[ix].operation_date<=day){const m=c.rows[ix],a=c.calc[ix];if(m.instrument_id!=null){const k=positionKey(m);qty.set(k,(qty.get(k)??0n)+dec(a.delta));}ix++;}
  const values=[],missing=[],marketInputs=new Map(),resolved=new Map(),session=isSession(day);
  const atDate=base=>{if(!resolved.has(base.id))resolved.set(base.id,temporal(byMaster.get(base.id),day));return resolved.get(base.id);};
  const held=v3?eligiblePositions.filter(p=>(qty.get(positionKey({instrument_id:p.instrumentId,depositId:p.depositId}))??0n)>0n).map(p=>({...byMaster.get(p.instrumentId),depositId:p.depositId})):master.filter(i=>ids.has(i.id)&&(qty.get(String(i.id))??0n)>0n);
  const holdingKey=i=>positionKey({instrument_id:i.id,depositId:i.depositId});
  for(const base of held){
   const i={...atDate(base),depositId:base.depositId};
   let v={value:null,reason:i.versionBlocked?'CONTRACT_VERSION_PENDING':'CONDITIONS_MISSING'};
   try{
    if(i.versionBlocked){}else if(!session){v={value:null,reason:'NO_VERIFIED_SESSION'};}
    else {
     if(!marketInputs.has(i.id)){
      const quotation=i.quotation==='% nominale'?'nominal100':'unit',p=price(store,i.key,day,now),fx=i.currency==='EUR'?null:select(store.exact('fx',i.currency+':EUR',day),{expectedPeriod:day,now,priority:['ECB']});
      const bond=quotation==='nominal100'&&i.ins?bondValues(i.ins,day,ctx):{};
      marketInputs.set(i.id,{quotation,p,fx,bond});
     }
     const {quotation,p,fx,bond}=marketInputs.get(i.id);
     v=valueHolding({id:i.id,quantity:fmt(qty.get(holdingKey(i))),currency:i.currency,quotation,indexed:i.indexed,price:p,fx,...bond},day);
    }
   }catch{}
   if(v.value==null)missing.push({id:i.id,...(v3?{depositId:i.depositId}:{}),ticker:i.ticker,reason:v.reason??'VALUATION_MISSING'});
   else values.push(v.value);
  }
  const unknownCustody=v3&&selectedDeposit!=null&&c.rows.slice(0,ix).some(m=>ids.has(m.instrument_id)&&m.depositId==null);
  const transit=transitAt(day);
  const securities=missing.length||unknownCustody||transit.length?null:sum(values),li=portfolio?cash.balances(db,day,c.rows.slice(0,ix),c.calc.slice(0,ix)):null;
  const mixed=pendingAt(day)||unresolvedAt(day);
  const unidentified=v3&&portfolio&&c.rows.slice(0,ix).some((m,j)=>m.account_id==null&&(nonzero(c.calc[j].gross)||nonzero(c.calc[j].net))&&(!m.settlement_date||m.settlement_date<=day));
  const liquidity=unidentified?null:li?.value??null;
  // Trade-date holdings and settled cash must not be added during unsettled operations.
  const value=portfolio?(securities!=null&&liquidity!=null&&!mixed?sum([securities,liquidity]):null):v3&&mixed?null:securities;
  const relevantRows=portfolio?c.rows.slice(0,ix).map((m,j)=>({m,a:c.calc[j]})).filter(({m})=>relevant(m)&&(m.settlement_date??m.operation_date)>from&&(m.settlement_date??m.operation_date)<=day):[];
  const externalRows=portfolio?relevantRows.filter(({m})=>external.has(m.operation)):[];
  const capital=portfolio&&externalRows.every(({m})=>m.settlement_date!=null&&m.account_id!=null)?sum(externalRows.map(({a})=>a.gross)):null;
  let referenceValue=null,referenceChange=null;
  if(ref&&!refSplit&&!referenceChanged&&session){
   const r=marketInputs.has(ref.id)?marketInputs.get(ref.id).p:price(store,atDate(ref).key,day,now);
   if(r?.status==='verified'){referenceValue=r.value;if(day===from)refStart=r.value;if(refStart!=null&&dec(refStart)>0n)referenceChange=fmt((dec(r.value)-dec(refStart))*S/dec(refStart));}
  }
  points.push({date:day,value,securities,partial:sum(values),cash:liquidity,coverage:{known:values.length,total:held.length+transit.length},missing,status:value==null?'missing':v3||portfolio?'provisional':'verified',pending:mixed,...(v3?{unknownCustody,transit:transit.map(t=>({instrumentId:t.instrumentId,quantity:t.quantity,cost:t.cost,from:t.from,to:t.to,receivedOn:t.receivedOn}))}:{}),external:capital,referenceValue,referenceChange});
 }
 const start=points[0],end=points.at(-1),flows=[];
 let fiscal=null;try{fiscal=(v3?require('./custody-fiscal'):require('./fiscal-register')).project(db,to);}catch{issues.add('Fiscalità non ricostruibile: utilizzati soltanto flussi contabili effettivi.');}
 const fiscalRows=new Map((fiscal?.rows??[]).map(r=>[r.movementId,r]));
 for(let j=0;j<c.rows.length;j++){
  const m=c.rows[j],a=c.calc[j],day=m.settlement_date??m.operation_date;
  if(day<=from||day>to)continue;
  const f=fiscalRows.get(m.id)??{};
  // No fiscal estimate is substituted for an actual cash flow, including
  // events whose fiscal date is outside the verified legislative period.
  flows.push({...f,sourceDate:m.operation_date,sourceSequence:m.sequence_no,cashDate:day,cashDateConfirmed:m.settlement_date!=null,fiscalDate:f.fiscalDate??day,instrumentId:m.instrument_id,...(v3?{depositId:m.depositId}:{}),accountId:m.account_id,operation:m.operation,gross:a.gross,netEffective:a.net,netEstimated:a.net??f.netEstimated??null,actual:m.actual_tax_eur,estimated:f.estimated??null,costsProvisional:m.import_batch_id!=null&&trade.has(m.operation)&&(m.commission_eur==null||m.tobin_eur==null),movementId:m.id,...(m.merger?{merger:m.merger}:{}),...(m.rights?{rights:m.rights}:{})});
 }
 let complete=true;
 const block=reason=>{issues.add(reason);complete=false;};
 if(c.rows.some((m,j)=>relevant(m)&&m.settlement_date==null&&(nonzero(c.calc[j].gross)||nonzero(c.calc[j].delta)||m.operation==='Rimborso parziale capitale'&&nonzero(c.calc[j].costDelta))))block('Date valuta mancanti nel periodo.');
 if(transitAt(from).length||transitAt(to).length)block('Titoli in transito agli estremi: patrimonio non integralmente valorizzato.');
 if(securityTransfers.some(t=>ids.has(t.instrumentId)&&t.date<=to&&(t.status==='pending'||t.receivedOn>from)))issues.add('Titoli in transito: valorizzazioni sospese nelle date interessate.');
 if(pendingAt(from)||pendingAt(to)||unresolvedAt(from)||unresolvedAt(to))block('Regolamenti pendenti agli estremi: basi temporali non omogenee.');
 if(portfolio){
  if(!c.accounts.length||c.accounts.some(a=>a.currency!=='EUR'||a.opening_date==null||a.opening_balance==null||a.opening_date>from))block('Saldi iniziali dei conti non disponibili per tutto il periodo.');
  if(flows.some(r=>nonzero(r.gross)&&(r.accountId==null||r.netEffective==null)))block('Movimenti di cassa non assegnati o importi netti effettivi mancanti.');
  if(c.rows.some((m,j)=>m.settlement_date==null&&nonzero(c.calc[j].gross)))block('Date di cassa storiche incomplete.');
  const valid=new Set((v3?cash.stageEvents(db,to):cash.list(db,{now,asOf:to}).events).filter(e=>e.valid&&e.operation==='Trasferimento interno').flatMap(e=>e.ids));
  if(c.rows.some(m=>transfer.has(m.operation)&&!valid.has(m.id)))block('Giroconti non riconciliati.');
  if(points.some(p=>p.cash==null))block('Liquidità storica non completamente ricostruibile.');
 }
 if(start.value==null||end.value==null)issues.add('Valorizzazioni iniziale o finale mancanti alla data esatta.');
 if(start.value!=null&&dec(start.value)<0n||end.value!=null&&dec(end.value)<0n)block('Valore patrimoniale negativo non supportato.');
 if(v3&&c.rows.some(m=>relevant(m)&&seriesChanged.has(m.instrument_id)))block('Condizioni temporali o serie di quotazione non continue nel periodo: rendimento non calcolabile.');
 if(referenceChanged)issues.add('Riferimento escluso: continuità della serie non documentata nel periodo.');
 if(v3&&selectedDeposit!=null&&c.rows.some(m=>selected(m)&&['Trasferimento titoli uscita','Trasferimento titoli entrata'].includes(m.operation)&&m.operation_date>from&&m.operation_date<=to))block('Trasferimenti titoli nel deposito: valore documentato del flusso non disponibile per il rendimento individuale.');
 if(refSplit)issues.add('Serie di riferimento esclusa: evento societario registrato nel periodo.');
 if(ref&&refStart==null)issues.add('Prezzo iniziale della serie di riferimento non verificato.');
 const base={start:start.value,end:end.value,basis:'market',verified:false,source:'Chiusure alla data esatta e registro dei movimenti, completezza documentale non certificata'};
 // Start is AFTER all flows on from. Only (from,to] is passed to the inclusive engine.
 // Checkpoints in the legacy table have no revision binding: do not infer
 // attestation or order from a daily close or from an old checkpoint.
 // The selected v3 security perimeter is represented by one internal group.
 // This avoids computing XIRR for unrelated deposits and does not change any
 // underlying per-deposit cost, monetary flow or actual tax.
 const custom=v3&&!portfolio;
 if(v3&&c.rows.some(m=>m.instrument_id!=null&&ids.has(m.instrument_id)&&m.depositId==null)&&selectedDeposit!=null)block('Custodia non documentata: perimetro del deposito non completamente attribuibile.');
 if(v3&&c.rows.some(m=>m.instrument_id==null&&['Commissione/Spesa','Imposta di bollo'].includes(m.operation)&&(m.settlement_date??m.operation_date)>from&&(m.settlement_date??m.operation_date)<=to)&&!portfolio)issues.add('Spese non attribuite escluse dal rendimento dei titoli.');
 const exchangeOps=require('./merger-performance').ops,rightOps=require('./rights-performance');
 if(custom){
  const counts=new Map();
  for(const r of flows.filter(r=>exchangeOps.has(r.operation)&&selected({instrument_id:r.instrumentId,depositId:r.depositId}))){
   const id=r.merger?.pairId;counts.set(id,(counts.get(id)??0)+1);
  }
  const rightCounts=new Map();for(const r of flows.filter(r=>rightOps.pairOps.has(r.operation)&&selected({instrument_id:r.instrumentId,depositId:r.depositId})))rightCounts.set(r.rights?.pairId,(rightCounts.get(r.rights?.pairId)??0)+1);
  if([...rightCounts.values()].some(n=>n!==2))block('Diritti: valore di mercato del flusso non documentato per il perimetro selezionato.');
  if([...counts.values()].some(n=>n!==2))block('Concambio: valore di mercato del flusso non documentato per il perimetro selezionato.');
 }
 const perfScope=custom?'securities':scope;
 const perfInstruments=custom?[{id:1,asset_class:'selected'}]:c.instruments;
 const perfFlows=custom?flows.filter(r=>!exchangeOps.has(r.operation)&&(!rightOps.ops.has(r.operation)||rightOps.cashOps.has(r.operation))&&selected({instrument_id:r.instrumentId,depositId:r.depositId})).map(r=>({...r,instrumentId:1,...(rightOps.cashOps.has(r.operation)?{operation:r.operation==='Esercizio azioni entrata'?'Acquisto':'Vendita'}:{})})):flows;
 const perf=performanceReport({instruments:perfInstruments,fiscal:{rows:perfFlows},period:{start:from,end:to},valuations:{[perfScope]:{complete,net:base,...(portfolio?{}:{gross:base,estimated:base})}}}).groups[perfScope];
 if(portfolio){perf.gross={xirr:unavailable('PATRIMONIO_LORDO_DISTINTO_MANCANTE'),twr:unavailable('PATRIMONIO_LORDO_DISTINTO_MANCANTE'),profit:null,warnings:[]};}
 const activeFlows=flows.filter(r=>portfolio?external.has(r.operation):selected({instrument_id:r.instrumentId,depositId:r.depositId})&&(!rightOps.ops.has(r.operation)||rightOps.cashOps.has(r.operation))&&!['Trasferimento titoli uscita','Trasferimento titoli entrata','Concambio titoli uscita','Concambio titoli entrata','Scissione costo uscita','Scissione titoli entrata'].includes(r.operation));
 const externalNet=portfolio?end.external:null;
 const invested=portfolio?null:sum(activeFlows.filter(r=>['Acquisto','Esercizio azioni entrata'].includes(r.operation)).map(r=>fmt(-dec(r.gross))));
 const received=portfolio?null:sum(activeFlows.filter(r=>['Vendita','Rimborso','Cedola','Dividendo','Premio fedeltà','Altro provento','Rimborso parziale capitale','Vendita diritti','Frazionamento con liquidazione frazione','Concambio con conguaglio uscita'].includes(r.operation)).map(r=>r.gross));
 const closed=c.accounting.positions.filter(p=>p.qty==='0'&&(!v3||!c.rows.some(m=>m.instrument_id===p.instrumentId&&m.depositId===p.depositId&&['Trasferimento titoli uscita','Trasferimento titoli entrata','Concambio titoli uscita','Concambio titoli entrata','Scissione costo uscita','Scissione titoli entrata','Frazionamento con liquidazione frazione',...rightOps.ops].includes(m.operation)))&&(!v3||portfolio||selected({instrument_id:p.instrumentId,depositId:p.depositId}))&&c.rows.some(m=>m.instrument_id===(v3?p.instrumentId:p.id)&&(!v3||m.depositId===p.depositId)&&m.operation==='Acquisto')).map(p=>{
  const i=c.instruments.find(i=>i.id===(v3?p.instrumentId:p.id)),rr=c.rows.filter(m=>m.instrument_id===i.id&&(!v3||m.depositId===p.depositId)),first=rr.find(m=>m.operation==='Acquisto'),lastTrade=rr.filter(m=>trade.has(m.operation)).at(-1);
  return {id:i.id,...(v3?{depositId:p.depositId}:{}),ticker:i.ticker,name:i.name,first:first.operation_date,last:lastTrade.operation_date,invested:p.invested,realized:p.realized,proceedsGross:p.proceedsGross,proceedsNet:p.proceedsNet,gross:p.gross,net:p.net};
 });
 const archived=db.prepare('SELECT id,name,isin,opening_date,closing_date,invested,proceeds,net_result,total_return,irr FROM legacy_closed_positions WHERE closing_date<=? OR closing_date IS NULL ORDER BY closing_date DESC,id LIMIT 201').all(to);
 const observed=db.prepare('SELECT as_of_date,securities_value,cash_value,source,notes FROM portfolio_snapshots WHERE as_of_date BETWEEN ? AND ? ORDER BY as_of_date,id LIMIT 201').all(from,to);
 if(archived.length>200||observed.length>200)issues.add('Archivio osservazioni limitato alle prime 200 righe.');
 return {status:'ready',from,to,last,frequency,scope,choices,reference:ref?.id??null,refOptions,points,performance:perf,flows:{count:activeFlows.length,externalNet,invested,received},closed,archived:archived.slice(0,200),observed:observed.slice(0,200),issues:[...issues],coverage:{known:points.filter(p=>p.value!=null).length,total:points.length},basis:'Chiusura iniziale esclusa dai flussi; chiusura finale inclusa; nominali a data operazione, cassa a data valuta.'+(v3&&selectedDeposit!=null?' Perimetro titoli del deposito, esclusa la liquidità.':'')};
}
// Read within an existing diagnostic snapshot; caller owns the transaction.
function readCustody(db,options={}){if(!db.isTransaction)fail('Transazione di lettura richiesta.',409);return reportCore(db,options,true);}
module.exports={report,reportCustody,readCustody};
