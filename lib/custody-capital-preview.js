'use strict';
// Local read-only preflight for a narrowly documented return of capital.
// Accounting classification only; no automatic tax eligibility or persistence.
const {context}=require('./custody-accounting');
const {replayCustody,revision}=require('./custody-ledger');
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
 shape(b,['revision','instrumentId','date','source','reference','confirmQuantityUnchanged','confirmCapitalReduction','deposits','fiscalEvidence']);
 const c=context(db);if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.');
 const instrumentId=key(b.instrumentId),i=c.instruments.find(x=>x.id===instrumentId),source=text(b.source),reference=text(b.reference);
 if(!i||i.quotation!=='Unità'||i.currency!=='EUR'||!i.isin_held)fail('Strumento unitario EUR con ISIN obbligatorio.');
 if(b.confirmQuantityUnchanged!==true||b.confirmCapitalReduction!==true)fail('Conferme documentali obbligatorie.');
 let day;try{day=date(b.date);}catch{fail('Data non valida.');}
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 if(day>today)fail('Evento futuro non supportato.');
 const involved=c.entries.filter(e=>e.movement.instrument_id===instrumentId);
 if(involved.some(e=>!e.mapping))fail('Storico di custodia incompleto.');
 if(involved.some(e=>e.movement.operation_date>=day))fail('Movimenti contestuali o successivi: riconciliazione separata obbligatoria.');
 if(involved.some(e=>['Acquisto','Vendita','Rimborso'].includes(e.movement.operation)&&(!e.movement.settlement_date||e.movement.settlement_date>day)))fail('Regolamenti pendenti o ignoti.');
 const before=replayCustody(c.instruments,c.entries,c);
 if(before.transit.some(t=>t.instrumentId===instrumentId))fail('Titoli in transito.');
 const positions=before.positions.filter(p=>p.instrumentId===instrumentId&&amount(p.qty)>0n).sort((a,b)=>a.depositId-b.depositId);
 if(!positions.length)fail('Nessuna posizione aperta.');
 if(!Array.isArray(b.deposits)||b.deposits.length!==positions.length)fail('Documentare tutti i depositi aperti.');
 const evidence=new Map();
 for(const x of b.deposits){shape(x,['depositId','accountId','gross','tax','net','costAfter','documentRef','creditRef']);const id=key(x.depositId);if(evidence.has(id))fail('Deposito duplicato.');evidence.set(id,x);}
 const legs=positions.map(p=>{
  const dep=c.deposits.find(x=>x.id===p.depositId),rel=c.relationships.find(x=>x.id===dep?.fiscal_relationship_id),ev=evidence.get(p.depositId);
  if(!dep||rel?.regime!=='amministrato'||!ev)fail('Deposito e rapporto amministrato documentati obbligatori.');
  const accountId=key(ev.accountId),account=c.accounts.find(x=>x.id===accountId),link=c.accountLinks.find(x=>x.account_id===accountId);
  if(!account||account.currency!=='EUR'||link?.intermediary_id!==dep.intermediary_id||link?.fiscal_relationship_id!==rel.id)fail('Conto monetario EUR del medesimo rapporto obbligatorio.');
  const gross=amount(ev.gross,true),tax=amount(ev.tax,true),net=amount(ev.net,true),cost=amount(p.cost),costAfter=amount(ev.costAfter);
  if(gross<=0n||gross>cost||cost-gross!==costAfter)fail('Riduzione del costo non quadrata o eccedente.');
  if(tax>gross||net!==gross-tax)fail('Accredito netto non quadrato.');
  return {depositId:dep.id,accountId,documentRef:text(ev.documentRef),creditRef:text(ev.creditRef),quantity:p.qty,sourceCost:p.cost,costAfter:fmt(costAfter),reduction:fmt(gross),gross:fmt(gross),tax:fmt(tax),net:fmt(net)};
 });
 if(c.entries.length+legs.length>2000)fail('Limite registro raggiunto.');
 const last=db.prepare('SELECT coalesce(max(id),0) n FROM movements').get().n,seq=db.prepare('SELECT coalesce(max(sequence_no),0) n FROM movements WHERE operation_date=?').get(day).n;
 key(last+legs.length);key(seq+legs.length);
 const event={instrumentId,date:day,source,reference,confirmQuantityUnchanged:true,confirmCapitalReduction:true,legs:legs.map((l,j)=>({...l,id:last+j+1}))};
 const fields=db.prepare('PRAGMA table_info(movements)').all().map(x=>x.name);
 const staged=event.legs.map((leg,j)=>{const raw={id:leg.id,operation_date:day,sequence_no:seq+j+1,settlement_date:day,instrument_id:instrumentId,account_id:leg.accountId,operation:'Rimborso parziale capitale',amount_eur:leg.gross,actual_tax_eur:leg.tax};const movement=Object.fromEntries(fields.map(x=>[x,raw[x]??null])),rev=revision(movement);return {movement,revision:rev,mapping:{movement_id:movement.id,deposit_id:leg.depositId,movement_revision:rev,source},capital:event};});
 const ordered=[...c.entries,...staged].sort((a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no);
 const after=replayCustody(c.instruments,ordered,{...c,allowCapitalPreview:true});
 const totals=legs.reduce((a,l)=>({gross:a.gross+amount(l.gross),tax:a.tax+amount(l.tax),net:a.net+amount(l.net)}),{gross:0n,tax:0n,net:0n});
 const totalCost=r=>r.aggregate.reduce((sum,p)=>sum+amount(p.cost),0n);
 if(totalCost(before)-totalCost(after)!==totals.gross||before.unassigned!==after.unassigned||revision(before.issues)!==revision(after.issues))fail('Replay patrimoniale incoerente.');
 for(const l of legs){const p=after.positions.find(x=>x.instrumentId===instrumentId&&x.depositId===l.depositId);if(p?.qty!==l.quantity||p?.cost!==l.costAfter)fail('Replay del deposito incoerente.');}
 const credits=new Map();for(const l of legs){const a=credits.get(l.accountId)??{gross:0n,net:0n};a.gross+=amount(l.gross);a.net+=amount(l.net);credits.set(l.accountId,a);}
 const ids=new Set([...before.accountFlows.map(x=>x.id),...after.accountFlows.map(x=>x.id),...credits.keys()]);
 function signed(v){if(v==null)return null;return v.startsWith('-')?-amount(v.slice(1)):amount(v);}
 for(const id of ids){const a=before.accountFlows.find(x=>x.id===id),z=after.accountFlows.find(x=>x.id===id),d=credits.get(id)??{gross:0n,net:0n};if(signed(z?.gross??'0')!==signed(a?.gross??'0')+d.gross||((a&&a.net===null)?z?.net!==null:signed(z?.net??'0')!==signed(a?.net??'0')+d.net))fail('Replay monetario incoerente.');}
 const tax=fiscal.review(event,c,b.fiscalEvidence,staged,after);
 const performanceReview={status:'scope_reviewed',portfolioExternalCash:'0',securityGross:fmt(totals.gross),securityNet:fmt(totals.net),twrCheckpointRequired:true,certified:false};
 return {status:'preview_only',schema:3,revision:c.revision,instrumentId,date:day,source,reference,legs,historyDigest:revision(involved),gross:fmt(totals.gross),taxRecorded:fmt(totals.tax),net:fmt(totals.net),costBefore:fmt(totalCost(before)),costAfter:fmt(totalCost(after)),accountCredits:[...credits].map(([accountId,v])=>({accountId,gross:fmt(v.gross),net:fmt(v.net)})),positionsAfter:after.positions.filter(x=>x.instrumentId===instrumentId),replayVerified:true,taxStatus:tax.status,fiscal:tax,performanceStatus:performanceReview.status,performanceReview,writeSupported:false,certified:false,productionReady:false};
}
function preview(db,b,now=new Date().toISOString()){
 db.exec('BEGIN');try{const p=plan(db,b,now);db.exec('COMMIT');return p;}catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={preview};
