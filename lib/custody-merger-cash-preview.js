'use strict';
// 9.R.3d.7a–7c: document a mixed cash/share merger without tax inference or writes.
const {context}=require('./custody-accounting');
const {replayCustody,revision}=require('./custody-ledger');
const {date}=require('./market-store');
const S=10n**18n;
function fail(message){const e=Error(message);e.status=409;throw e;}
function amount(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Decimale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){if(v<0n)return '-'+fmt(-v);const f=(v%S).toString().padStart(18,'0').replace(/0+$/,'');return (v/S).toString()+(f?'.'+f:'');}
function key(v,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(v)||v<1||v>max)fail('Identificativo o rapporto non valido.');return v;}
function text(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Evidenza documentale non valida.');return v.trim();}
function shape(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function plan(db,b,now){
 shape(b,['revision','fromInstrumentId','toInstrumentId','date','numerator','denominator','source','reference','confirmDocumentedAllocation','deposits']);
 const c=context(db);if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.');
 const from=key(b.fromInstrumentId),to=key(b.toInstrumentId),n=key(b.numerator,1000000000),d=key(b.denominator,1000000000);
 if(from===to)fail('Strumenti distinti obbligatori.');
 const source=text(b.source),reference=text(b.reference);
 if(b.confirmDocumentedAllocation!==true)fail('Conferma documentale di ripartizione del costo obbligatoria.');
 let day;try{day=date(b.date);}catch{fail('Data non valida.');}
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 if(day>today)fail('Evento futuro non supportato.');
 const a=c.instruments.find(i=>i.id===from),z=c.instruments.find(i=>i.id===to);
 if(!a||!z||a.instrument_type!=='Azione'||z.instrument_type!=='Azione'||a.currency!=='EUR'||z.currency!=='EUR'||a.quotation!=='Unità'||z.quotation!=='Unità'||!a.currency||a.currency!==z.currency||!a.isin_held||!z.isin_held||a.isin_held===z.isin_held)fail('Azioni unitarie EUR con ISIN distinti obbligatorie.');
 if(c.entries.some(e=>e.merger?.fromInstrumentId===from&&e.merger.reference===reference))fail('Evento già registrato.');
 const involved=c.entries.filter(e=>[from,to].includes(e.movement.instrument_id));
 if(involved.some(e=>!e.mapping))fail('Storico di custodia incompleto.');
 // Date-only evidence cannot disambiguate intraday sequence or subsequent trades.
 if(involved.some(e=>e.movement.operation_date>=day))fail('Movimenti contestuali o successivi: riconciliazione separata obbligatoria.');
 if(involved.some(e=>['Acquisto','Vendita','Rimborso'].includes(e.movement.operation)&&(!e.movement.settlement_date||e.movement.settlement_date>day)))fail('Regolamenti pendenti o ignoti.');
 const r=replayCustody(c.instruments,c.entries,c);
 if(r.transit.some(t=>[from,to].includes(t.instrumentId)))fail('Titoli in transito.');
 const positions=r.positions.filter(p=>p.instrumentId===from&&amount(p.qty)>0n).sort((a,b)=>a.depositId-b.depositId);
 if(!positions.length)fail('Nessuna posizione aperta.');
 if(!Array.isArray(b.deposits)||b.deposits.length!==positions.length)fail('Documentare tutti i depositi aperti.');
 const evidence=new Map();
 for(const x of b.deposits){shape(x,['depositId','receivedQuantity','transferredCost','cashBasis','documentRef','cash']);const id=key(x.depositId);if(evidence.has(id))fail('Deposito duplicato.');evidence.set(id,x);}
 const legs=positions.map(p=>{
  const dep=c.deposits.find(x=>x.id===p.depositId),rel=c.relationships.find(x=>x.id===dep?.fiscal_relationship_id);
  if(!dep||rel?.regime!=='amministrato')fail('Rapporto amministrato documentato obbligatorio.');
  const ev=evidence.get(dep.id);if(!ev)fail('Deposito senza evidenza.');
  const qty=amount(p.qty),cost=amount(p.cost),scaled=qty*BigInt(n);
  if(scaled%BigInt(d))fail('Rapporto non rappresentabile esattamente entro 18 decimali.');
  const received=scaled/BigInt(d);
  const transferred=amount(ev.transferredCost),cashBasis=amount(ev.cashBasis);
  if(received<=0n||amount(ev.receivedQuantity)!==received||transferred+cashBasis!==cost)fail('Quantità ricevuta o ripartizione del costo divergente.');
  let cash=null;
  if(ev.cash==null){if(cashBasis!==0n)fail('Costo monetario senza conguaglio.');}
  else{
   shape(ev.cash,['accountId','settlementDate','proceeds','fees','tax','net','creditRef']);
   if(ev.cash.settlementDate!==day)fail('Regolamento differito non supportato.');
   const accountId=key(ev.cash.accountId),account=c.accounts.find(x=>x.id===accountId),link=c.accountLinks.find(x=>x.account_id===accountId);
   if(!account||account.currency!=='EUR'||link?.intermediary_id!==dep.intermediary_id||link?.fiscal_relationship_id!==rel.id)fail('Conto monetario EUR del medesimo rapporto obbligatorio.');
   const money=v=>{if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,2})?$/.test(v))fail('Importo monetario non valido.');return amount(v);};
   const proceeds=money(ev.cash.proceeds),fees=money(ev.cash.fees),tax=money(ev.cash.tax),net=money(ev.cash.net);
   if(proceeds<=0n||fees>proceeds||tax>proceeds-fees||net!==proceeds-fees-tax)fail('Conguaglio netto non quadrato.');
   cash={accountId,settlementDate:day,proceeds:fmt(proceeds),fees:fmt(fees),gross:fmt(proceeds-fees),tax:fmt(tax),net:fmt(net),creditRef:text(ev.cash.creditRef)};
  }
  const previous=r.positions.find(x=>x.instrumentId===to&&x.depositId===dep.id);
  return {depositId:dep.id,documentRef:text(ev.documentRef),sourceQuantity:fmt(qty),sourceCost:fmt(cost),receivedQuantity:fmt(received),transferredCost:fmt(transferred),cashBasis:fmt(cashBasis),cash,economicResult:fmt(cash?amount(cash.gross)-cashBasis:0n),targetQuantityBefore:fmt(amount(previous?.qty??'0')),targetCostBefore:fmt(amount(previous?.cost??'0')),targetQuantityAfter:fmt(amount(previous?.qty??'0')+received),targetCostAfter:fmt(amount(previous?.cost??'0')+transferred)};
 });
 if(!legs.some(l=>l.cash))fail('Nessun conguaglio: utilizzare il concambio ordinario.');
 const refs=legs.filter(l=>l.cash).map(l=>JSON.stringify([l.cash.accountId,l.cash.creditRef]));if(new Set(refs).size!==refs.length)fail('Riferimento accredito duplicato.');
 if(c.entries.length+legs.length*2>2000)fail('Limite registro raggiunto.');
 const last=db.prepare('SELECT coalesce(max(id),0) n FROM movements').get().n,seq=db.prepare('SELECT coalesce(max(sequence_no),0) n FROM movements WHERE operation_date=?').get(day).n;
 key(last+legs.length*2);key(seq+legs.length*2);
 const event={fromInstrumentId:from,toInstrumentId:to,fromIsin:a.isin_held,toIsin:z.isin_held,currency:a.currency,historyDigest:revision(involved),date:day,numerator:n,denominator:d,source,reference,confirmDocumentedAllocation:true,legs:legs.map((l,j)=>({...l,outId:last+2*j+1,inId:last+2*j+2}))};
 const fields=db.prepare('PRAGMA table_info(movements)').all().map(x=>x.name);
 const staged=event.legs.flatMap((leg,j)=>[true,false].map((out,k)=>{
  const raw={id:out?leg.outId:leg.inId,operation_date:day,sequence_no:seq+j*2+k+1,settlement_date:day,instrument_id:out?from:to,operation:out?'Concambio con conguaglio uscita':'Concambio con conguaglio entrata',quantity:out?leg.sourceQuantity:leg.receivedQuantity,account_id:out?leg.cash?.accountId??null:null,amount_eur:out?leg.cash?.gross??null:null,actual_tax_eur:out?leg.cash?.tax??null:null};
  const movement=Object.fromEntries(fields.map(x=>[x,raw[x]??null])),rev=revision(movement);
  return {movement,revision:rev,mapping:{movement_id:movement.id,deposit_id:leg.depositId,movement_revision:rev,source},boot:event};
 }));
 const ordered=[...c.entries,...staged].sort((a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no);
 const after=replayCustody(c.instruments,ordered,{...c,allowBootPreview:true});
 const credits=new Map();for(const l of legs){if(!l.cash)continue;const a=credits.get(l.cash.accountId)??{gross:0n,net:0n};a.gross+=amount(l.cash.gross);a.net+=amount(l.cash.net);credits.set(l.cash.accountId,a);}
 const signed=v=>v.startsWith('-')?-amount(v.slice(1)):amount(v);
 for(const id of new Set([...r.accountFlows.map(x=>x.id),...after.accountFlows.map(x=>x.id),...credits.keys()])){
  const a=r.accountFlows.find(x=>x.id===id),z=after.accountFlows.find(x=>x.id===id),d=credits.get(id)??{gross:0n,net:0n};
  if(signed(z?.gross??'0')!==signed(a?.gross??'0')+d.gross||(a?.net===null?z?.net!==null:signed(z?.net??'0')!==signed(a?.net??'0')+d.net))fail('Replay monetario incoerente.');
 }
 if(r.unassigned!==after.unassigned||revision(r.issues)!==revision(after.issues))fail('Copertura incoerente.');
 const totalCost=x=>x.aggregate.reduce((sum,p)=>sum+amount(p.cost),0n);
 if(totalCost(r)-totalCost(after)!==legs.reduce((s,l)=>s+amount(l.cashBasis),0n))fail('Costo complessivo incoerente.');
 for(const leg of legs){
  const origin=after.positions.find(x=>x.instrumentId===from&&x.depositId===leg.depositId),dest=after.positions.find(x=>x.instrumentId===to&&x.depositId===leg.depositId);
  if(origin?.qty!=='0'||origin?.cost!=='0'||dest?.qty!==leg.targetQuantityAfter||dest?.cost!==leg.targetCostAfter)fail('Replay per deposito incoerente.');
 }
 const totals=legs.reduce((a,l)=>({basis:a.basis+amount(l.cashBasis),gross:a.gross+amount(l.cash?.gross??'0'),tax:a.tax+amount(l.cash?.tax??'0'),net:a.net+amount(l.cash?.net??'0'),realized:a.realized+signed(l.economicResult)}),{basis:0n,gross:0n,tax:0n,net:0n,realized:0n});
 return {status:'preview_only',schema:3,revision:c.revision,...event,removedCost:fmt(totals.basis),gross:fmt(totals.gross),taxRecorded:fmt(totals.tax),net:fmt(totals.net),economicResult:fmt(totals.realized),positionsAfter:after.positions.filter(x=>[from,to].includes(x.instrumentId)),accountCredits:[...credits].map(([accountId,v])=>({accountId,gross:fmt(v.gross),net:fmt(v.net)})),replayVerified:true,accountFlowsVerified:true,cashReconciled:false,taxStatus:'not_determined',performanceStatus:'not_determined',writeSupported:false,certified:false,productionReady:false};
}
function preview(db,b,now=new Date().toISOString()){db.exec('BEGIN');try{const p=plan(db,b,now);db.exec('COMMIT');return p;}catch(e){db.exec('ROLLBACK');throw e;}}
module.exports={preview};
