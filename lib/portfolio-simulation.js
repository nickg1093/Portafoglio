'use strict';
// A simulation replays an in-memory hypothetical movement. No SQL writes,
// no Excel defaults, no network requests and no actual fiscal pool mutation.
const {replay,historicalMovement}=require('./ledger');
const {replayFiscal}=require('./fiscal');
const {xirr}=require('./performance');
const {createStore,select,date}=require('./market-store');
const {borsaSpec,priceKey}=require('./market/quotes');
const {instrumentAdapter,bondValues}=require('./market-db-history');
const {createBondContext}=require('./market-bond-context');
const {contractFor}=require('./market-contracts');
const {querySummary,sessionDate}=require('./portfolio-summary');
const {balances}=require('./liquidity');
const {contractEvents}=require('./financial-calendar');
const {days}=require('./date');
const S=10n**18n;
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function civil(v){try{return date(v);}catch{fail('Data non valida.');}}
function d(v){if(typeof v!=='string'||! /^-?\d{1,40}(?:\.\d{1,24})?$/.test(v))fail('Importo decimale non valido.');const [a,b='']=v.replace(/^-/, '').split('.');const f=b.padEnd(24,'0');const n=BigInt(a)*S+BigInt(f.slice(0,18))+(BigInt(f.slice(18))>=500000n?1n:0n);return v.startsWith('-')?-n:n;}
const fmt=n=>{if(n==null)return null;const a=n<0n?-n:n,f=(a%S).toString().padStart(18,'0').replace(/0+$/,'');return (n<0n?'-':'')+a/S+(f?'.'+f:'');};
function num(v,k,{optional=false,signed=false,positive=false}={}){if(v==null&&optional)return null;if(typeof v!=='string'||! /^-?\d{1,15}(?:\.\d{1,18})?$/.test(v))fail(k+': numero decimale richiesto.');const n=d(v);if(!signed&&n<0n||positive&&n<=0n)fail(k+': valore fuori intervallo.');return fmt(n);}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function key(v){if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function source(v){if(typeof v!=='string'||!v.trim()||v.length>300||/[\u0000-\u001f\u007f]/.test(v))fail('Indicare la fonte delle ipotesi fiscali.');return v.trim();}
function context(db,now){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Schema v3: usare simulazione per deposito.',409);
 const asOf=today(now),instruments=db.prepare('SELECT * FROM instruments ORDER BY ticker LIMIT 101').all().map(i=>({...i,indexed:['BTP Italia','BTP€i'].includes(i.structure)}));
 if(instruments.length>100)fail('Limite anagrafica raggiunto.',409);
 const all=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all();
 if(all.length>2000)fail('Limite registro raggiunto.',409);
 if(all.some(m=>m.operation_date>asOf))fail('Movimenti futuri nel registro: riconciliare prima di simulare.',409);
 const rows=all.map(r=>{const {cached_json,...m}=r;if(m.import_batch_id==null)return m;if(typeof cached_json!=='string')fail('Archivio storico incompleto.',409);return historicalMovement(m,JSON.parse(cached_json));});
 const accounting=replay(instruments,rows),positions=new Map(accounting.positions.map(p=>[p.id,p]));
 return {asOf,instruments,rows,positions,accounts:balances(db,asOf).accounts};
}
function quote(db,i,now){
 const asOf=sessionDate(now),store=createStore(db);let price=null,fx=null,bond={};
 try{const spec=borsaSpec(i),q=select(store.exact('price',priceKey(spec),asOf).filter(r=>['AUTHORIZED_HISTORY','BROKER_EXPORT','BORSA_REFERENCE','BORSA_LAST'].includes(r.source)&&['close','officialClose'].includes(JSON.parse(r.metadata_json).priceType)&&JSON.parse(r.metadata_json).splitAdjustment==='raw'),{expectedPeriod:asOf,now});if(q.status==='verified'&&q.value!=null)price={value:q.value,date:q.period,source:q.source};}catch{}
 if(i.currency==='EUR')fx={value:'1',date:null,source:'EUR'};
 else try{const r=select(store.exact('fx',i.currency+':EUR',asOf),{expectedPeriod:asOf,now});if(r.status==='verified'&&r.value!=null)fx={value:r.value,date:r.period,source:r.source};}catch{}
 return {price,fx,date:asOf};
}
function list(db,{now=new Date().toISOString()}={}){
 const c=context(db,now),policy=require('./management-settings').commissionPolicy(db,c.asOf)?.policy??null;
 const fee=(i,side)=>policy?.overrides.find(x=>x.id===i.id)?.[side]??policy?.[side]??null;
 return {status:'ready',asOf:c.asOf,marketDate:sessionDate(now),instruments:c.instruments.map(i=>({id:i.id,ticker:i.ticker,name:i.name,quotation:i.quotation,currency:i.currency,structure:i.structure,indexed:i.indexed,quantity:c.positions.get(i.id).qty,cost:c.positions.get(i.id).cost,accountId:c.rows.find(r=>r.instrument_id===i.id)?.account_id??null,hasHistory:c.rows.some(r=>r.instrument_id===i.id),buyCommission:fee(i,'buy'),sellCommission:fee(i,'sell'),nominalUnit:i.nominal_unit,maturity:i.maturity_date,quote:quote(db,i,now)})),accounts:c.accounts.map(a=>({id:a.id,name:a.name,currency:a.currency,value:a.value,date:a.date,status:a.status}))};
}
function fiscalScenario(b,i,settlement){
 if(b==null)return {tax:null,used:null,created:null,status:'missing',reason:'Imposta non ipotizzata; basi fiscali non confermate.'};
 obj(b,['mode','tax','basis','kind','treatment','whiteListShare','losses','source']);
 const label=source(b.source);
 if(b.mode==='amount'){if(Object.keys(b).some(k=>!['mode','tax','source'].includes(k)))fail('Campi fiscali non pertinenti.');return {tax:num(b.tax,'Imposta ipotizzata',{signed:true}),used:null,created:null,status:'hypothetical',source:label,reason:'Importo inserito come ipotesi, non imposta effettiva.'};}
 if(b.mode!=='basis')fail('Modalità fiscale non valida.');
 if(b.tax!=null)fail('Indicare una sola fonte fiscale.');
 if(settlement<'2021-01-01'||settlement>'2026-12-31')return {tax:null,used:null,created:null,status:'missing',reason:'Periodo fiscale non verificato dal motore.'};
 if(!['capital','other','adjustment'].includes(b.kind)||!['ordinary','public','fund'].includes(b.treatment))fail('Classificazione fiscale non valida.');
 const fund=['ETF','Fondo'].includes(i.instrument_type);
 if(fund!==(b.treatment==='fund')||b.treatment==='public'&&i.instrument_type!=='Titolo di Stato')fail('Trattamento incoerente con anagrafica.');
 const basis=num(b.basis,'Base fiscale',{signed:b.kind!=='capital'});
 if(fund&&b.kind==='other'&&d(basis)>0n)fail('Plus OICR da classificare come reddito di capitale.');
 if(b.kind==='adjustment'&&(!['Titolo di Stato','Obbligazione'].includes(i.instrument_type)||b.treatment==='fund'))fail('Conguaglio non pertinente.');
 const share=b.treatment==='fund'?num(b.whiteListShare,'Quota white list'):null;
 if(share!=null&&d(share)>S)fail('Quota white list tra 0 e 1.');
 if(b.treatment!=='fund'&&b.whiteListShare!=null)fail('Quota white list non pertinente.');
 const losses=num(b.losses,'Minusvalenze normalizzate',{optional:true});
 if(losses!=null&&b.kind!=='other')fail('Minusvalenze non utilizzabili per questa natura fiscale.');
 // Explicit hypothetical pool only; the user's actual zainetto is never inferred.
 const previous=new Date(Date.parse(settlement+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 const pools=b.kind==='other'?[{id:'scenario',regime:'amministrato',asOf:previous,losses:losses==null||losses==='0'?[]:[{year:Number(previous.slice(0,4)),remaining:losses}]}]:[];
 const out=replayFiscal([{date:settlement,sequence:1,scope:b.kind==='other'?'scenario':null,components:[{kind:b.kind,basis,treatment:b.treatment,whiteListShare:share}],unresolved:false}],pools,settlement).rows[0];
 return {tax:out.estimated,used:out.used,created:out.created,status:'hypothetical',source:label,reason:losses==null?'Scenario senza compensazioni pregresse; zainetto reale non verificato.':'Scenario con minusvalenze normalizzate ipotizzate interamente utilizzabili alla data; non modifica lo zainetto reale.'};
}
function maturity(db,i,q,settlement,gross,warnings){
 if(i.quotation!=='% nominale'||!i.maturity_date||i.maturity_date<=settlement)return null;
 if(!['Fisso','Step-up','BOT','Zero coupon'].includes(i.structure)||i.currency!=='EUR')return {grossYield:null,netYield:null,reason:'Flussi futuri dipendenti da indici, cambio o tassi non verificati.'};
 if(i.coupons_per_year&&days(new Date(settlement+'T00:00:00Z'),new Date(i.maturity_date+'T00:00:00Z'))*i.coupons_per_year/365>390)return {grossYield:null,netYield:null,reason:'Orizzonte cedolare oltre il limite di proiezione.'};
 const w=[];let events;try{events=contractEvents(db,i,q,settlement,'9999-12-31',w,{termsForPeriod:db.prepare('PRAGMA user_version').get().user_version===3?require('./instrument-versions').resolver(db):null}).filter(e=>e.contractDate>settlement&&!e.conditional);}catch{return {grossYield:null,netYield:null,reason:'Condizioni contrattuali non interpretabili.'};}
 if(w.length||!events.some(e=>e.type==='Rimborso')||events.some(e=>e.gross==null)||days(new Date(settlement+'T00:00:00Z'),new Date(i.maturity_date+'T00:00:00Z'))>36525)return {grossYield:null,netYield:null,reason:'Piano dei flussi incompleto.'};
 const fl=[{date:settlement,amount:gross},...events.map(e=>({date:e.date,amount:e.gross}))];
 const result=xirr(fl);
 return {grossYield:result.value,netYield:null,status:result.status,reason:result.reason??'Lordo di imposte, al netto dei costi di acquisto; nessun premio condizionato. Fiscalità futura non certificata.',flows:fl,profit:fmt(fl.reduce((n,f)=>n+d(f.amount),0n))};
}
function simulate(db,b,{now=new Date().toISOString()}={}){return simulateCore(db,b,now,context(db,now));}
function simulateCore(db,b,now,c,scope=null){
 obj(b,['instrumentId','accountId','operation','settlementDate','quantity','budget','lot','price','fx','coefficient','accrued','commission','tobin','issueDiscount','fiscal']);
 const i=c.instruments.find(x=>x.id===key(b.instrumentId));
 if(!i)fail('Strumento non trovato.',404);
 if(!['Acquisto','Vendita'].includes(b.operation))fail('Operazione non valida.');
 const buying=b.operation==='Acquisto',settlement=civil(b.settlementDate);
 if(settlement<c.asOf||days(new Date(c.asOf+'T00:00:00Z'),new Date(settlement+'T00:00:00Z'))>365)fail('Data valuta: da oggi a un anno.');
 if(i.maturity_date&&settlement>=i.maturity_date)fail('Data valuta non precedente alla scadenza contrattuale.');
 const old=scope?scope.position:c.positions.get(i.id),hist=c.rows.find(r=>r.instrument_id===i.id),accountId=b.accountId==null?null:key(b.accountId),account=accountId==null?null:c.accounts.find(a=>a.id===accountId);
 if(accountId!=null&&(!account||account.currency!=='EUR'))fail('Conto EUR non disponibile.');
 if(!scope&&hist&&(hist.account_id??null)!==accountId)fail('Conto diverso da quello dello storico dello strumento; riconciliare prima.');
 const qref=quote(db,i,now),warnings=[];
 const price=b.price==null?(qref.price?fmt(d(qref.price.value)):null):num(b.price,'Prezzo',{positive:true});
 if(price==null||d(price)<=0n)fail('Prezzo non disponibile: inserire un prezzo ipotizzato.');
 const fx=i.currency==='EUR'?'1':num(b.fx,'Cambio',{positive:true});
 if(i.currency==='EUR'&&b.fx!=null&&num(b.fx,'Cambio')!=='1')fail('Cambio non pertinente.');
 const coefficient=i.indexed?num(b.coefficient,'Coefficiente',{positive:true}):'1';
 if(!i.indexed&&b.coefficient!=null&&num(b.coefficient,'Coefficiente')!=='1')fail('Coefficiente non pertinente.');
 const bond=i.quotation==='% nominale',accrued=bond?num(b.accrued,'Rateo totale'): '0';
 if(!bond&&b.accrued!=null&&num(b.accrued,'Rateo')!=='0')fail('Rateo non pertinente.');
 const commission=num(b.commission,'Commissione'),tobin=num(b.tobin,'Tobin tax');
 if(!buying&&tobin!=='0')fail('Tobin in vendita non supportata.');
 const discount=num(b.issueDiscount,'Disaggio',{optional:true})??'0';
 if(discount!=='0'&&(!bond||buying))fail('Disaggio non pertinente.');
 const f=fiscalScenario(b.fiscal,i,settlement);
 if(buying&&b.fiscal?.mode==='basis'&&b.fiscal.kind!=='adjustment')fail('Per acquisto usare solo conguaglio documentato o importo ipotizzato.');
 if(b.quantity!=null&&b.budget!=null||b.quantity==null&&b.budget==null)fail('Indicare quantità oppure budget.');
 const seq=Math.max(0,...c.rows.filter(r=>r.operation_date===c.asOf).map(r=>r.sequence_no))+1;
 const movement={operation_date:c.asOf,sequence_no:seq,settlement_date:settlement,instrument_id:i.id,account_id:accountId,operation:b.operation,price,commission_eur:commission,tobin_eur:tobin,fx_rate:fx,index_ratio:coefficient,accrued_eur:accrued,issue_discount_eur:discount,actual_tax_eur:null};
 function hypothetical(q){
  let a;const m={...movement,quantity:q};
  if(scope?.replayHypothetical)return scope.replayHypothetical(m);
  const after=scope?replay([i],[...scope.rows.map(r=>({...r,account_id:accountId})),m],x=>{a=x;}):replay(c.instruments,[...c.rows,m],x=>{a=x;});
  return {a,position:after.positions.find(p=>p.id===i.id)};
 }
 let quantity;
 if(b.budget!=null){
  if(!buying)fail('Budget disponibile solo per acquisto.');
  if(bond)fail('Per obbligazioni usare il nominale: rateo totale dipendente dalla quantità.');
  if(f.tax==null)fail('Per calcolare la quantità da budget indicare anche l’imposta ipotizzata, zero se assente.');
  const budget=d(num(b.budget,'Budget',{positive:true})),lot=d(num(b.lot,'Passo quantità',{positive:true}));
  // Exact binary search with the SAME ledger rounding. Bound all inputs.
  const ceiling=10n**15n*S-1n;let lo=0n,hi=ceiling/lot+1n;
  const per=qty=>{let a;replay([i],[{...movement,quantity:fmt(qty)}],x=>{a=x;});return -d(a.gross)+d(f.tax);};
  while(hi-lo>1n){const mid=(lo+hi)/2n;if(per(mid*lot)<=budget)lo=mid;else hi=mid;}
  if(!lo)fail('Budget insufficiente per il passo quantità indicato.');quantity=fmt(lo*lot);
 }else{
  quantity=num(b.quantity,'Quantità',{positive:true});
  if(b.lot!=null){const lot=d(num(b.lot,'Passo quantità',{positive:true}));if(d(quantity)%lot)fail('Quantità non multipla del passo indicato.');}
 }
 if(!buying&&d(quantity)>d(old.qty))fail('Quantità superiore alla posizione disponibile.');
 const {a,position}=hypothetical(quantity),net=f.tax==null?null:fmt(d(a.gross)-d(f.tax));
 if(net!=null&&buying&&d(net)>=0n)fail('Ipotesi fiscale incompatibile con un esborso di acquisto.');
 const current=account?.date===c.asOf&&account.status==='provisional'?account.value:null;
 let afterCash=current==null||net==null?null:fmt(d(current)+d(net));
 if(afterCash!=null&&d(afterCash)<0n)warnings.push('Liquidità del conto insufficiente nello scenario; non considera fido o altri flussi futuri.');
 if(accountId==null||current==null)warnings.push('Disponibilità del conto non riconciliata.');
 if(b.price==null)warnings.push('Prezzo dell’ultima sessione verificata, non prezzo eseguibile oggi.');
 if(f.tax==null)warnings.push('Netto e liquidità dopo l’operazione non determinabili senza ipotesi fiscale.');
 const pending=c.rows.filter(r=>r.account_id===accountId&&r.settlement_date!=null&&r.settlement_date>c.asOf&&r.settlement_date<=settlement);
 if(pending.length)warnings.push('Altri regolamenti pendenti non inclusi nella proiezione della liquidità.');
 const unknown=scope?c.rows.filter(r=>r.account_id===accountId&&r.settlement_date==null&&r.operation!=='Frazionamento'):[];
 if(scope&&(pending.length||unknown.length||c.a.liquidity.unidentified?.length)){afterCash=null;warnings.push('Proiezione liquidità sospesa: altri flussi in attesa o senza data valuta.');}
 // Allocation uses the same hypothetical price for the selected holding on
 // both sides; all other holdings must agree with the prior session quantities.
 const summary=scope?scope.summary:querySummary(db,{now}),others=(scope?summary.aggregate:summary.positions).filter(p=>p.id!==i.id);
 const otherComplete=c.instruments.filter(z=>z.id!==i.id).every(z=>{const p=others.find(p=>p.id===z.id),qty=c.positions.get(z.id).qty;return d(qty)===0n?!p:p?.value!=null&&d(p.quantity)===d(qty);});
 let allocation=null;
 if(otherComplete){
  const amounts=new Map(),cls=i.asset_class??'Non classificato';
  for(const p of others)amounts.set(p.assetClass,(amounts.get(p.assetClass)??0n)+d(p.value));
  // Clean execution value plus accrued per unit (not the acquisition cost).
  const tradedDirty=d(a.ctv)+d(accrued),aggregateBefore=scope?d(c.positions.get(i.id).qty):d(old.qty),aggregateAfter=aggregateBefore+d(position.qty)-d(old.qty),unitBefore=(tradedDirty*aggregateBefore+d(quantity)/2n)/d(quantity),unitAfter=(tradedDirty*aggregateAfter+d(quantity)/2n)/d(quantity);
  const base=amounts.get(cls)??0n,totalOther=[...amounts.values()].reduce((s,v)=>s+v,0n),t0=totalOther+unitBefore,t1=totalOther+unitAfter;
  amounts.set(cls,base);
  allocation={basis:'securities',marketDate:summary.asOf,before:fmt(t0),after:fmt(t1),groups:[...amounts].map(([k,v])=>{const before=v+(k===cls?unitBefore:0n),after=v+(k===cls?unitAfter:0n);return {key:k,before:fmt(before),after:fmt(after),weightBefore:t0>0n?fmt(before*S/t0):null,weightAfter:t1>0n?fmt(after*S/t1):null};})};
 }else warnings.push('Allocazione non disponibile: prezzi o quantità delle altre posizioni non riconciliati alla sessione di riferimento.');
 return {status:'scenario',asOf:c.asOf,instrument:{id:i.id,ticker:i.ticker,name:i.name,quotation:i.quotation,currency:i.currency},operation:b.operation,settlementDate:settlement,price,priceSource:b.price==null?qref.price.source:'Ipotesi manuale',quantity,fx,coefficient,commission,tobin,accrued,discount,calculation:a,net,fiscal:f,positionBefore:old,positionAfter:position,cash:{accountId,before:current,after:afterCash,pending:pending.length,...(scope?{unknown:unknown.length}:{})},allocation,maturity:buying?maturity(db,i,quantity,settlement,a.gross,warnings):null,warnings,draft:{operation:b.operation,instrument_id:i.id,account_id:accountId,quantity,price,commission_eur:commission,tobin_eur:tobin,fx_rate:fx,index_ratio:coefficient,accrued_eur:accrued,issue_discount_eur:discount}};
}
// v3 scenario adapter. All ledger calculations stay in the shared simulator;
// only the position selection, account linkage and market aggregation differ.
function stagedContext(db,now){
 const accounting=require('./custody-accounting'),c=accounting.context(db),asOf=today(now);
 if(c.entries.some(e=>e.movement.operation_date>asOf))fail('Movimenti futuri nel registro: riconciliare prima di simulare.',409);
 const a=accounting.at(db,c,asOf),resolve=require('./instrument-versions').resolver(db);
 return {c,a,asOf,resolve,instruments:c.instruments.map(i=>resolve(i,sessionDate(now))),rows:c.entries.map(e=>e.movement),positions:new Map(a.aggregate.map(p=>[p.id,p])),accounts:a.liquidity.accounts};
}
function listCustody(db,{now=new Date().toISOString()}={}){
 db.exec('BEGIN');try{
 const c=stagedContext(db,now),policy=require('./management-settings').commissionPolicy(db,c.asOf)?.policy??null;
 const fee=(i,side)=>policy?.overrides.find(x=>x.id===i.id)?.[side]??policy?.[side]??null;
 const result={status:'staging',schema:3,asOf:c.asOf,marketDate:sessionDate(now),deposits:c.c.deposits,accountLinks:c.c.accountLinks,accounts:c.accounts,instruments:c.instruments.map(i=>({id:i.id,ticker:i.ticker,name:i.name,quotation:i.quotation,currency:i.currency,structure:i.structure,indexed:i.indexed,nominalUnit:i.nominal_unit,maturity:i.maturity_date,buyCommission:fee(i,'buy'),sellCommission:fee(i,'sell'),quote:i.versionBlocked?null:quote(db,i,now),versionBlocked:i.versionBlocked,positions:c.a.positions.filter(p=>p.instrumentId===i.id),mappingComplete:!c.c.entries.some(e=>e.movement.instrument_id===i.id&&!e.mapping)})),certified:false,productionReady:false};
 db.exec('COMMIT');return result;
 }catch(e){db.exec('ROLLBACK');throw e;}
}
function simulateCustody(db,request,{now=new Date().toISOString()}={}){
 if(!request||typeof request!=='object'||Array.isArray(request))fail('Richiesta non valida.');
 const {depositId,...b}=request;key(depositId);key(b.accountId);
 db.exec('BEGIN');try{
  const c=stagedContext(db,now),i=c.instruments.find(x=>x.id===key(b.instrumentId));
  if(!i)fail('Strumento non trovato.',404);
  if(c.a.transit?.length)fail('Titoli in transito: attendere riconciliazione prima di simulare.',409);
  const future=c.resolve(i,civil(b.settlementDate));
  if(i.versionBlocked||future.versionBlocked||require('./instrument-versions').economicPending(db,i.id,i.maturity_date??b.settlementDate))fail('Condizioni temporali da riconciliare prima della simulazione.',409);
  const dep=c.c.deposits.find(x=>x.id===depositId),link=c.c.accountLinks.find(x=>x.account_id===b.accountId);
  if(!dep||!link||dep.intermediary_id!==link.intermediary_id)fail('Conto e deposito non documentati presso lo stesso intermediario.',409);
  if(c.c.entries.some(e=>e.movement.instrument_id===i.id&&!e.mapping))fail('Associare l’intero storico dello strumento prima della simulazione.',409);
  const position=c.a.positions.find(p=>p.instrumentId===i.id&&p.depositId===depositId)??{...replay([i],[]).positions[0],instrumentId:i.id,depositId,intermediaryId:dep.intermediary_id,fiscalRelationshipId:dep.fiscal_relationship_id};
  const rows=c.c.entries.filter(e=>e.movement.instrument_id===i.id&&e.mapping?.deposit_id===depositId).map(e=>e.movement);
  const summary=require('./custody-summary').value(db,c.c,{now});
  const replayHypothetical=m=>{
   const engine=require('./custody-ledger'),id=Math.max(0,...c.c.entries.map(e=>e.movement.id))+1;
   const movement={...m,id},revision=engine.revision(movement),mapping={movement_id:id,deposit_id:depositId,movement_revision:revision};
   const after=engine.replayCustody(c.c.instruments,[...c.c.entries,{movement,revision,mapping}],c.c);
   return {a:after.calculations.at(-1),position:after.positions.find(p=>p.instrumentId===i.id&&p.depositId===depositId)};
  };
  const result=simulateCore(db,b,now,c,{position,rows,summary,replayHypothetical});
  result.positionAfter={...result.positionAfter,instrumentId:i.id,depositId,intermediaryId:dep.intermediary_id,fiscalRelationshipId:dep.fiscal_relationship_id};
  result.depositId=depositId;result.draft.depositId=depositId;result.certified=false;result.productionReady=false;
  db.exec('COMMIT');return result;
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={list,simulate,listCustody,simulateCustody};
