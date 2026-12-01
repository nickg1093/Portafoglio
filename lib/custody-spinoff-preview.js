'use strict';
// 9.R.3d.3a: document-based spin-off allocation preflight, read-only.
const {context}=require('./custody-accounting');
const {replayCustody,revision}=require('./custody-ledger');
const {date}=require('./market-store');
const S=10n**18n;
function fail(message){const e=Error(message);e.status=409;throw e;}
function amount(v){if(typeof v!=='string'||!/^\d{1,35}(?:\.\d{1,18})?$/.test(v))fail('Decimale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){const f=(v%S).toString().padStart(18,'0').replace(/0+$/,'');return (v/S).toString()+(f?'.'+f:'');}
function key(v,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(v)||v<1||v>max)fail('Identificativo o rapporto non valido.');return v;}
function text(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Evidenza documentale non valida.');return v.trim();}
function shape(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function plan(db,b,now){
 shape(b,['revision','fromInstrumentId','toInstrumentId','date','numerator','denominator','source','reference','confirmNoCash','confirmCostContinuity','confirmSourceQuantityUnchanged','deposits']);
 const c=context(db);if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.');
 const from=key(b.fromInstrumentId),to=key(b.toInstrumentId),n=key(b.numerator,1000000000),d=key(b.denominator,1000000000);
 if(from===to)fail('Strumenti distinti obbligatori.');
 const source=text(b.source),reference=text(b.reference);
 if(b.confirmNoCash!==true||b.confirmCostContinuity!==true||b.confirmSourceQuantityUnchanged!==true)fail('Conferme documentali di assenza conguaglio e continuità del costo obbligatorie.');
 let day;try{day=date(b.date);}catch{fail('Data non valida.');}
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 if(day>today)fail('Evento futuro non supportato.');
 const a=c.instruments.find(i=>i.id===from),z=c.instruments.find(i=>i.id===to);
 if(!a||!z||a.quotation!=='Unità'||z.quotation!=='Unità'||!a.currency||a.currency!==z.currency||!a.isin_held||!z.isin_held||a.isin_held===z.isin_held)fail('Strumenti unitari con ISIN distinti e stessa valuta obbligatori.');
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
 for(const x of b.deposits){shape(x,['depositId','receivedQuantity','sourceCostAfter','allocatedCost','documentRef']);const id=key(x.depositId);if(evidence.has(id))fail('Deposito duplicato.');evidence.set(id,x);}
 const legs=positions.map(p=>{
  const dep=c.deposits.find(x=>x.id===p.depositId),rel=c.relationships.find(x=>x.id===dep?.fiscal_relationship_id);
  if(!dep||rel?.regime!=='amministrato')fail('Rapporto amministrato documentato obbligatorio.');
  const ev=evidence.get(dep.id);if(!ev)fail('Deposito senza evidenza.');
  const qty=amount(p.qty),cost=amount(p.cost),scaled=qty*BigInt(n);
  if(scaled%BigInt(d))fail('Rapporto non rappresentabile esattamente entro 18 decimali.');
  const received=scaled/BigInt(d);
  const retained=amount(ev.sourceCostAfter),allocated=amount(ev.allocatedCost);
  if(received<=0n||amount(ev.receivedQuantity)!==received)fail('Quantità ricevuta divergente.');
  if(retained+allocated!==cost)fail('Ripartizione del costo non quadrata.');
  const previous=r.positions.find(x=>x.instrumentId===to&&x.depositId===dep.id);
  return {depositId:dep.id,documentRef:text(ev.documentRef),sourceQuantity:fmt(qty),sourceCost:fmt(cost),sourceQuantityAfter:fmt(qty),sourceCostAfter:fmt(retained),receivedQuantity:fmt(received),allocatedCost:fmt(allocated),targetQuantityBefore:fmt(amount(previous?.qty??'0')),targetCostBefore:fmt(amount(previous?.cost??'0')),targetQuantityAfter:fmt(amount(previous?.qty??'0')+received),targetCostAfter:fmt(amount(previous?.cost??'0')+allocated)};
 });
 const total=legs.reduce((a,l)=>({before:a.before+amount(l.sourceCost)+amount(l.targetCostBefore),after:a.after+amount(l.sourceCostAfter)+amount(l.targetCostAfter),allocated:a.allocated+amount(l.allocatedCost)}),{before:0n,after:0n,allocated:0n});
 if(total.before!==total.after)fail('Costo complessivo incoerente.');
 if(c.entries.length+2*legs.length>2000)fail('Limite registro raggiunto.');
 return {status:'preview_only',schema:3,revision:c.revision,fromInstrumentId:from,toInstrumentId:to,date:day,numerator:n,denominator:d,source,reference,legs,historyDigest:revision(involved),costBefore:fmt(total.before),costAfter:fmt(total.after),costAllocated:fmt(total.allocated),expectedCashDelta:'0',taxStatus:'not_determined',performanceStatus:'not_determined',replayVerified:false,writeSupported:false,certified:false,productionReady:false};
}
function preview(db,b,now=new Date().toISOString()){
 db.exec('BEGIN');try{const p=plan(db,b,now);db.exec('COMMIT');return p;}catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={preview};
