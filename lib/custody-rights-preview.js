'use strict';
// 9.R.3d.5a: documented rights lifecycle preview. No persistence or fiscal inference.
// Restricted to free allocation of whole rights and subscription of the same
// ordinary EUR share, with explicit cost allocation and same-day cash settlement.
const {context}=require('./custody-accounting');
const {replayCustody,revision,RIGHTS}=require('./custody-ledger');
const {balances}=require('./liquidity');
const {buildGroups}=require('./rights-event');
const {date}=require('./market-store'),settlement=require('./custody-corporate-settlement');
const fiscal=require('./custody-rights-fiscal'),performance=require('./rights-performance');
const S=10n**18n;
function fail(s){const e=Error(s);e.status=409;throw e;}
function amount(v,cash=false){if(typeof v!=='string'||!(cash?/^\d{1,35}(?:\.\d{1,2})?$/:/^\d{1,35}(?:\.\d{1,18})?$/).test(v))fail('Decimale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){const sign=v<0n?'-':'';if(v<0n)v=-v;const f=(v%S).toString().padStart(18,'0').replace(/0+$/,'');return sign+(v/S).toString()+(f?'.'+f:'');}
function key(v,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(v)||v<1||v>max)fail('Identificativo o rapporto non valido.');return v;}
function text(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Evidenza documentale non valida.');return v.trim();}
function shape(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function civil(v){try{return date(v);}catch{fail('Data non valida.');}}
function whole(v){const n=amount(v);if(n<=0n||n%S)fail('Quantità intera positiva obbligatoria.');return n;}
function ratio(q,n,d){const a=q*BigInt(n),z=BigInt(d);if(a%z||a/z%S||a/z<=0n)fail('Rapporto non rappresentabile in unità intere.');return a/z;}
const remove=(cost,q,total)=>q===total?cost:(cost*q+total/2n)/total;
function plan(db,b,now){
 shape(b,['revision','instrumentId','rightsInstrumentId','allocationDate','expiryDate','allocationNumerator','allocationDenominator','exerciseNumerator','exerciseDenominator','subscriptionPrice','source','reference','confirmFreeAllocation','confirmSameShare','deposits','fiscalEvidence','actor','reason','confirmNotPreviouslyRecorded','confirmSettlement']);
 const c=context(db);if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.');
 const instrumentId=key(b.instrumentId),rightsInstrumentId=key(b.rightsInstrumentId);
 const i=c.instruments.find(x=>x.id===instrumentId),r=c.instruments.find(x=>x.id===rightsInstrumentId);
 if(!i||!r||i.id===r.id||i.instrument_type!=='Azione'||r.instrument_type!=='Diritto di opzione'||i.quotation!=='Unità'||r.quotation!=='Unità'||i.currency!=='EUR'||r.currency!=='EUR'||!i.isin_held||!r.isin_held||i.isin_held===r.isin_held)fail('Azione e diritto distinti, unitari EUR, con ISIN distinti obbligatori.');
 if(b.confirmFreeAllocation!==true||b.confirmSameShare!==true)fail('Conferme documentali di assegnazione gratuita e sottoscrizione della stessa azione obbligatorie.');
 const allocationDate=civil(b.allocationDate),expiryDate=civil(b.expiryDate),today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 if(allocationDate>today||expiryDate<allocationDate||r.maturity_date!=null&&r.maturity_date!==expiryDate)fail('Date di assegnazione o scadenza incoerenti.');
 const an=key(b.allocationNumerator,1e9),ad=key(b.allocationDenominator,1e9),en=key(b.exerciseNumerator,1e9),ed=key(b.exerciseDenominator,1e9),price=amount(b.subscriptionPrice);
 if(price<=0n)fail('Prezzo di sottoscrizione positivo obbligatorio.');
 const source=text(b.source),reference=text(b.reference);
 if(c.rightsEvents?.some(x=>x.instrumentId===instrumentId&&x.reference===reference))fail('Evento già registrato.');
 const involved=c.entries.filter(e=>[instrumentId,rightsInstrumentId].includes(e.movement.instrument_id));
 if(involved.some(e=>e.movement.instrument_id===rightsInstrumentId))fail('Storico del diritto già esistente: riconciliazione separata obbligatoria.');
 if(involved.some(e=>!e.mapping))fail('Storico di custodia incompleto.');
 if(involved.some(e=>e.movement.operation_date>=allocationDate))fail('Movimenti contestuali o successivi: riconciliazione separata obbligatoria.');
 if(involved.some(e=>['Acquisto','Vendita','Rimborso','Rimborso parziale capitale','Frazionamento con liquidazione frazione','Concambio con conguaglio uscita','Esercizio azioni entrata','Vendita diritti'].includes(e.movement.operation)&&(!e.movement.settlement_date||e.movement.settlement_date>allocationDate)))fail('Regolamenti pendenti o ignoti.');
 const before=replayCustody(c.instruments,c.entries,c);
 if(before.transit.some(t=>[instrumentId,rightsInstrumentId].includes(t.instrumentId)))fail('Titoli in transito.');
 const positions=before.positions.filter(p=>p.instrumentId===instrumentId&&amount(p.qty)>0n).sort((a,b)=>a.depositId-b.depositId);
 if(!positions.length)fail('Nessuna posizione aperta.');
 if(!Array.isArray(b.deposits)||b.deposits.length!==positions.length)fail('Documentare tutti i depositi aperti.');
 const evidence=new Map();let count=0;
 for(const x of b.deposits){shape(x,['depositId','rightsReceived','retainedCost','rightsCost','documentRef','actions']);const id=key(x.depositId);if(evidence.has(id))fail('Deposito duplicato.');if(!Array.isArray(x.actions)||x.actions.length>2000)fail('Registro diritti non valido.');count+=x.actions.length;evidence.set(id,x);}
 if(c.entries.length+2*positions.length+count*2>2000)fail('Limite registro raggiunto.');
 const cash=new Map(),eventRefs=new Set();
 const credit=(accountId,day,gross,net)=>{const k=JSON.stringify([accountId,day]),p=cash.get(k)??{accountId,date:day,gross:0n,net:0n};p.gross+=gross;p.net+=net;cash.set(k,p);};
 const legs=positions.map(p=>{
  const dep=c.deposits.find(x=>x.id===p.depositId),rel=c.relationships.find(x=>x.id===dep?.fiscal_relationship_id),ev=evidence.get(p.depositId);
  if(!dep||rel?.regime!=='amministrato'||!ev)fail('Deposito e rapporto amministrato documentati obbligatori.');
  const q=whole(p.qty),cost=amount(p.cost),received=ratio(q,an,ad),allocated=amount(ev.rightsCost),retained=amount(ev.retainedCost);
  if(whole(ev.rightsReceived)!==received||allocated+retained!==cost)fail('Assegnazione o ripartizione del costo non quadrata.');
  let shareQty=q,shareCost=retained,rightQty=received,rightCost=allocated,realized=0n,last=allocationDate,lastSeq=0;
  const actions=ev.actions.map(a=>{
   const type=a?.type;
   const common=['type','date','sequence','quantity','documentRef','reference'];
   shape(a,type==='exercise'?[...common,'settlementDate','accountId','sharesReceived','subscriptionAmount','fees','netDebit']:type==='sale'?[...common,'settlementDate','accountId','grossProceeds','fees','tax','netCredit']:common);
   if(!['exercise','sale','expiry'].includes(type))fail('Tipo evento diritto non supportato.');
   const day=civil(a.date),seq=key(a.sequence),ref=text(a.reference),documentRef=text(a.documentRef);
   if(day<allocationDate||day>today||day<last||day===last&&seq<=lastSeq||day===allocationDate)fail('Ordine temporale del diritto non valido.');
   if((type==='expiry'&&day!==expiryDate)||(type!=='expiry'&&day>expiryDate))fail('Evento fuori dal periodo dei diritti.');
   const refKey=JSON.stringify([dep.id,ref]);if(eventRefs.has(refKey))fail('Riferimento evento duplicato.');eventRefs.add(refKey);
   last=day;lastSeq=seq;
   const qty=whole(a.quantity);
   if(qty>rightQty)fail('Diritti insufficienti.');
   // Expiration evidence must account for the whole residual of this allocation.
   if(type==='expiry'&&qty!==rightQty)fail('Scadenza parziale non supportata.');
   const removed=remove(rightCost,qty,rightQty);rightQty-=qty;rightCost-=removed;
   const result={type,date:day,sequence:seq,quantity:fmt(qty),documentRef,reference:ref,costRemoved:fmt(removed),rightsRemaining:fmt(rightQty),rightsCostRemaining:fmt(rightCost)};
   if(type==='expiry'){realized-=removed;return {...result,gross:'0',net:'0',economicResult:fmt(-removed)};}
   const settled=settlement.validate(day,a.settlementDate,b.confirmSettlement,today),timing=settled===day?{}:{settlementDate:settled};
   const accountId=key(a.accountId),account=c.accounts.find(x=>x.id===accountId),link=c.accountLinks.find(x=>x.account_id===accountId);
   if(!account||account.currency!=='EUR'||link?.intermediary_id!==dep.intermediary_id||link?.fiscal_relationship_id!==rel.id)fail('Conto monetario EUR del medesimo rapporto obbligatorio.');
   const fees=amount(a.fees,true);
   if(type==='exercise'){
    const shares=ratio(qty,en,ed),payment=amount(a.subscriptionAmount,true),debit=amount(a.netDebit,true);
    if(whole(a.sharesReceived)!==shares||shares*price%S||shares*price/S!==payment||payment+fees!==debit)fail('Sottoscrizione o addebito non quadrato.');
    shareQty+=shares;shareCost+=removed+debit;credit(accountId,settled,-debit,-debit);
    return {...result,...timing,accountId,sharesReceived:fmt(shares),subscriptionAmount:fmt(payment),fees:fmt(fees),gross:fmt(-debit),net:fmt(-debit),costAdded:fmt(removed+debit),economicResult:'0'};
   }
   const proceeds=amount(a.grossProceeds,true),tax=amount(a.tax,true),net=amount(a.netCredit,true);
   if(proceeds<=0n||fees>proceeds||tax>proceeds-fees||net!==proceeds-fees-tax)fail('Vendita o accredito netto non quadrato.');
   const gross=proceeds-fees,gain=gross-removed;realized+=gain;credit(accountId,settled,gross,net);
   return {...result,...timing,accountId,grossProceeds:fmt(proceeds),fees:fmt(fees),tax:fmt(tax),gross:fmt(gross),net:fmt(net),economicResult:fmt(gain)};
  });
  const disposition=rightQty===0n?'closed':today>=expiryDate?'expiry_unconfirmed':'open';
  return {depositId:dep.id,documentRef:text(ev.documentRef),sourceQuantity:p.qty,sourceCost:p.cost,rightsReceived:fmt(received),rightsCostAllocated:fmt(allocated),retainedCost:fmt(retained),actions,shareQuantityAfter:fmt(shareQty),shareCostAfter:fmt(shareCost),rightsQuantityAfter:fmt(rightQty),rightsCostAfter:fmt(rightCost),economicResultBeforeTax:fmt(realized),disposition};
 });
 const terms={allocationNumerator:an,allocationDenominator:ad,exerciseNumerator:en,exerciseDenominator:ed,subscriptionPrice:fmt(price)};
 const deferred=legs.some(l=>l.actions.some(a=>a.settlementDate!=null));
 if(b.confirmSettlement!=null&&typeof b.confirmSettlement!=='boolean')fail('Conferma regolamento non valida.');
 const event={...(deferred?{confirmSettlement:true}:{}),instrumentId,rightsInstrumentId,shareIsin:i.isin_held,rightsIsin:r.isin_held,allocationDate,expiryDate,terms,legs,source,reference,historyDigest:revision(involved),confirmFreeAllocation:true,confirmSameShare:true};
 const replay=verifyReplay(db,c,before,event,cash),tax=fiscal.review(event,c,b.fiscalEvidence,replay.staged,replay.after,{db,ordered:replay.ordered,asOf:today});
 const master=new Map(c.instruments.map(i=>[i.id,i])),rows=replay.staged.map(e=>{const m=e.movement,a=e.rights.expected;return {instrumentId:m.instrument_id,sourceDate:m.operation_date,sourceSequence:m.sequence_no,cashDate:m.settlement_date,cashDateConfirmed:true,operation:m.operation,gross:a.gross,netEffective:a.net,rights:{pairId:e.rights.meta.id,depositId:e.mapping.deposit_id,documented:true}};});
 const pr=performance.review(rows,master),performanceReview={status:'scope_reviewed',portfolioExternalCash:'0',blockedScopes:[...pr.blocked].map(([scope,reason])=>({scope,reason})),twrCheckpointRequired:true,certified:false};
 const completeLifecycle=legs.every(x=>x.disposition==='closed');
 const cashChecks=verifyCash(db,c,replay,cash);
 const cashReady=cashChecks.every(x=>x.verified);
 if(tax.ready&&completeLifecycle&&b.confirmNotPreviouslyRecorded===true&&!cashReady)fail('Addebito o accredito duplicato, oppure saldo monetario non riconciliato.');
 const payload=tax.ready&&completeLifecycle&&cashReady&&b.confirmNotPreviouslyRecorded===true&&b.actor&&b.reason?{...event,confirmNotPreviouslyRecorded:true,actor:text(b.actor),reason:text(b.reason),fiscalEvidence:tax.rows,manifest:replay.staged.map(e=>({id:e.movement.id,revision:e.revision,rights:e.rights})),cashChecks,...(tax.reconciliation?{fiscalReconciliation:tax.reconciliation}:{})}:null;
 const approval=payload?revision([c.revision,payload]):null;
 const response={status:'preview_only',schema:3,approval,cashChecks,cashReady,revision:c.revision,historyDigest:revision(involved),instrumentId,rightsInstrumentId,allocationDate,expiryDate,source,reference,terms:{allocationNumerator:an,allocationDenominator:ad,exerciseNumerator:en,exerciseDenominator:ed,subscriptionPrice:fmt(price)},legs,cashFlows:[...cash.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.accountId-b.accountId).map(x=>({...x,gross:fmt(x.gross),net:fmt(x.net)})),completeLifecycle:legs.every(x=>x.disposition==='closed'),taxStatus:tax.status,fiscal:tax,performanceStatus:performanceReview.status,performanceReview,replayVerified:true,accountFlowsVerified:true,cashReconciled:cashReady,replayPositions:replay.after.positions.filter(x=>[instrumentId,rightsInstrumentId].includes(x.instrumentId)),writeSupported:!!payload,certified:false,productionReady:false};
 return {response,payload,...replay};
}
function verifyReplay(db,c,before,event,cash){
 const {instrumentId:i,rightsInstrumentId:r,allocationDate:day,terms,legs,source}=event;
 const groups=buildGroups(event);
 let id=db.prepare('SELECT coalesce(max(id),0) n FROM movements').get().n;key(id+groups.reduce((n,g)=>n+g.rows.length,0));
 const fields=db.prepare('PRAGMA table_info(movements)').all().map(x=>x.name),sequences=new Map(),staged=[];
 for(const g of groups){
  let seq=sequences.get(g.date)??db.prepare('SELECT coalesce(max(sequence_no),0) n FROM movements WHERE operation_date=?').get(g.date).n;const groupId=id+1;
  for(const row of g.rows){
   const raw={id:++id,operation_date:g.date,settlement_date:row.meta.settlementDate??g.date,sequence_no:++seq,instrument_id:row.instrument,account_id:row.account??null,operation:row.operation,quantity:row.quantity,amount_eur:row.amount??null,actual_tax_eur:row.tax??null};key(seq);
   const movement=Object.fromEntries(fields.map(k=>[k,raw[k]??null])),rev=revision(movement);
   staged.push({movement,revision:rev,mapping:{movement_id:id,deposit_id:g.depositId,movement_revision:rev,source},rights:{movementId:id,otherInstrumentId:row.other,depositId:g.depositId,date:g.date,actionReference:g.actionReference,meta:{...row.meta,id:groupId},expected:row.expected}});
  }sequences.set(g.date,seq);
 }
 const ordered=[...c.entries,...staged].sort((a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no);
 const after=replayCustody(c.instruments,ordered,{...c,allowRightsPreview:true});
 for(const l of legs){
  const s=after.positions.find(p=>p.instrumentId===i&&p.depositId===l.depositId),z=after.positions.find(p=>p.instrumentId===r&&p.depositId===l.depositId),old=before.positions.find(p=>p.instrumentId===i&&p.depositId===l.depositId);
  if(s?.qty!==l.shareQuantityAfter||s?.cost!==l.shareCostAfter||z?.qty!==l.rightsQuantityAfter||z?.cost!==l.rightsCostAfter||z?.realized!==l.economicResultBeforeTax||s?.realized!==old.realized)fail('Replay dei diritti incoerente.');
 }
 const signed=v=>v.startsWith('-')?-amount(v.slice(1)):amount(v);
 const changes=new Map();
 for(const x of cash.values()){const q=changes.get(x.accountId)??{gross:0n,net:0n};q.gross+=x.gross;q.net+=x.net;changes.set(x.accountId,q);}
 for(const accountId of new Set([...before.accountFlows.map(x=>x.id),...after.accountFlows.map(x=>x.id),...changes.keys()])){
  const a=before.accountFlows.find(x=>x.id===accountId),z=after.accountFlows.find(x=>x.id===accountId),d=changes.get(accountId)??{gross:0n,net:0n};
  if(signed(z?.gross??'0')!==signed(a?.gross??'0')+d.gross||(a?.net===null?z?.net!==null:signed(z?.net??'0')!==signed(a?.net??'0')+d.net))fail('Replay monetario incoerente.');
 }
 if(before.unassigned!==after.unassigned||revision(before.issues)!==revision(after.issues))fail('Copertura custodia incoerente.');
 return {after,staged,ordered};
}
function verifyCash(db,c,replay,cash){
 if(cash.size>132)fail('Troppi controlli monetari: riconciliazione separata necessaria.');
 const checks=[],signed=v=>v.startsWith('-')?-amount(v.slice(1)):amount(v);
 for(const x of cash.values()){
  const beforeEntries=c.entries.filter(e=>e.movement.operation_date<=x.date),afterEntries=replay.ordered.filter(e=>e.movement.operation_date<=x.date);
  const a=replayCustody(c.instruments,beforeEntries,c),z=replayCustody(c.instruments,afterEntries,{...c,allowRightsPreview:true});
  const old=balances(db,x.date,beforeEntries.map(e=>e.movement),a.calculations).accounts.find(v=>v.id===x.accountId),next=balances(db,x.date,afterEntries.map(e=>e.movement),z.calculations).accounts.find(v=>v.id===x.accountId);
  const paid=replay.staged.filter(e=>e.movement.account_id===x.accountId&&e.movement.settlement_date===x.date).map(e=>signed(e.rights.expected.net));
  const duplicate=c.entries.some(e=>{const m=e.movement;if(m.instrument_id!=null||m.account_id!==x.accountId||m.settlement_date!==x.date||!['Versamento','Prelievo'].includes(m.operation)||m.amount_eur==null)return false;const n=amount(m.amount_eur)*(m.operation==='Prelievo'?-1n:1n);return paid.includes(n)||n===x.net||n===paid.filter(v=>(v>0n)===(n>0n)).reduce((a,b)=>a+b,0n);});
  const cumulative=[...cash.values()].filter(v=>v.accountId===x.accountId&&v.date<=x.date).reduce((a,b)=>a+b.net,0n);
  const verified=!!(old?.openingDate&&old.openingDate<x.date&&old.partial!=null&&next?.partial!=null&&next.value!=null&&signed(next.partial)===signed(old.partial)+cumulative&&!duplicate);
  checks.push({accountId:x.accountId,date:x.date,before:old?.partial??null,after:next?.partial??null,verified,duplicate});
 }
 return checks.sort((a,b)=>a.date.localeCompare(b.date)||a.accountId-b.accountId);
}
function preview(db,b,now=new Date().toISOString()){
 db.exec('BEGIN');try{const p=plan(db,b,now);db.exec('COMMIT');return p.response;}catch(e){db.exec('ROLLBACK');throw e;}
}
function commit(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,b,now);if(!p.payload||typeof approval!=='string'||approval!==p.response.approval)fail('Evidenza e conferma corrispondente all’anteprima obbligatorie.');
  const recordedAt=new Date(now).toISOString(),payload={...p.payload,recordedAt};
  const fields=Object.keys(p.staged[0].movement),insert=db.prepare('INSERT INTO movements('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')'),map=db.prepare('INSERT INTO movement_custody VALUES(?,?,?,?,?)');
  for(const e of p.staged){insert.run(...fields.map(k=>e.movement[k]));if(revision(db.prepare('SELECT * FROM movements WHERE id=?').get(e.movement.id))!==e.revision)fail('Revisione incoerente.');map.run(e.movement.id,e.mapping.deposit_id,e.revision,payload.source,recordedAt);}
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(recordedAt,payload.actor,RIGHTS,String(payload.manifest[0].id),'create',JSON.stringify({payload,digest:revision(payload)}));
  const c=context(db),after=replayCustody(c.instruments,c.entries,c);
  if(revision(after)!==revision(p.after)||db.prepare('PRAGMA foreign_key_check').get())fail('Replay dopo scrittura incoerente.');
  const asOf=payload.fiscalReconciliation?.asOf??p.staged.map(e=>e.movement.settlement_date).sort().at(-1),projected=require('./custody-fiscal').project(db,asOf),ids=new Set(payload.manifest.map(l=>l.id)),rows=projected.rows.filter(x=>ids.has(x.movementId));
  fiscal.verifyProjection(rows,c.entries.filter(e=>ids.has(e.movement.id)));
  if(payload.fiscalReconciliation){const proof=payload.fiscalReconciliation,affected=rows.map(fiscal.fiscalSignature).sort((a,b)=>a[0]-b[0]),existing=projected.rows.filter(r=>!ids.has(r.movementId)).map(fiscal.fiscalSignature).sort((a,b)=>a[0]-b[0]),pools=projected.certificates.filter(x=>proof.pools.some(p=>p[0]===x.relationshipId)).map(x=>[x.relationshipId,x.status,x.losses]);if(revision([affected,existing,pools])!==revision([proof.affected,proof.existing,proof.pools]))fail('Zainetto fiscale cambiato: registrazione annullata.');}
  db.exec('COMMIT');return {ok:true,status:'staged',id:payload.manifest[0].id,event:payload,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={preview,commit};
