'use strict';
// Exact rational entitlement, documented whole-unit reverse split and cash-in-lieu.
// No tax classification, no price inference, and no writes.
const {context}=require('./custody-accounting');
const {replayCustody,revision,FRACTION}=require('./custody-ledger');
const fiscal=require('./custody-fraction-fiscal'),{balances}=require('./liquidity');
const {date}=require('./market-store'),settlement=require('./custody-corporate-settlement');
const S=10n**18n;
function fail(s){const e=Error(s);e.status=409;throw e;}
function amount(v,cash=false){if(typeof v!=='string'||!(cash?/^\d{1,35}(?:\.\d{1,2})?$/:/^\d{1,35}(?:\.\d{1,18})?$/).test(v))fail('Decimale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){const n=v<0n?-v:v,b=(n%S).toString().padStart(18,'0').replace(/0+$/,'');return (v<0n?'-':'')+n/S+(b?'.'+b:'');}
function key(v,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(v)||v<1||v>max)fail('Identificativo o rapporto non valido.');return v;}
function text(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Evidenza documentale non valida.');return v.trim();}
function shape(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function civil(v){try{return date(v);}catch{fail('Data non valida.');}}
function gcd(a,b){while(b){[a,b]=[b,a%b];}return a;}
function plan(db,b,now){
 shape(b,['revision','instrumentId','date','numerator','denominator','source','reference','confirmSameIdentity','confirmWholeUnits','deposits','fiscalEvidence','actor','reason','confirmNotPreviouslyRecorded','confirmSettlement']);
 const c=context(db);if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.');
 const instrumentId=key(b.instrumentId),i=c.instruments.find(x=>x.id===instrumentId),numerator=key(b.numerator,1e9),denominator=key(b.denominator,1e9);
 if(numerator>=denominator)fail('Rapporto di raggruppamento richiesto.');
 if(!i||i.instrument_type!=='Azione'||i.quotation!=='Unità'||i.currency!=='EUR'||!i.isin_held)fail('Azione unitaria EUR con ISIN obbligatoria.');
 if(b.confirmSameIdentity!==true||b.confirmWholeUnits!==true)fail('Conferme documentali di identità e unità intere obbligatorie.');
 const day=civil(b.date),today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)),source=text(b.source),reference=text(b.reference);
 if(day>today)fail('Evento futuro non supportato.');
 if(c.entries.some(e=>e.fraction?.instrumentId===instrumentId&&e.fraction.reference===reference))fail('Evento già registrato.');
 const involved=c.entries.filter(e=>e.movement.instrument_id===instrumentId);
 if(involved.some(e=>!e.mapping))fail('Storico di custodia incompleto.');
 if(involved.some(e=>e.movement.operation_date>=day))fail('Movimenti contestuali o successivi: riconciliazione separata obbligatoria.');
 if(involved.some(e=>(['Acquisto','Vendita','Rimborso','Rimborso parziale capitale','Frazionamento con liquidazione frazione','Concambio con conguaglio uscita'].includes(e.movement.operation))&&(!e.movement.settlement_date||e.movement.settlement_date>day)))fail('Regolamenti pendenti o ignoti.');
 const before=replayCustody(c.instruments,c.entries,c);
 if(before.transit.some(t=>t.instrumentId===instrumentId))fail('Titoli in transito.');
 const positions=before.positions.filter(p=>p.instrumentId===instrumentId&&amount(p.qty)>0n).sort((a,b)=>a.depositId-b.depositId);
 if(!positions.length)fail('Nessuna posizione aperta.');
 if(!Array.isArray(b.deposits)||b.deposits.length!==positions.length)fail('Documentare tutti i depositi aperti.');
 if(c.entries.length+positions.length>2000)fail('Limite registro raggiunto.');
 const evidence=new Map();for(const x of b.deposits){shape(x,['depositId','quantityAfter','fractionNumerator','fractionDenominator','removedCost','costAfter','documentRef','cash']);const id=key(x.depositId);if(evidence.has(id))fail('Deposito duplicato.');evidence.set(id,x);}
 const last=db.prepare('SELECT coalesce(max(id),0) n FROM movements').get().n,seq=db.prepare('SELECT coalesce(max(sequence_no),0) n FROM movements WHERE operation_date=?').get(day).n;
 key(last+positions.length);key(seq+positions.length);
 const legs=positions.map((p,j)=>{
  const dep=c.deposits.find(x=>x.id===p.depositId),rel=c.relationships.find(x=>x.id===dep?.fiscal_relationship_id),ev=evidence.get(p.depositId);
  if(!dep||rel?.regime!=='amministrato'||!ev)fail('Deposito e rapporto amministrato documentati obbligatori.');
  const q=amount(p.qty),cost=amount(p.cost);if(q%S)fail('Posizioni iniziali frazionarie non supportate.');
  const u=q/S*BigInt(numerator),den=BigInt(denominator),whole=u/den*S,rem=u%den,g=gcd(rem,den),fractionNumerator=rem/g,fractionDenominator=den/g,basis=(cost*rem+u/2n)/u;
  if(amount(ev.quantityAfter)!==whole||!Number.isSafeInteger(ev.fractionNumerator)||!Number.isSafeInteger(ev.fractionDenominator)||BigInt(ev.fractionNumerator)!==fractionNumerator||BigInt(ev.fractionDenominator)!==fractionDenominator)fail('Quantità ricevuta o frazione documentata non quadrata; usare rapporto ridotto.');
  if(amount(ev.removedCost)!==basis||amount(ev.costAfter)!==cost-basis)fail('Ripartizione del costo non quadrata.');
  let cash=null;
  if(rem===0n){if(ev.cash!=null)fail('Accredito non ammesso senza frazione.');}
  else{
   shape(ev.cash,['accountId','settlementDate','proceeds','fees','tax','net','creditRef']);
   const cashDate=settlement.validate(day,ev.cash.settlementDate,b.confirmSettlement,today);
   const accountId=key(ev.cash.accountId),account=c.accounts.find(x=>x.id===accountId),link=c.accountLinks.find(x=>x.account_id===accountId);
   if(!account||account.currency!=='EUR'||link?.intermediary_id!==dep.intermediary_id||link?.fiscal_relationship_id!==rel.id)fail('Conto monetario EUR del medesimo rapporto obbligatorio.');
   const proceeds=amount(ev.cash.proceeds,true),fees=amount(ev.cash.fees,true),tax=amount(ev.cash.tax,true),net=amount(ev.cash.net,true);
   if(proceeds<=0n||fees>proceeds||tax>proceeds-fees||net!==proceeds-fees-tax)fail('Accredito netto non quadrato.');
   cash={accountId,settlementDate:cashDate,proceeds:fmt(proceeds),fees:fmt(fees),gross:fmt(proceeds-fees),tax:fmt(tax),net:fmt(net),creditRef:text(ev.cash.creditRef)};
  }
  return {id:last+j+1,depositId:dep.id,quantityBefore:p.qty,quantityAfter:fmt(whole),fractionNumerator:Number(fractionNumerator),fractionDenominator:Number(fractionDenominator),sourceCost:p.cost,removedCost:fmt(basis),costAfter:fmt(cost-basis),cash,economicResult:fmt(cash?amount(cash.gross)-basis:0n),documentRef:text(ev.documentRef)};
 });
 if(!legs.some(l=>l.cash))fail('Nessuna frazione da liquidare: utilizzare il raggruppamento ordinario.');
 const timing=settlement.fromLegs(day,legs,b.confirmSettlement,today),settled=timing.settlementDate??day;
 const event={...timing,instrumentId,isin:i.isin_held,historyDigest:revision(involved),date:day,numerator,denominator,source,reference,confirmSameIdentity:true,confirmWholeUnits:true,legs};
 const fields=db.prepare('PRAGMA table_info(movements)').all().map(x=>x.name);
 const staged=legs.map((l,j)=>{const raw={id:l.id,operation_date:day,sequence_no:seq+j+1,settlement_date:l.cash?.settlementDate??day,instrument_id:instrumentId,account_id:l.cash?.accountId??null,operation:'Frazionamento con liquidazione frazione',quantity:l.quantityAfter,amount_eur:l.cash?.gross??null,actual_tax_eur:l.cash?.tax??null};const movement=Object.fromEntries(fields.map(x=>[x,raw[x]??null])),rev=revision(movement);return {movement,revision:rev,mapping:{movement_id:l.id,deposit_id:l.depositId,movement_revision:rev,source},fraction:event};});
 const ordered=[...c.entries,...staged].sort((a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no);
 const after=replayCustody(c.instruments,ordered,{...c,allowFractionPreview:true});
 const total=legs.reduce((a,l)=>({removed:a.removed+amount(l.removedCost),gross:a.gross+amount(l.cash?.gross??'0'),tax:a.tax+amount(l.cash?.tax??'0'),net:a.net+amount(l.cash?.net??'0')}),{removed:0n,gross:0n,tax:0n,net:0n});
 const totalCost=r=>r.aggregate.reduce((sum,p)=>sum+amount(p.cost),0n);
 if(totalCost(before)-totalCost(after)!==total.removed||before.unassigned!==after.unassigned||revision(before.issues)!==revision(after.issues))fail('Replay patrimoniale incoerente.');
 for(const l of legs){const p=after.positions.find(x=>x.instrumentId===instrumentId&&x.depositId===l.depositId);if(p?.qty!==l.quantityAfter||p?.cost!==l.costAfter)fail('Replay deposito incoerente.');}
 const credits=new Map();for(const l of legs){if(!l.cash)continue;const a=credits.get(l.cash.accountId)??{gross:0n,net:0n};a.gross+=amount(l.cash.gross);a.net+=amount(l.cash.net);credits.set(l.cash.accountId,a);}
 const signed=v=>v.startsWith('-')?-amount(v.slice(1)):amount(v);
 for(const id of new Set([...before.accountFlows.map(x=>x.id),...after.accountFlows.map(x=>x.id),...credits.keys()])){
  const a=before.accountFlows.find(x=>x.id===id),z=after.accountFlows.find(x=>x.id===id),d=credits.get(id)??{gross:0n,net:0n};
  if(signed(z?.gross??'0')!==signed(a?.gross??'0')+d.gross||(a?.net===null?z?.net!==null:signed(z?.net??'0')!==signed(a?.net??'0')+d.net))fail('Replay monetario incoerente.');
 }
 const tax=fiscal.review(db,event,c,b.fiscalEvidence,staged,ordered,today);
 const a=balances(db,settled,c.entries.map(e=>e.movement),before.calculations),z=balances(db,settled,ordered.map(e=>e.movement),after.calculations);
 const duplicate=c.entries.some(e=>{const m=e.movement,d=credits.get(m.account_id);return d&&m.operation==='Versamento'&&m.instrument_id==null&&m.settlement_date===settled&&m.amount_eur!=null&&(signed(m.amount_eur)===d.net||legs.some(l=>l.cash?.accountId===m.account_id&&signed(m.amount_eur)===amount(l.cash.net)));});
 const priorRef=c.entries.some(e=>[e.boot,e.fraction,e.capital].some(t=>t&&settlement.credits(t).some(x=>x.date===settled&&legs.some(l=>l.cash&&l.cash.accountId===x.accountId&&l.cash.creditRef===x.creditRef))));
 const cashChecks=[...credits].map(([accountId,d])=>{const old=a.accounts.find(x=>x.id===accountId),next=z.accounts.find(x=>x.id===accountId);return {accountId,before:old?.partial??null,after:next?.partial??null,verified:!!(old?.openingDate&&old.openingDate<settled&&old.partial!=null&&next?.partial!=null&&next.value!=null&&signed(next.partial)===signed(old.partial)+d.net)};});
 const refKeys=legs.filter(l=>l.cash).map(l=>JSON.stringify([l.cash.accountId,l.cash.creditRef]));
 const temporalReady=settled===day||revision(balances(db,day,c.entries.map(e=>e.movement),before.calculations))===revision(balances(db,day,ordered.map(e=>e.movement),after.calculations));
 const cashReady=temporalReady&&cashChecks.every(x=>x.verified)&&!duplicate&&!priorRef&&new Set(refKeys).size===refKeys.length;
 if(b.confirmNotPreviouslyRecorded===true&&tax.ready&&!cashReady)fail('Accredito duplicato o saldo monetario non riconciliato.');
 const payload=tax.ready&&cashReady&&b.confirmNotPreviouslyRecorded===true&&b.actor&&b.reason?{...event,confirmNotPreviouslyRecorded:true,actor:text(b.actor),reason:text(b.reason),fiscalEvidence:tax.rows,fiscalReconciliation:tax.reconciliation,cashChecks,legs:event.legs.map(l=>({...l,revision:staged.find(e=>e.movement.id===l.id).revision}))}:null;
 const approval=payload?revision([c.revision,payload]):null;
 const performanceReview={status:'scope_reviewed',portfolioExternalCash:'0',securityGross:fmt(total.gross),securityNet:fmt(total.net),referenceContinuity:false,twrCheckpointRequired:true,certified:false};
 const response={status:'preview_only',schema:3,approval,cashChecks,cashReady,temporalReady,duplicateCredit:duplicate||priorRef,revision:c.revision,historyDigest:revision(involved),...event,removedCost:fmt(total.removed),gross:fmt(total.gross),taxRecorded:fmt(total.tax),net:fmt(total.net),positionsAfter:after.positions.filter(x=>x.instrumentId===instrumentId),accountCredits:[...credits].map(([accountId,v])=>({accountId,gross:fmt(v.gross),net:fmt(v.net)})),replayVerified:true,accountFlowsVerified:true,cashReconciled:cashReady,taxStatus:tax.status,fiscal:tax,performanceStatus:performanceReview.status,performanceReview,writeSupported:!!payload,certified:false,productionReady:false};
 return {response,payload,staged,after};
}
function preview(db,b,now=new Date().toISOString()){db.exec('BEGIN');try{const p=plan(db,b,now);db.exec('COMMIT');return p.response;}catch(e){db.exec('ROLLBACK');throw e;}}
function commit(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,b,now);if(!p.payload||typeof approval!=='string'||approval!==p.response.approval)fail('Evidenza e conferma corrispondente all’anteprima obbligatorie.');
  const recordedAt=new Date(now).toISOString(),payload={...p.payload,recordedAt};
  const fields=Object.keys(p.staged[0].movement),insert=db.prepare('INSERT INTO movements('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')'),map=db.prepare('INSERT INTO movement_custody VALUES(?,?,?,?,?)');
  for(const e of p.staged){insert.run(...fields.map(k=>e.movement[k]));if(revision(db.prepare('SELECT * FROM movements WHERE id=?').get(e.movement.id))!==e.revision)fail('Revisione incoerente.');map.run(e.movement.id,e.mapping.deposit_id,e.revision,payload.source,recordedAt);}
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(recordedAt,payload.actor,FRACTION,String(payload.legs[0].id),'create',JSON.stringify({payload,digest:revision(payload)}));
  const c=context(db),after=replayCustody(c.instruments,c.entries,c);
  if(revision(after)!==revision(p.after)||db.prepare('PRAGMA foreign_key_check').get())fail('Replay dopo scrittura incoerente.');
  const ids=new Set(payload.legs.map(l=>l.id));fiscal.verifyCommit(require('./custody-fiscal').project(db,payload.fiscalReconciliation.asOf),c.entries.filter(e=>ids.has(e.movement.id)),payload.fiscalReconciliation);
  db.exec('COMMIT');return {ok:true,status:'staged',id:payload.legs[0].id,event:payload,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={preview,commit};
