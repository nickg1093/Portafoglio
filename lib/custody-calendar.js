'use strict';
// v3 calendar, staging only. Forecasts are not ledger writes or entitlements.
const {createHash}=require('node:crypto');
const custody=require('./custody-ledger');
const {contractEvents,saveAnnouncement}=require('./financial-calendar');
const {date}=require('./market-store');
const {days,addMonths}=require('./date');
const S=10n**18n;
function decimal(v){if(typeof v!=='string'||! /^-?\d{1,35}(?:\.\d{1,18})?$/.test(v))throw Error('CALENDAR_DECIMAL');const [a,b='']=v.replace(/^-/, '').split('.');return (BigInt(a)*S+BigInt(b.padEnd(18,'0')))*(v.startsWith('-')?-1n:1n);}
function format(n){const a=n<0n?-n:n,f=(a%S).toString().padStart(18,'0').replace(/0+$/,'');return (n<0n?'-':'')+a/S+(f?'.'+f:'');}
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
const day=s=>new Date(s+'T00:00:00Z'),iso=d=>d.toISOString().slice(0,10);
const types=['Cedola','Dividendo','Premio fedeltà','Rivalutazione','Rimborso','Rimborso anticipato','Altro provento'];
const actualTypes=new Set(['Cedola','Dividendo','Premio fedeltà','Altro provento','Rimborso','Interessi conto']);
const norm=s=>({cedola:'Cedola',dividendo:'Dividendo',premio:'Premio fedeltà','premio fedeltà':'Premio fedeltà',rivalutazione:'Rivalutazione',rimborso:'Rimborso','rimborso anticipato':'Rimborso anticipato','altro provento':'Altro provento'})[String(s??'').trim().toLowerCase()]??s;
const sum=vs=>format(vs.reduce((n,v)=>n+decimal(v),0n));
const sameType=(a,b)=>a===b||a==='Rimborso anticipato'&&b==='Rimborso';
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function civil(v){try{return date(v);}catch{fail('Data non valida.');}}
function read(db,{now=new Date().toISOString(),from=null,to=null}={}){
 const asOf=today(now);
 from=civil(from??iso(addMonths(day(asOf),-12)));to=civil(to??iso(addMonths(day(asOf),24)));
 if(from>to||days(day(from),day(to))>3661)fail('Intervallo massimo 10 anni.');
 const c=custody.load(db),entries=c.entries.filter(e=>e.movement.operation_date<=asOf);
 const replay=custody.replayCustody(c.instruments,entries,c);
 const master=new Map(c.instruments.map(i=>[i.id,i])),deposits=new Map(c.deposits.map(d=>[d.id,d]));
 const warnings=[],forecasts=[],announcements=[],termsForPeriod=require('./instrument-versions').resolver(db);
 const actual=entries.flatMap((e,j)=>{
  const m=e.movement;if(!actualTypes.has(m.operation))return [];
  const a=replay.calculations[j];if(a?.movementId!==m.id)fail('Flussi contabili disallineati.',409);
  const payment=m.settlement_date??m.operation_date,d=deposits.get(e.mapping?.deposit_id);
  return [{id:m.id,instrumentId:m.instrument_id,depositId:d?.id??null,intermediaryId:d?.intermediary_id??null,fiscalRelationshipId:d?.fiscal_relationship_id??null,accountId:m.account_id,type:m.operation,date:payment,operationDate:m.operation_date,dateConfirmed:m.settlement_date!=null,gross:a.gross,net:a.net,tax:m.actual_tax_eur,status:m.settlement_date==null?'unconfirmed_date':payment>asOf?'pending_settlement':'recorded',source:m.import_batch_id!=null?'Movimento importato da Excel':'Registro SQLite',notes:m.notes}];
 });
 const transit=replay.transit??[];
 if(transit.length)warnings.push('Titoli in transito: diritti ai proventi non attribuiti fino alla ricezione documentata.');
 const open=replay.positions.filter(p=>decimal(p.qty)>0n);
 const positionKey=p=>p.instrumentId+':'+(p.depositId??'unknown');
 const pendingByPosition=new Set(entries.filter(e=>['Acquisto','Vendita','Rimborso'].includes(e.movement.operation)&&(!e.movement.settlement_date||e.movement.settlement_date>asOf)).map(e=>e.movement.instrument_id+':'+(e.mapping?.deposit_id??'unknown')));
 for(const k of pendingByPosition)if(!open.some(p=>positionKey(p)===k))warnings.push('Posizione non più aperta con regolamento mancante o pendente: '+k+'.');
 function push(e,p){
  if(forecasts.length>=5000)fail('Troppi eventi: restringere il periodo.',409);
  const uncertain=p.depositId==null||pendingByPosition.has(positionKey(p))||transit.some(t=>t.instrumentId===p.instrumentId);
  forecasts.push({...e,key:e.key+':deposit:'+(p.depositId??'unknown'),depositId:p.depositId,intermediaryId:p.intermediaryId,fiscalRelationshipId:p.fiscalRelationshipId,
    gross:uncertain?null:e.gross,status:uncertain?'estimated':e.status,reason:uncertain?'Custodia o regolamento non confermati; importo non attribuito.':e.reason,announcementIds:[],candidateIds:[]});
 }
 for(const p of open){
  const i=master.get(p.instrumentId);if(!i)fail('Strumento non trovato.',409);
  if(p.depositId==null)warnings.push(i.ticker+': deposito non documentato.');
  if(pendingByPosition.has(positionKey(p)))warnings.push(i.ticker+' · deposito '+(p.depositId??'non documentato')+': regolamenti mancanti o pendenti.');
  if(i.maturity_date&&i.maturity_date<asOf)warnings.push(i.ticker+' · deposito '+(p.depositId??'non documentato')+': posizione ancora aperta dopo la scadenza; verificare il rimborso.');
  let events=[];
  if(require('./instrument-versions').economicPending(db,i.id,to)){warnings.push(i.ticker+': condizioni economiche temporali non riconciliate; previsione sospesa.');continue;}
  try{events=contractEvents(db,i,p.qty,asOf,to,warnings,{termsForPeriod});}catch{warnings.push(i.ticker+': condizioni non interpretabili; proiezione non disponibile.');}
  for(const e of events)push(e,p);
 }
 // Archive announcements once, by instrument/type/date. They are never
 // interpreted as cash or divided across deposits using an inferred ratio.
 const imported=db.prepare('SELECT * FROM calendar_events WHERE payment_date BETWEEN ? AND ? ORDER BY payment_date,id LIMIT 2001').all(from,to);
 if(imported.length>2000)fail('Limite calendario raggiunto.',409);
 const groups=new Map();
 for(const r of imported){
  const type=norm(r.event_type),k=JSON.stringify([r.instrument_id,r.payment_date,type]);
  let a=groups.get(k);if(!a){a={key:'announcement:'+r.id,instrumentId:r.instrument_id,type,date:r.payment_date,evidence:[],candidateIds:[],forecastKeys:[]};groups.set(k,a);announcements.push(a);}
  const manual=r.source==='Manuale gestionale'&&r.import_batch_id==null;
  a.evidence.push({id:r.id,source:r.source,notes:r.notes,rawRate:r.gross_rate,manual,revision:manual?hash(r):null});
 }
 for(const a of announcements){
  const matching=forecasts.filter(e=>e.instrumentId===a.instrumentId&&e.type===a.type&&(e.date===a.date||e.contractDate===a.date));
  // If the instrument has a contractual event on another date, do not
  // fabricate a second payment from a date discrepancy.
  const conflicting=forecasts.some(e=>e.instrumentId===a.instrumentId&&e.type===a.type&&Math.abs(days(day(e.date),day(a.date)))<=7);
  if(!matching.length&&!conflicting&&a.date>=asOf&&types.includes(a.type)){
   for(const p of open.filter(p=>p.instrumentId===a.instrumentId)){
    push({key:a.key,instrumentId:a.instrumentId,type:a.type,date:a.date,contractDate:null,gross:null,net:null,status:'estimated',reason:'Annuncio a livello strumento; diritto e importo per deposito non confermati.',conditional:['Premio fedeltà','Rimborso anticipato'].includes(a.type),source:'Annuncio non valorizzato',quantity:p.qty},p);
    matching.push(forecasts.at(-1));
   }
  }
  a.status=matching.length?'linked':a.date<asOf?'past_due':conflicting?'date_conflict':open.some(p=>p.instrumentId===a.instrumentId)?'unallocated':'not_held';
  if(a.status==='date_conflict')warnings.push('Annuncio '+a.key+': data discordante dal calendario contrattuale; nessun secondo importo previsto.');
  a.candidateIds=actual.filter(x=>x.instrumentId===a.instrumentId&&sameType(a.type,x.type)&&(x.date===a.date||x.operationDate===a.date)).map(x=>x.id);
  for(const e of matching){e.announcementIds.push(...a.evidence.map(x=>x.id));a.forecastKeys.push(e.key);}
 }
 for(const e of forecasts){
  const matches=actual.filter(a=>a.instrumentId===e.instrumentId&&a.depositId===e.depositId&&sameType(e.type,a.type)&&
   (a.date===e.date||a.date===e.contractDate||a.operationDate===e.contractDate));
  e.candidateIds=matches.map(a=>a.id);
  if(matches.length){e.status='reconcile';e.reason='Movimento dello stesso deposito da riconciliare: previsione esclusa dai totali, non conferma di pagamento.';}
  // An unidentified candidate must not permit a second forecast to appear
  // certain for any mapped deposit.
  else if(actual.some(a=>a.instrumentId===e.instrumentId&&a.depositId==null&&sameType(e.type,a.type)&&(a.date===e.date||a.date===e.contractDate||a.operationDate===e.contractDate))){
   e.gross=null;e.status='estimated';e.reason='Incasso senza deposito identificato: riconciliazione necessaria.';
  }
 }
 const filtered=forecasts.filter(e=>e.date>=from&&e.date<=to).sort((a,b)=>a.date.localeCompare(b.date)||a.instrumentId-b.instrumentId||(a.depositId??0)-(b.depositId??0)||a.type.localeCompare(b.type));
 const actualRows=actual.filter(e=>e.date>=from&&e.date<=to).sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id);
 const upcoming=filtered.filter(e=>e.date>=asOf&&!e.conditional&&e.status!=='reconcile'),known=upcoming.filter(e=>e.gross!=null),paid=actualRows.filter(e=>e.status==='recorded');
 const totals={forecastGross:known.length===upcoming.length?sum(known.map(e=>e.gross)):null,forecastPartial:sum(known.map(e=>e.gross)),forecastCount:upcoming.length,forecastKnown:known.length,recordedGross:sum(paid.map(e=>e.gross)),recordedNet:paid.every(e=>e.net!=null)?sum(paid.map(e=>e.net)):null,recordedCount:paid.length,unconfirmedCount:actualRows.length-paid.length};
 // Incomplete contracts cannot yield a reassuring zero forecast. Keep known
 // partial sums but mark aggregate completeness explicitly.
 const contractWarnings=warnings.length>0||upcoming.some(e=>e.gross==null);
 if(contractWarnings)totals.forecastGross=null;
 return {status:'staging',schema:3,asOf,from,to,types,instruments:c.instruments.map(i=>({id:i.id,ticker:i.ticker,name:i.name})),deposits:c.deposits,actual:actualRows,transit,forecasts:filtered,announcements,warnings:[...new Set(warnings)],issues:replay.issues,totals,certified:false,productionReady:false};
}
function list(db,options={}){
 db.exec('BEGIN');try{const r=read(db,options);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}
}
function save(db,b,now=new Date().toISOString()){
 if(db.prepare('PRAGMA user_version').get().user_version!==3||db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Copia v3 con vincoli attivi richiesta.',409);
 if(!b||typeof b!=='object'||Array.isArray(b))fail('Richiesta non valida.');
 const {actor,confirm,...event}=b;
 if(typeof event.reason!=='string'||!event.reason.trim())fail('Motivazione obbligatoria.');
 if(typeof actor!=='string'||!actor.trim()||actor.length>160||/[\u0000-\u001f\u007f]/.test(actor)||confirm!==true)fail('Operatore e conferma esplicita obbligatori.');
 // Announcements are instrument-level only. The existing validated writer
 // owns the transaction; no position or cash data are changed.
 const r=saveAnnouncement(db,event,now,actor.trim());
 return {...r,status:'staged',certified:false,productionReady:false};
}
module.exports={list,save,read};
