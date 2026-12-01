'use strict';
// Calendar is a projection/read model, not an accounting writer. A forecast
// never becomes cash; the ledger remains the only source of recorded income.
const {createHash}=require('node:crypto');
const {replay,historicalMovement}=require('./ledger');
const {date}=require('./market-store');
const {dateCedole}=require('./strutture');
const {instrumentAdapter}=require('./market-db-history');
const {days,nextBusinessDay,addMonths}=require('./date');
const S=10n**18n;
const types=['Cedola','Dividendo','Premio fedeltà','Rivalutazione','Rimborso','Rimborso anticipato','Altro provento'];
const actualTypes=new Set(['Cedola','Dividendo','Premio fedeltà','Altro provento','Rimborso','Interessi conto']);
const norm=s=>{const x=String(s??'').trim().toLowerCase();return ({cedola:'Cedola',dividendo:'Dividendo',premio:'Premio fedeltà','premio fedeltà':'Premio fedeltà',rivalutazione:'Rivalutazione',rimborso:'Rimborso','rimborso anticipato':'Rimborso anticipato','altro provento':'Altro provento'})[x]??null;};
const iso=d=>d.toISOString().slice(0,10),day=s=>new Date(date(s)+'T00:00:00Z');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function civil(v){try{return date(v);}catch{fail('Data non valida.');}}
function id(v){if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function hash(v){return createHash('sha256').update(JSON.stringify(v)).digest('hex');}
function dec(v){if(typeof v!=='string'||! /^-?\d{1,35}(?:\.\d{1,18})?$/.test(v))throw Error('CALENDAR_DECIMAL');const [a,b='']=v.replace(/^-/, '').split('.');return (BigInt(a)*S+BigInt(b.padEnd(18,'0')))*(v.startsWith('-')?-1n:1n);}
function fmt(n){const a=n<0n?-n:n,f=(a%S).toString().padStart(18,'0').replace(/0+$/,'');return (n<0n?'-':'')+a/S+(f?'.'+f:'');}
function sum(v){return fmt(v.reduce((a,b)=>a+dec(b),0n));}
function coupon(q,r,n,d){const a=dec(q)*dec(r)*BigInt(n),b=S*BigInt(d);if(a<0n||b<=0n)throw Error('CALENDAR_RATE');return fmt((a+b/2n)/b);}
function text(v,k,max=500,required=false){if(v==null||v===''){if(required)fail(k+' obbligatorio.');return null;}if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(k+' non valido.');const s=v.trim();if(!s&&required)fail(k+' obbligatorio.');return s||null;}
function master(db){const rows=db.prepare('SELECT * FROM instruments ORDER BY id LIMIT 101').all();if(rows.length>100)fail('Limite anagrafica raggiunto.',409);return rows.map(r=>({...r,indexed:['BTP Italia','BTP€i'].includes(r.structure)}));}
function ledger(db,asOf,instruments){
 const rows=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row WHERE m.operation_date<=? ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all(asOf);
 if(rows.length>2000)fail('Limite registro raggiunto.',409);
 const calc=[],resolved=rows.map(r=>{const {cached_json,...m}=r;if(m.import_batch_id==null)return m;if(typeof cached_json!=='string')fail('Archivio storico incompleto.',409);return historicalMovement(m,JSON.parse(cached_json));});
 const result=replay(instruments,resolved,a=>calc.push(a));
 return {positions:new Map(result.positions.map(p=>[p.id,p])),actual:rows.flatMap((m,j)=>{
  if(!actualTypes.has(m.operation))return [];
  const c=calc[j],payment=m.settlement_date??m.operation_date;
  return [{id:m.id,instrumentId:m.instrument_id,accountId:m.account_id,type:m.operation,date:payment,operationDate:m.operation_date,dateConfirmed:m.settlement_date!=null,gross:c.gross,net:c.net,tax:m.actual_tax_eur,status:m.settlement_date==null?'unconfirmed_date':payment>asOf?'pending_settlement':'recorded',source:m.import_batch_id!=null?'Movimento importato da Excel':'Registro SQLite',notes:m.notes}];
 })};
}
function contractEvents(db,i,q,asOf,to,warnings,{termsForPeriod=null}={}){
 if(i.quotation!=='% nominale'||dec(q)<=0n)return [];
 if(!i.accrual_start||!i.maturity_date||!['Fisso','Step-up','Zero coupon','BOT','BTP Italia','BTP€i','CCTeu','Variabile'].includes(i.structure)){
  warnings.push(i.ticker+': condizioni contrattuali incomplete; nessun importo presunto.');return [];
 }
 const ins=instrumentAdapter(i,db.prepare('SELECT * FROM coupon_plans WHERE instrument_id=? ORDER BY date_from').all(i.id)),s=i.structure,out=[];
 if(ins.emis>=ins.scad){warnings.push(i.ticker+': date contrattuali incoerenti.');return [];}
 const emit=(due,type,gross,status,reason,conditional=false)=>{
  const payment=iso(nextBusinessDay(due));if(payment<asOf||payment>to)return;
  out.push({key:'contract:'+i.id+':'+iso(due)+':'+type,instrumentId:i.id,type,date:payment,contractDate:iso(due),gross,net:null,status,reason,conditional,source:'Anagrafica e piano cedolare; data TARGET indicativa',quantity:q,imported:[],manualId:null,revision:null});
 };
 const frequency=ins.frq;
 if(!['Zero coupon','BOT'].includes(s)){
  if(!Number.isSafeInteger(frequency)||frequency<1||12%frequency!==0)warnings.push(i.ticker+': frequenza cedolare non valida.');
  else{
   // Include a coupon whose contractual date has passed but TARGET payment has not.
   const before=new Date(+day(asOf)-14*86400000);
   for(const c of dateCedole(ins,before)){
    if(iso(c.data)>to)break;
    const start=ins.emis>c.prev?ins.emis:c.prev;
    if(start>=c.data)continue;
    const temporal=termsForPeriod?termsForPeriod(i,iso(start)):i;
    const periodIns=temporal.versionPlans?instrumentAdapter(temporal,temporal.versionPlans):ins;
    const plans=periodIns.piano.filter(p=>p.dal<=start&&start<p.al);
    // A pending economic version must not silently reuse the preceding coupon.
    const rate=temporal.versionBlocked?null:s==='Step-up'?(plans.length===1&&plans[0].al>=c.data?plans[0].tasso:null):temporal.coupon_rate;
    let gross=null,status='estimated',reason='Tasso o condizioni non disponibili';
    if(i.currency!=='EUR')reason='Cambio futuro non disponibile';
    else if(['BTP Italia','BTP€i'].includes(s))reason='Coefficiente futuro non verificato';
    else if(['CCTeu','Variabile'].includes(s))reason='Tasso del periodo non confermato';
    else if(rate!=null){try{gross=coupon(q,rate,days(start,c.data),frequency*days(c.prev,c.data));status='contractual';reason='Importo lordo teorico sul nominale attuale; diritto e pagamento da confermare';}catch{reason='Tasso contrattuale non valido';}}
    emit(c.data,'Cedola',gross,status,reason);
    if(s==='BTP Italia')emit(c.data,'Rivalutazione',null,'estimated','Rivalutazione semestrale dipendente dal coefficiente; può essere nulla',true);
   }
  }
 }
 // BTP Italia redeems non-indexed principal; BTP€i redemption includes
 // inflation, so no known total until the coefficient is available.
 emit(ins.scad,'Rimborso',i.currency==='EUR'&&s!=='BTP€i'?q:null,i.currency==='EUR'&&s!=='BTP€i'?'contractual':'estimated',s==='BTP€i'?'Capitale rivalutato: coefficiente futuro non disponibile':i.currency!=='EUR'?'Cambio futuro non disponibile':'Nominale attuale, salvo variazioni o rimborso anticipato');
 if(i.loyalty_rate!=null&&dec(i.loyalty_rate)>0n)emit(ins.scad,'Premio fedeltà',null,'conditional','Diritto al premio da verificare; non incluso nei totali',true);
 if(i.early_redemption_date){const early=day(i.early_redemption_date);if(early>ins.emis&&early<ins.scad)emit(early,'Rimborso anticipato',null,'conditional','Opzione di rimborso non esercitata o non confermata',true);}
 return out;
}
function list(db,{now=new Date().toISOString(),from=null,to=null}={}){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Schema v3: usare il calendario per deposito.',409);
 const asOf=today(now);from=civil(from??iso(addMonths(day(asOf),-12)));to=civil(to??iso(addMonths(day(asOf),24)));
 if(from>to||days(day(from),day(to))>3661)fail('Intervallo massimo 10 anni.');
 const instruments=master(db),byId=new Map(instruments.map(i=>[i.id,i])),l=ledger(db,asOf,instruments),warnings=[],forecasts=[];
 for(const i of instruments){const q=l.positions.get(i.id)?.qty??'0';try{forecasts.push(...contractEvents(db,i,q,asOf,to,warnings));}catch{warnings.push(i.ticker+': condizioni non interpretabili; proiezione non disponibile.');}}
 const imported=db.prepare('SELECT * FROM calendar_events WHERE payment_date BETWEEN ? AND ? ORDER BY payment_date,id LIMIT 2001').all(from,to);
 if(imported.length>2000)fail('Limite calendario raggiunto.',409);
 const forecastMap=new Map(forecasts.map(e=>[e.instrumentId+':'+e.date+':'+e.type,e]));
 for(const r of imported){
  const type=norm(r.event_type)??r.event_type,key=r.instrument_id+':'+r.payment_date+':'+type;
  // Same contractual or payment date: one forecast, retain all distinct sources.
  const dueKey=forecasts.find(e=>e.instrumentId===r.instrument_id&&e.type===type&&(e.date===r.payment_date||e.contractDate===r.payment_date));
  let e=forecastMap.get(key)??dueKey;
  const manual=r.source==='Manuale gestionale'&&r.import_batch_id==null;
  const evidence={id:r.id,source:r.source,notes:r.notes,rawRate:r.gross_rate,manual,date:r.payment_date,type:r.event_type,revision:manual?hash(r):null};
  if(e){e.imported.push(evidence);if(manual&&!e.manualId){e.manualId=r.id;e.revision=hash(r);}continue;}
  const held=dec(l.positions.get(r.instrument_id)?.qty??'0')>0n;
  e={key:'event:'+r.id,instrumentId:r.instrument_id,type,date:r.payment_date,contractDate:null,gross:null,net:null,status:r.payment_date<asOf?'past_due':held?'estimated':'not_held',reason:r.payment_date<asOf?'Previsione passata: verificare il movimento effettivo':held?'Importo non confermato; nessun valore Excel stimato trasformato in incasso':'Strumento non detenuto alla data di riferimento',conditional:['Premio fedeltà','Rimborso anticipato'].includes(type),source:r.source,quantity:l.positions.get(r.instrument_id)?.qty??null,imported:[evidence],manualId:manual?r.id:null,revision:manual?hash(r):null};
  forecasts.push(e);forecastMap.set(key,e);
 }
 const actual=l.actual.filter(e=>e.date>=from&&e.date<=to);
 for(const e of forecasts){
  // A date match is a candidate, not confirmation of payment or entitlement.
  const matches=actual.filter(a=>a.instrumentId===e.instrumentId&&a.date===e.date&&(a.type===e.type||e.type==='Rimborso anticipato'&&a.type==='Rimborso'));
  e.candidateIds=matches.map(a=>a.id);
  if(matches.length){e.status='reconcile';e.reason='Esiste un movimento alla stessa data: verificare la corrispondenza; escluso dai totali previsionali.';}
 }
 const filtered=forecasts.filter(e=>e.date>=from&&e.date<=to).sort((a,b)=>a.date.localeCompare(b.date)||a.instrumentId-b.instrumentId||a.type.localeCompare(b.type));
 if(filtered.length>5000)fail('Troppi eventi: restringere il periodo.',409);
 const upcoming=filtered.filter(e=>e.date>=asOf&&!e.conditional&&!['reconcile','not_held','past_due'].includes(e.status));
 const known=upcoming.filter(e=>e.gross!=null);
 const paid=actual.filter(e=>e.status==='recorded');
 return {status:'ready',asOf,from,to,types,instruments:instruments.map(i=>({id:i.id,ticker:i.ticker,name:i.name})),forecasts:filtered,actual:actual.sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id),warnings,totals:{forecastGross:known.length===upcoming.length?sum(known.map(e=>e.gross)):null,forecastPartial:sum(known.map(e=>e.gross)),forecastCount:upcoming.length,forecastKnown:known.length,recordedGross:sum(paid.map(e=>e.gross)),recordedNet:paid.every(e=>e.net!=null)?sum(paid.map(e=>e.net)):null,recordedCount:paid.length,unconfirmedCount:actual.length-paid.length}};
}
function save(db,b,now=new Date().toISOString()){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Schema v3: usare il calendario per deposito.',409);
 return saveAnnouncement(db,b,now);
}
function saveAnnouncement(db,b,now,actor=null){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['id','revision','instrumentId','date','type','notes','reason'].includes(k)))fail('Richiesta non valida.');
 const instrument=id(b.instrumentId),payment=civil(b.date),type=b.type;
 if(!types.includes(type))fail('Evento non valido.');
 if(payment<today(now))fail('Registrare solo eventi futuri; gli incassi appartengono al registro.');
 const notes=text(b.notes,'Fonte o note',500,true),key=b.id==null?null:id(b.id),reason=text(b.reason,'Motivazione',500,key!=null);
 db.exec('BEGIN IMMEDIATE');
 try{
  if(!db.prepare('SELECT 1 FROM instruments WHERE id=?').get(instrument))fail('Strumento non trovato.',404);
  const old=key==null?null:db.prepare('SELECT * FROM calendar_events WHERE id=?').get(key);
  if(key!=null&&(!old||old.source!=='Manuale gestionale'||old.import_batch_id!=null))fail('Evento originale protetto.',409);
  if(old&&b.revision!==hash(old))fail('Evento aggiornato altrove.',409);
  if(db.prepare('SELECT event_type FROM calendar_events WHERE instrument_id=? AND payment_date=? AND id<>?').all(instrument,payment,key??-1).some(r=>(norm(r.event_type)??r.event_type)===type))fail('Evento già presente.',409);
  let resultId=key;
  if(old)db.prepare('UPDATE calendar_events SET instrument_id=?,payment_date=?,event_type=?,notes=? WHERE id=?').run(instrument,payment,type,notes,key);
  else resultId=Number(db.prepare("INSERT INTO calendar_events(instrument_id,payment_date,event_type,notes,source) VALUES(?,?,?,?,'Manuale gestionale')").run(instrument,payment,type,notes).lastInsertRowid);
  const after=db.prepare('SELECT * FROM calendar_events WHERE id=?').get(resultId);
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?,?)').run(now,actor,'calendar_event',String(resultId),old?'update':'create',old?JSON.stringify(old):null,JSON.stringify({event:after,reason}));
  db.exec('COMMIT');return {ok:true,id:resultId,revision:hash(after),storage:'sqlite_local'};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={list,save,contractEvents,saveAnnouncement};
