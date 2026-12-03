'use strict';
// Read-only summary of the last completed Milan session. No Excel model,
// no network calls and no mutation of the accounting or fiscal archive.
const {replay,historicalMovement}=require('./ledger');
const {reconstruct}=require('./fiscal-ledger');
const {performanceReport}=require('./performance');
const {createStore,select,date}=require('./market-store');
const {borsaSpec,priceKey}=require('./market/quotes');
const {valueHolding}=require('./market-valuations');
const {instrumentAdapter,bondValues,exactClose}=require('./market-db-history');
const {createBondContext}=require('./market-bond-context');
const {contractFor}=require('./market-contracts');
const {milanSession}=require('./market-calendar');
const S=10n**24n;
const dec=v=>{if(typeof v!=='string'||!/^[-+]?\d+(?:\.\d{1,24})?$/.test(v)||v.length>65)throw Error('SUMMARY_DECIMAL');const [a,b='']=v.replace(/^[-+]/,'').split('.');return (BigInt(a)*S+BigInt(b.padEnd(24,'0')))*(v.startsWith('-')?-1n:1n);};
const fmt=v=>{const a=v<0n?-v:v,f=(a%S).toString().padStart(24,'0').replace(/0+$/,'');return (v<0n?'-':'')+a/S+(f?'.'+f:'');};
const sum=vs=>fmt(vs.reduce((n,v)=>n+dec(v),0n));
const difference=(a,b)=>a==null||b==null?null:fmt(dec(a)-dec(b));
const weight=(a,b)=>a==null||b==null||dec(b)<=0n?null:fmt(dec(a)*S/dec(b));
const dayBefore=d=>new Date(Date.parse(d+'T00:00:00Z')-86400000).toISOString().slice(0,10);
function sessionDate(now){let d=dayBefore(new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)));for(let i=0;i<10;i++,d=dayBefore(d))if(milanSession(d))return d;throw Error('CALENDAR_UNAVAILABLE');}
function valuePositions(db,master,holdings,asOf,now,{strict=false}={}){
 const store=createStore(db),ctx=createBondContext(store,{now,contractFor}),byId=new Map(master.map(i=>[i.id,i]));
 const positions=[],resolved=new Map(),inputs=new Map(),resolve=strict&&db.prepare('PRAGMA user_version').get().user_version===3?require('./instrument-versions').resolver(db):i=>i;
 for(const a of holdings){
  const id=a.instrumentId??a.id;if(!resolved.has(id))resolved.set(id,resolve(byId.get(id),asOf));
  const i=resolved.get(id);let price=null,value=null,status='missing',reason=null,bond={},quote=null;
  if(dec(a.qty)===0n){value='0';status='verified';}
  else if(i.versionBlocked){reason='CONTRACT_VERSION_PENDING';}
  else try{
   let spec,fx;
   if(inputs.has(id)){({spec,fx,bond,quote,price}=inputs.get(id));}
   else {
   spec=borsaSpec(i);const key=priceKey(spec),sources=new Set(['BORSA_LAST','BORSA_REFERENCE','AUTHORIZED_HISTORY','BROKER_EXPORT']);
   const close=exactClose(store,key,asOf,now,{sources});
   const eligible=r=>sources.has(r.source)&&r.unit===spec.quotation&&JSON.parse(r.metadata_json).splitAdjustment!=='unverified';
   // In strict mode only the exact closing price is admissible. In legacy
   // mode keep indicative quotes, but never mask a known raw-close conflict.
   quote=strict||close.status==='conflict'?close:select(store.latest('price',key,asOf).filter(eligible),{expectedPeriod:asOf,now,priority:['AUTHORIZED_HISTORY','BROKER_EXPORT','BORSA_REFERENCE','BORSA_LAST']});
   price=quote.value;
   if(spec.quotation==='nominal100')bond=bondValues(instrumentAdapter(i,i.versionPlans??db.prepare('SELECT * FROM coupon_plans WHERE instrument_id=? ORDER BY date_from').all(i.id)),asOf,ctx);
   fx=i.currency==='EUR'?null:select(store.exact('fx',i.currency+':EUR',asOf),{expectedPeriod:asOf,now});
   inputs.set(id,{spec,fx,bond,quote,price});
   }
   const v=quote.status==='conflict'?{value:null,status:'missing',reason:'PRICE_CONFLICT'}:valueHolding({id:i.id,quantity:a.qty,currency:i.currency,quotation:spec.quotation,indexed:i.indexed,price:quote,fx,...bond},asOf,{allowProvisional:true});
   value=v.value;status=v.status;reason=v.reason??null;
   if(value!=null&&!['close','officialClose'].includes(JSON.parse(quote.metadata_json).priceType))status='provisional';
  }catch{reason='VALUATION_UNAVAILABLE';}
  positions.push({id:i.id,...(a.instrumentId!=null?{depositId:a.depositId,intermediaryId:a.intermediaryId,fiscalRelationshipId:a.fiscalRelationshipId}:{}),ticker:i.ticker,name:i.name,assetClass:i.asset_class??'Non classificato',quantity:a.qty,cost:a.cost,realized:a.realized,proceedsGross:a.proceedsGross,proceedsNet:a.proceedsNet,value,status,reason,price,priceDate:quote?.period??null,priceStatus:quote?.status??'missing',source:quote?.source??null,priceAt:quote?.observed_at??null,rateo:bond.rateo?.value??null,coefficient:bond.coefficient?.value??null,unrealized:difference(value,a.cost),...(strict?{versionBlocked:!!i.versionBlocked,versionDigest:i.versionDigest??null,ter:i.ter??null}:{})});
 }
 return positions;
}
function querySummary(db,{now=new Date().toISOString(),asOf=sessionDate(now)}={}){
 date(asOf);if(asOf>sessionDate(now))throw Error('SUMMARY_FUTURE');
 if(db.prepare('PRAGMA user_version').get().user_version!==2)throw Error('DATABASE_MIGRATION_REQUIRED');
 const master=db.prepare('SELECT * FROM instruments ORDER BY ticker LIMIT 101').all().map(r=>({...r,indexed:['BTP Italia','BTP€i'].includes(r.structure)}));
 if(master.length>100)throw Error('SUMMARY_LIMIT');
 const count=db.prepare('SELECT count(*) AS n FROM movements WHERE operation_date<=?').get(asOf).n;
 // Bounded fiscal/performance replay; never load the whole workbook.
 if(count>2000)throw Error('SUMMARY_LIMIT');
 const sql="SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row WHERE m.operation_date<=? ORDER BY m.operation_date,m.sequence_no";
 const movementRows=()=>db.prepare(sql).iterate(asOf);
 const warnings=[];
 let fiscal=null,performanceFiscal=null,accounting;
 try{const projection=require('./fiscal-register').project(db,asOf);fiscal={...projection,rows:projection.rows.filter(r=>!r.deferred).reverse()};performanceFiscal={...projection,rows:projection.rows};accounting=fiscal.accounting;}
 catch{warnings.push('Fiscalità da riconciliare');function* resolved(){for(const r of movementRows()){if(r.import_batch_id!=null&&typeof r.cached_json!=='string')throw Error('HISTORICAL_INPUT_MISSING');yield r.import_batch_id!=null?historicalMovement(r,JSON.parse(r.cached_json)):r;}}accounting=replay(master,resolved());}
 const positions=valuePositions(db,master,accounting.positions,asOf,now);
 const open=positions.filter(p=>dec(p.quantity)>0n),known=open.filter(p=>p.value!=null);
 const securities={value:known.length===open.length?sum(known.map(p=>p.value)):null,partial:sum(known.map(p=>p.value)),covered:known.length,total:open.length,status:known.length!==open.length?'missing':known.some(p=>p.status!=='verified')?'provisional':'verified',cost:sum(open.map(p=>p.cost))};
 const liquidity=require('./liquidity').balances(db,asOf);
 const pendingSettlement=!!db.prepare("SELECT 1 FROM movements WHERE operation_date<=? AND settlement_date>? AND operation IN ('Acquisto','Vendita','Rimborso') LIMIT 1").get(asOf,asOf);
 const total=securities.value!=null&&liquidity.value!=null&&!pendingSettlement?sum([securities.value,liquidity.value]):null;
 if(pendingSettlement)warnings.push('Totale non disponibile: regolamenti pendenti alla sessione di riferimento');
 const settings=require('./management-settings');
 const targets=new Map(settings.classes(db).map(x=>[x.key,x]));
 const groups=new Map();for(const p of open){if(!groups.has(p.assetClass))groups.set(p.assetClass,[]);groups.get(p.assetClass).push(p);}
 let policy=null;try{policy=settings.allocationPolicy(db,asOf);}catch{warnings.push('Versioni obiettivi da riconciliare');}
 const p=policy?.policy??null;
 const configured=new Map(p?.weights.map(x=>[x.key,x.weight])??[]);
 const valid=p&&[...targets.keys()].every(k=>configured.has(k))&&configured.size===targets.size;
 const allocationBasis=valid?p.basis:'securities',denominator=allocationBasis==='portfolio'?total:securities.value;
 const unsettled=allocationBasis==='portfolio'&&pendingSettlement;
 const nonnegative=!unsettled&&denominator!=null&&dec(denominator)>0n&&(allocationBasis!=='portfolio'||liquidity.value!=null&&dec(liquidity.value)>=0n);
 const allocation=[...new Set([...groups.keys(),...targets.keys()])].map(key=>{const ps=groups.get(key)??[],v=ps.every(p=>p.value!=null)?sum(ps.map(p=>p.value)):null;return {key,kind:'class',name:targets.get(key)?.name??key,value:v,weight:nonnegative?weight(v,denominator):null,target:valid?configured.get(key)??null:null};});
 if(allocationBasis==='portfolio')allocation.push({key:'cash',kind:'cash',name:'Liquidità',value:liquidity.value,weight:nonnegative?weight(liquidity.value,denominator):null,target:p.cashWeight});
 if(!valid)warnings.push(p?'Obiettivi da aggiornare dopo variazione delle classi':'Obiettivi importati non confrontati: perimetro non confermato');
 const allocationPolicy=valid?{validFrom:policy.valid_from,basis:p.basis}:null;
 let performance=null;
 const first=db.prepare('SELECT MIN(operation_date) AS d FROM movements WHERE instrument_id IS NOT NULL AND operation_date<=?').get(asOf).d;
 if(performanceFiscal&&first&&first<asOf){
  const valuations={};
  // This is the recorded ledger only, not a certificate of complete lifetime
  // history. Inception zero is justified only by first acquisition in replay;
  // flag the results as provisional. Effective and estimated flows are separate.
  for(const p of positions){
   const initial=db.prepare("SELECT operation FROM movements WHERE instrument_id=? AND operation_date<=? ORDER BY operation_date,sequence_no LIMIT 1").get(p.id,asOf);
   if(initial?.operation!=='Acquisto'||p.value==null||p.status!=='verified')continue;
   const incomplete=performanceFiscal.rows.some(r=>r.instrumentId===p.id&&r.operation!=='Frazionamento'&&(!r.cashDateConfirmed||r.cashDate>asOf||r.cashDate<first));
   const b={start:'0',end:p.value,basis:'market',verified:false,source:'Movimenti registrati e valorizzazione di mercato'};
   valuations['instrument:'+p.id]={complete:!incomplete,gross:b,net:{...b},estimated:{...b}};
  }
  try{const r=performanceReport({instruments:master,fiscal:performanceFiscal,period:{start:first,end:asOf},valuations});performance={period:r.period,groups:r.groups};}
  catch{warnings.push('Rendimenti da riconciliare');}
 }
 const year=asOf.slice(0,4),annual=fiscal?.annual.find(x=>x.year===year)??null,fr=fiscal?.rows.filter(x=>x.fiscalDate.startsWith(year+'-'))??[];
 const recordedCosts=db.prepare("SELECT operation,amount_eur FROM movements WHERE operation_date BETWEEN ? AND ? AND operation IN ('Commissione/Spesa','Imposta di bollo')").all(year+'-01-01',asOf);
 const observedLosses=db.prepare('SELECT origin_year,expiry_year,as_of_date,residual FROM tax_opening_losses WHERE expiry_year>=? AND (as_of_date<=? OR as_of_date IS NULL) ORDER BY origin_year LIMIT 101').all(Number(year),asOf);
 const tax={year,actual:annual&&annual.actualCount?annual.actual:null,actualCount:annual?.actualCount??0,estimated:annual&&annual.estimatedCount?annual.estimated:null,estimatedCount:annual?.estimatedCount??0,pending:annual?.pendingCount??null,reconcile:annual?.reconcileCount??null,events:annual?.count??null,ftt:fr.some(r=>r.fttActual!=null)?sum(fr.filter(r=>r.fttActual!=null).map(r=>r.fttActual)):null,stamp:recordedCosts.some(r=>r.operation==='Imposta di bollo')?sum(recordedCosts.filter(r=>r.operation==='Imposta di bollo').map(r=>r.amount_eur)):null,losses:observedLosses.length<=100?observedLosses:[],availableLosses:null};
 const history=db.prepare('SELECT as_of_date,securities_value,cash_value,source FROM portfolio_snapshots WHERE as_of_date<=? ORDER BY as_of_date DESC,id DESC LIMIT 24').all(asOf).reverse().map(r=>({date:r.as_of_date,securities:r.securities_value,cash:r.cash_value,total:r.securities_value!=null&&r.cash_value!=null?sum([r.securities_value,r.cash_value]):null,status:'provisional'}));
 if(accounting.unassigned)warnings.push('Movimenti senza conto associato: '+accounting.unassigned);
 if(securities.status!=='verified')warnings.push('Valorizzazioni incomplete o indicative');
 if(liquidity.status!=='verified')warnings.push('Liquidità non riconciliata');
 if(!performance?.groups.portfolio?.net?.xirr?.value)warnings.push('Rendimento del patrimonio non ancora verificabile');
 return {status:'ready',asOf,total,pendingSettlement,totalStatus:total==null?'missing':'provisional',securities,liquidity,positions:open,allocation,allocationBasis,allocationPolicy,performance,tax,history,warnings,operations:count};
}
module.exports={querySummary,sessionDate,valuePositions};
