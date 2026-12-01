'use strict';
// Local read-only preflight for a narrowly documented return of capital.
// Accounting classification only; no automatic tax eligibility or persistence.
const {context}=require('./custody-accounting');
const {replayCustody,revision,CAPITAL}=require('./custody-ledger');
const {balances}=require('./liquidity');
const {date}=require('./market-store');
const fiscal=require('./custody-capital-fiscal');
const S=10n**18n;
function fail(message){const e=Error(message);e.status=409;throw e;}
function amount(v,cash=false){if(typeof v!=='string'||!(cash?/^\d{1,35}(?:\.\d{1,2})?$/:/^\d{1,35}(?:\.\d{1,18})?$/).test(v))fail('Decimale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){const sign=v<0n?'-':'';if(v<0n)v=-v;const f=(v%S).toString().padStart(18,'0').replace(/0+$/,'');return sign+(v/S).toString()+(f?'.'+f:'');}
function key(v){if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function text(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Evidenza documentale non valida.');return v.trim();}
function shape(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function plan(db,b,now){
 shape(b,['revision','instrumentId','date','source','reference','confirmQuantityUnchanged','confirmCapitalReduction','deposits','fiscalEvidence','actor','reason','confirmNotPreviouslyRecorded','settlementDate','confirmSettlement','confirmPending']);
 const c=context(db);if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.');
 const instrumentId=key(b.instrumentId),i=c.instruments.find(x=>x.id===instrumentId),source=text(b.source),reference=text(b.reference);
 if(!i||i.quotation!=='Unità'||i.currency!=='EUR'||!i.isin_held)fail('Strumento unitario EUR con ISIN obbligatorio.');
 if(b.confirmQuantityUnchanged!==true||b.confirmCapitalReduction!==true)fail('Conferme documentali obbligatorie.');
 let day;try{day=date(b.date);}catch{fail('Data non valida.');}
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 if(day>today)fail('Evento futuro non supportato.');
 const pending=b.confirmPending===true;if(b.confirmPending!=null&&typeof b.confirmPending!=='boolean'||pending&&(b.settlementDate!=null||b.confirmSettlement!=null))fail('Stato del credito non valido.');
 let settled;try{settled=pending?null:date(b.settlementDate??day);}catch{fail('Data accredito non valida.');}
 if(!pending&&(settled<day||settled>today))fail('Accredito precedente all’evento o non ancora avvenuto.');
 if(!pending&&settled!==day&&(b.confirmSettlement!==true||settled.slice(0,4)!==day.slice(0,4)))fail('Accredito differito: data effettiva documentata nello stesso anno obbligatoria.');
 if(b.confirmSettlement!=null&&typeof b.confirmSettlement!=='boolean')fail('Conferma accredito non valida.');
 if(c.entries.some(e=>e.capital?.instrumentId===instrumentId&&e.capital.reference===reference))fail('Evento già registrato.');
 const involved=c.entries.filter(e=>e.movement.instrument_id===instrumentId);
 if(involved.some(e=>!e.mapping))fail('Storico di custodia incompleto.');
 if(involved.some(e=>e.movement.operation_date>=day))fail('Movimenti contestuali o successivi: riconciliazione separata obbligatoria.');
 if(involved.some(e=>['Acquisto','Vendita','Rimborso','Rimborso parziale capitale'].includes(e.movement.operation)&&(!e.movement.settlement_date||e.movement.settlement_date>day)))fail('Regolamenti pendenti o ignoti.');
 const before=replayCustody(c.instruments,c.entries,c);
 if(before.transit.some(t=>t.instrumentId===instrumentId))fail('Titoli in transito.');
 const positions=before.positions.filter(p=>p.instrumentId===instrumentId&&amount(p.qty)>0n).sort((a,b)=>a.depositId-b.depositId);
 if(!positions.length)fail('Nessuna posizione aperta.');
 if(!Array.isArray(b.deposits)||b.deposits.length!==positions.length)fail('Documentare tutti i depositi aperti.');
 const evidence=new Map();
 for(const x of b.deposits){shape(x,['depositId','accountId','gross','tax','net','costAfter','documentRef','creditRef','claimRef']);const id=key(x.depositId);if(evidence.has(id))fail('Deposito duplicato.');evidence.set(id,x);}
 const legs=positions.map(p=>{
  const dep=c.deposits.find(x=>x.id===p.depositId),rel=c.relationships.find(x=>x.id===dep?.fiscal_relationship_id),ev=evidence.get(p.depositId);
  if(!dep||rel?.regime!=='amministrato'||!ev)fail('Deposito e rapporto amministrato documentati obbligatori.');
  const accountId=key(ev.accountId),account=c.accounts.find(x=>x.id===accountId),link=c.accountLinks.find(x=>x.account_id===accountId);
  if(!account||account.currency!=='EUR'||link?.intermediary_id!==dep.intermediary_id||link?.fiscal_relationship_id!==rel.id)fail('Conto monetario EUR del medesimo rapporto obbligatorio.');
  const gross=amount(ev.gross,true),tax=amount(ev.tax,true),net=amount(ev.net,true),cost=amount(p.cost),costAfter=amount(ev.costAfter);
  if(gross<=0n||gross>cost||cost-gross!==costAfter)fail('Riduzione del costo non quadrata o eccedente.');
  if(tax>gross||net!==gross-tax)fail('Accredito netto non quadrato.');
  if(pending&&(tax!==0n||ev.creditRef!=null)||!pending&&ev.claimRef!=null)fail('Credito pendente: importo documentato senza ritenute effettive o riferimento di accredito.');
  return {depositId:dep.id,accountId,documentRef:text(ev.documentRef),...(pending?{claimRef:text(ev.claimRef),creditRef:null}:{creditRef:text(ev.creditRef)}),quantity:p.qty,sourceCost:p.cost,costAfter:fmt(costAfter),reduction:fmt(gross),gross:fmt(gross),tax:fmt(tax),net:fmt(net)};
 });
 if(c.entries.length+legs.length>2000)fail('Limite registro raggiunto.');
 const last=db.prepare('SELECT coalesce(max(id),0) n FROM movements').get().n,seq=db.prepare('SELECT coalesce(max(sequence_no),0) n FROM movements WHERE operation_date=?').get(day).n;
 key(last+legs.length);key(seq+legs.length);
 const event={instrumentId,isin:i.isin_held,historyDigest:revision(involved),date:day,...(pending?{lifecycle:1,status:'pending',settlementDate:null,confirmPending:true}:settled!==day?{settlementDate:settled,confirmSettlement:true}:{}),source,reference,confirmQuantityUnchanged:true,confirmCapitalReduction:true,legs:legs.map((l,j)=>({...l,id:last+j+1}))};
 const fields=db.prepare('PRAGMA table_info(movements)').all().map(x=>x.name);
 const staged=event.legs.map((leg,j)=>{const raw={id:leg.id,operation_date:day,sequence_no:seq+j+1,settlement_date:settled,instrument_id:instrumentId,account_id:leg.accountId,operation:'Rimborso parziale capitale',amount_eur:leg.gross,actual_tax_eur:pending?null:leg.tax};const movement=Object.fromEntries(fields.map(x=>[x,raw[x]??null])),rev=revision(movement);return {movement,revision:rev,mapping:{movement_id:movement.id,deposit_id:leg.depositId,movement_revision:rev,source},capital:event};});
 const ordered=[...c.entries,...staged].sort((a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no);
 const after=replayCustody(c.instruments,ordered,{...c,allowCapitalPreview:true});
 const totals=legs.reduce((a,l)=>({gross:a.gross+amount(l.gross),tax:a.tax+amount(l.tax),net:a.net+amount(l.net)}),{gross:0n,tax:0n,net:0n});
 const totalCost=r=>r.aggregate.reduce((sum,p)=>sum+amount(p.cost),0n);
 if(totalCost(before)-totalCost(after)!==totals.gross||before.unassigned!==after.unassigned||revision(before.issues)!==revision(after.issues))fail('Replay patrimoniale incoerente.');
 for(const l of legs){const p=after.positions.find(x=>x.instrumentId===instrumentId&&x.depositId===l.depositId);if(p?.qty!==l.quantity||p?.cost!==l.costAfter)fail('Replay del deposito incoerente.');}
 const credits=new Map();for(const l of legs){const a=credits.get(l.accountId)??{gross:0n,net:0n};if(!pending){a.gross+=amount(l.gross);a.net+=amount(l.net);}credits.set(l.accountId,a);}
 const ids=new Set([...before.accountFlows.map(x=>x.id),...after.accountFlows.map(x=>x.id),...credits.keys()]);
 function signed(v){if(v==null)return null;return v.startsWith('-')?-amount(v.slice(1)):amount(v);}
 for(const id of ids){const a=before.accountFlows.find(x=>x.id===id),z=after.accountFlows.find(x=>x.id===id),d=credits.get(id)??{gross:0n,net:0n};if(signed(z?.gross??'0')!==signed(a?.gross??'0')+d.gross||((a&&a.net===null)?z?.net!==null:signed(z?.net??'0')!==signed(a?.net??'0')+d.net))fail('Replay monetario incoerente.');}
 const tax=fiscal.review(event,c,b.fiscalEvidence,staged,after);
 const performanceReview={status:pending?'pending_settlement':'scope_reviewed',portfolioExternalCash:'0',securityGross:pending?'0':fmt(totals.gross),securityNet:pending?null:fmt(totals.net),twrCheckpointRequired:true,certified:false};
 const cashDay=settled??day,cashBefore=balances(db,cashDay,c.entries.map(e=>e.movement),before.calculations),cashAfter=balances(db,cashDay,ordered.map(e=>e.movement),after.calculations);
 const duplicateCredit=!pending&&c.entries.some(e=>{const m=e.movement,d=credits.get(m.account_id);return d&&m.operation==='Versamento'&&m.instrument_id==null&&m.settlement_date===settled&&m.amount_eur!=null&&(signed(m.amount_eur)===d.net||legs.some(l=>l.accountId===m.account_id&&signed(m.amount_eur)===amount(l.net)));});
 const priorRef=c.entries.some(e=>e.capital&&e.capital.legs.some(x=>legs.some(l=>l.accountId===x.accountId&&(pending?x.claimRef===l.claimRef:(e.capital.settlementDate??e.capital.date)===settled&&l.creditRef===x.creditRef))));
 const cashChecks=[...credits].map(([accountId,d])=>{const a=cashBefore.accounts.find(x=>x.id===accountId),z=cashAfter.accounts.find(x=>x.id===accountId);const verified=!!(a?.openingDate&&a.openingDate<cashDay&&a.partial!=null&&z?.partial!=null&&z.value!=null&&signed(z.partial)===signed(a.partial)+d.net);return {accountId,before:a?.partial??null,after:z?.partial??null,verified};});
 const temporalReady=pending||settled===day||revision(balances(db,day,c.entries.map(e=>e.movement),before.calculations))===revision(balances(db,day,ordered.map(e=>e.movement),after.calculations));
 const cashReady=cashChecks.every(x=>x.verified)&&!duplicateCredit&&!priorRef&&temporalReady;
 if(b.confirmNotPreviouslyRecorded===true&&tax.ready&&!cashReady)fail('Accredito duplicato o saldo monetario non riconciliato.');
 const payload=tax.ready&&cashReady&&b.confirmNotPreviouslyRecorded===true&&b.actor&&b.reason?{...event,confirmNotPreviouslyRecorded:true,actor:text(b.actor),reason:text(b.reason),fiscalEvidence:tax.rows,legs:event.legs.map(l=>({...l,revision:staged.find(e=>e.movement.id===l.id).revision}))}:null;
 const approval=payload?revision([c.revision,payload,cashChecks]):null;
 const response={status:'preview_only',schema:3,approval,cashChecks,cashReady,duplicateCredit:duplicateCredit||priorRef,revision:c.revision,instrumentId,date:day,settlementDate:settled,...(pending?{creditStatus:'pending',pendingClaims:legs.map(l=>({depositId:l.depositId,accountId:l.accountId,amount:l.gross,claimRef:l.claimRef}))}:{}),temporalReady,source,reference,legs,historyDigest:revision(involved),gross:fmt(totals.gross),taxRecorded:pending?null:fmt(totals.tax),net:pending?null:fmt(totals.net),costBefore:fmt(totalCost(before)),costAfter:fmt(totalCost(after)),accountCredits:(pending?[]:[...credits]).map(([accountId,v])=>({accountId,gross:fmt(v.gross),net:fmt(v.net)})),positionsAfter:after.positions.filter(x=>x.instrumentId===instrumentId),replayVerified:true,taxStatus:tax.status,fiscal:tax,performanceStatus:performanceReview.status,performanceReview,writeSupported:!!payload,certified:false,productionReady:false};
 return {response,payload,staged,after};
}
function preview(db,b,now=new Date().toISOString()){
 if(b?.kind==='receive')return require('./custody-capital-lifecycle').preview(db,b,now);
 db.exec('BEGIN');try{const p=plan(db,b,now);db.exec('COMMIT');return p.response;}catch(e){db.exec('ROLLBACK');throw e;}
}
function commit(db,b,approval,now=new Date().toISOString()){
 if(b?.kind==='receive')return require('./custody-capital-lifecycle').commit(db,b,approval,now);
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,b,now);if(!p.payload||typeof approval!=='string'||approval!==p.response.approval)fail('Evidenza e conferma corrispondente all’anteprima obbligatorie.');
  const recordedAt=new Date(now).toISOString(),payload={...p.payload,recordedAt};
  const fields=Object.keys(p.staged[0].movement),insert=db.prepare('INSERT INTO movements('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')'),map=db.prepare('INSERT INTO movement_custody VALUES(?,?,?,?,?)');
  for(const e of p.staged){insert.run(...fields.map(k=>e.movement[k]));if(revision(db.prepare('SELECT * FROM movements WHERE id=?').get(e.movement.id))!==e.revision)fail('Revisione incoerente.');map.run(e.movement.id,e.mapping.deposit_id,e.revision,payload.source,recordedAt);}
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(recordedAt,payload.actor,CAPITAL,String(payload.legs[0].id),payload.status==='pending'?'open':'create',JSON.stringify({payload,digest:revision(payload)}));
  const c=context(db),after=replayCustody(c.instruments,c.entries,c);
  if(revision(after)!==revision(p.after)||db.prepare('PRAGMA foreign_key_check').get())fail('Replay dopo scrittura incoerente.');
  // Check downstream fiscal projection before acknowledging the transaction.
  const projected=require('./custody-fiscal').project(db,payload.settlementDate??payload.date),ids=new Set(payload.legs.map(l=>l.id));
  const rows=projected.rows.filter(x=>ids.has(x.movementId));
  if(rows.length!==ids.size||rows.some(x=>payload.status==='pending'?x.effective!==null||x.status!=='pending'||x.cashDateConfirmed!==false:x.netEffective!==payload.legs.find(l=>l.id===x.movementId)?.net||x.effective!=='0'||x.status==='pending'||x.status==='reconcile'))fail('Proiezione fiscale dopo scrittura incoerente.');
  db.exec('COMMIT');return {ok:true,status:'staged',id:payload.legs[0].id,event:payload,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={preview,commit};


