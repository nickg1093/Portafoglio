'use strict';
// Phase 9.5: statement opening balances and actual settled cash flows.
// No inferred FX/taxes; an opening balance is not a deposit.
const {createHash}=require('node:crypto');
const {replay,historicalMovement}=require('./ledger');
const {date}=require('./market-store');
const S=10n**18n;
const ops=['Versamento','Prelievo','Trasferimento interno','Interessi conto','Commissione/Spesa','Imposta di bollo'];
const transferOps=new Set(['Trasferimento uscita','Trasferimento entrata']);
// Reconstructed booked/settled cash, not a retroactive value-date balance.
// A back-valued debit posted after an opening observation is not already in it.
function cashDay(m){return m.settlement_date==null?null:m.settlement_date<m.operation_date?m.operation_date:m.settlement_date;}
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function hash(v){return createHash('sha256').update(JSON.stringify(v)).digest('hex');}
function today(now){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));}
function civil(v,now){try{date(v);}catch{fail('Data non valida.');}if(v>today(now))fail('Data futura non consentita.');return v;}
function decimal(v){if(typeof v!=='string'||! /^-?\d{1,15}(?:\.\d{1,18})?$/.test(v))fail('Importo decimale non valido.');const [a,b='']=v.replace(/^-/, '').split('.');return (BigInt(a)*S+BigInt(b.padEnd(18,'0')))*(v.startsWith('-')?-1n:1n);}
function fmt(n){const a=n<0n?-n:n,f=(a%S).toString().padStart(18,'0').replace(/0+$/,'');return (n<0n?'-':'')+a/S+(f?'.'+f:'');}
function amount(v,{positive=false,signed=false,optional=false}={}){if(v==null&&optional)return null;const n=decimal(v);if(positive&&n<=0n||!signed&&n<0n)fail('Importo fuori intervallo.');return fmt(n);}
function str(v,k,max=160,required=false){if(v==null||v===''){if(required)fail(k+' obbligatorio.');return null;}if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(k+' non valido.');const s=v.trim();if(!s&&required)fail(k+' obbligatorio.');return s||null;}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function id(v,k){if(!Number.isSafeInteger(v)||v<1)fail(k+' non valido.');return v;}
function account(db,key){const a=db.prepare('SELECT * FROM accounts WHERE id=?').get(id(key,'Conto'));if(!a)fail('Conto non trovato.',404);if(a.currency!=='EUR')fail('Conto non EUR: registrazione non supportata.');return a;}
function accounts(db){const a=db.prepare('SELECT * FROM accounts ORDER BY id LIMIT 101').all();if(a.length>100)fail('Limite conti raggiunto.',409);return a;}
function rows(db,asOf='9999-12-31'){const r=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row WHERE m.operation_date<=? ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all(asOf);if(r.length>2000)fail('Limite registro raggiunto.',409);return r;}
function calculate(db,all){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Schema v3: utilizzare i flussi contabili per deposito.',409);
 const master=db.prepare('SELECT * FROM instruments ORDER BY id LIMIT 101').all().map(r=>({...r,indexed:['BTP Italia','BTP€i'].includes(r.structure)}));if(master.length>100)fail('Limite anagrafica raggiunto.',409);
 const calc=[];replay(master,all.map(r=>{const {cached_json,...m}=r;if(m.import_batch_id==null)return m;if(typeof cached_json!=='string')fail('Archivio storico incompleto.',409);return historicalMovement(m,JSON.parse(cached_json));}),a=>calc.push(a));return calc;
}
// The audit entry links both legs. Never treat an orphan leg as a reconciled transfer.
function groups(db,all){
 const byId=new Map(all.map(m=>[m.id,m])),linked=new Map(),events=[];
 for(const a of db.prepare("SELECT id,after_json FROM audit_log WHERE entity='cash_event' AND action IN ('create','correct') ORDER BY id").all()){
  const x=JSON.parse(a.after_json);if(!Array.isArray(x.ids)||!x.ids.length||x.ids.length>2)continue;
  const ms=x.ids.map(k=>byId.get(k));if(ms.some(m=>!m))continue;
  for(const m of ms)linked.set(m.id,{audit:a.id,ids:x.ids});
 }
 for(const m of all){
  if(m.instrument_id!=null||m.account_id==null||!([...ops,...transferOps].includes(m.operation)))continue;
  const g=linked.get(m.id),ms=g?g.ids.map(k=>byId.get(k)):[m];
  if(g&&ms.some(x=>!x||linked.get(x.id)?.audit!==g.audit))continue;
  if(g&&m.id!==g.ids[0])continue;
  const pair=ms.length===2&&ms[0].operation==='Trasferimento uscita'&&ms[1].operation==='Trasferimento entrata'&&ms[0].account_id!==ms[1].account_id&&ms[0].operation_date===ms[1].operation_date&&ms[0].settlement_date===ms[1].settlement_date&&ms[0].amount_eur===ms[1].amount_eur&&ms.every(x=>x.instrument_id==null&&x.actual_tax_eur==null);
  const valid=pair||ms.length===1&&!transferOps.has(m.operation);
  events.push({id:m.id,ids:ms.map(x=>x.id),revision:hash(ms),operation:pair?'Trasferimento interno':m.operation,date:m.operation_date,settlementDate:m.settlement_date,cashDate:cashDay(m),accountId:m.account_id,destinationId:pair?ms[1].account_id:null,amount:m.amount_eur,tax:m.actual_tax_eur,notes:m.notes,valid,editable:valid&&ms.every(x=>x.import_batch_id==null)&&g!=null});
 }
 return events.reverse();
}
function balances(db,asOf,all=rows(db,asOf),calc=calculate(db,all)){
 const aa=accounts(db),events=groups(db,all),paired=new Set(events.filter(e=>e.valid&&e.operation==='Trasferimento interno').flatMap(e=>e.ids));
 const byAccount=new Map();
 for(let j=0;j<all.length;j++){const m=all[j];if(m.account_id==null||m.operation_date>asOf)continue;let list=byAccount.get(m.account_id);if(!list)byAccount.set(m.account_id,list=[]);list.push(j);}
 const observe=db.prepare('SELECT id,balance,as_of_date,source,import_batch_id FROM account_balances WHERE account_id=? AND (as_of_date<=? OR as_of_date IS NULL) ORDER BY as_of_date DESC,id DESC LIMIT 1');
 const result=aa.map(a=>{
  const observation=observe.get(a.id,asOf)??null;
  const opening=a.opening_balance!=null&&a.opening_date!=null&&a.opening_date<=asOf;
  const issues=[];let value=null,partial=null,status='missing',source=null;
  if(a.currency!=='EUR'){issues.push('Conto in valuta: conversione da riconciliare');}
  else if(opening){
   let n=decimal(a.opening_balance);
   for(const j of byAccount.get(a.id)??[]){
    const m=all[j];
    if(m.settlement_date==null){
     if(m.operation==='Rimborso parziale capitale'&&m.actual_tax_eur==null&&calc[j].gross==='0'&&calc[j].net==='0')continue; // documented noncash claim, not a received payment
     if(m.operation_date>=a.opening_date)issues.push('Data valuta mancante: movimento '+m.id);
     continue; // opening statement covers prior movements
    }
    const booked=cashDay(m);
    if(booked<=a.opening_date||booked>asOf)continue;
    if(transferOps.has(m.operation)&&!paired.has(m.id)){issues.push('Trasferimento non riconciliato: '+m.id);continue;}
    if(calc[j].net==null){issues.push('Imposta effettiva non nota: movimento '+m.id);continue;}
    n+=decimal(calc[j].net);
   }
   partial=fmt(n);source='Saldo iniziale e movimenti registrati';
   if(!issues.length){value=partial;status='provisional';}
   if(observation?.as_of_date===asOf&&observation.balance!=null&&value!=null&&decimal(observation.balance)!==decimal(value)){issues.push('Saldo osservato diverso da quello ricostruito');value=null;status='conflict';}
  }else if(observation){value=observation.balance;status=observation.as_of_date===asOf?'provisional':observation.as_of_date?'stale':'undated';source=observation.source;}
  else issues.push('Saldo iniziale o osservazione mancante');
  if(value!=null&&decimal(value)<0n)issues.push('Saldo negativo: verificare disponibilità e fido');
  return {id:a.id,name:a.name,intermediary:a.intermediary,currency:a.currency,notes:a.notes,openingBalance:a.opening_balance,openingDate:a.opening_date,revision:hash(a),value,partial,date:opening?asOf:observation?.as_of_date??null,status,source,observation,issues};
 });
 const unassigned=all.filter((m,j)=>m.account_id==null&&m.operation_date<=asOf&&calc[j].gross!=='0'&&result.some(a=>a.openingDate&&(cashDay(m)??m.operation_date)>a.openingDate&&(cashDay(m)??m.operation_date)<=asOf)).length;
 const complete=result.length>0&&result.every(a=>a.currency==='EUR'&&a.value!=null&&a.date===asOf&&a.status==='provisional')&&!unassigned;
 return {accounts:result,value:complete?fmt(result.reduce((n,a)=>n+decimal(a.value),0n)):null,status:complete?'provisional':result.some(a=>a.status==='conflict')?'conflict':'missing',unassigned};
}
function list(db,{now=new Date().toISOString(),asOf=today(now)}={}){
 civil(asOf,now);const all=rows(db,asOf),calc=calculate(db,all);
 return {status:'ready',asOf,operations:ops,liquidity:balances(db,asOf,all,calc),events:groups(db,all)};
}
function audit(db,now,entity,key,action,before,after,actor=null){db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?,?)').run(now,actor,entity,String(key),action,before==null?null:JSON.stringify(before),JSON.stringify(after));}
function saveAccount(db,b,now,actor=null){
 obj(b,['action','id','revision','name','intermediary','notes','openingBalance','openingDate','reason']);
 const old=b.id==null?null:account(db,b.id);
 if(old&&b.revision!==hash(old))fail('Conto aggiornato altrove. Ricarica prima di modificare.',409);
 const name=str(b.name,'Nome conto',100,true),intermediary=str(b.intermediary,'Intermediario'),notes=str(b.notes,'Note',500);
 const openingBalance=amount(b.openingBalance,{signed:true,optional:true}),openingDate=b.openingDate==null?null:civil(b.openingDate,now);
 if((openingBalance==null)!==(openingDate==null))fail('Saldo iniziale e data devono essere entrambi presenti.');
 const reason=str(b.reason,'Motivazione',500,!!old&&(old.opening_balance!==openingBalance||old.opening_date!==openingDate));
 if(db.prepare("SELECT 1 FROM accounts WHERE lower(name)=lower(?) AND coalesce(lower(intermediary),'')=coalesce(lower(?),'') AND id<>?").get(name,intermediary,old?.id??-1))fail('Conto già presente.',409);
 if(!old&&accounts(db).length>=100)fail('Limite conti raggiunto.',409);
 const key=old?.id??Number(db.prepare("INSERT INTO accounts(name,currency) VALUES(?,'EUR')").run(name).lastInsertRowid);
 db.prepare('UPDATE accounts SET name=?,intermediary=?,notes=?,opening_balance=?,opening_date=? WHERE id=?').run(name,intermediary,notes,openingBalance,openingDate,key);
 const after=db.prepare('SELECT * FROM accounts WHERE id=?').get(key);audit(db,now,'account',key,old?'update':'create',old,{account:after,reason},actor);
 return {id:key,revision:hash(after)};
}
function saveEvent(db,b,now,actor=null,verify=()=>calculate(db,rows(db))){
 obj(b,['action','id','revision','operation','date','settlementDate','accountId','destinationId','amount','tax','notes','reason','confirmDuplicate']);
 if(!ops.includes(b.operation))fail('Operazione non valida.');
 const all=rows(db),event=b.id==null?null:groups(db,all).find(x=>x.id===id(b.id,'Movimento'));
 if(b.id!=null&&!event)fail('Movimento non trovato.',404);
 if(event&&(!event.editable||event.revision!==b.revision))fail('Movimento protetto o aggiornato altrove.',409);
 const reason=str(b.reason,'Motivazione',500,!!event);
 if(b.confirmDuplicate!=null&&typeof b.confirmDuplicate!=='boolean')fail('Conferma duplicato non valida.');
 const day=civil(b.date,now),a=account(db,b.accountId),transfer=b.operation==='Trasferimento interno';
 const dest=transfer?account(db,b.destinationId):null;
 if(event&&event.settlementDate!==event.date&&b.settlementDate==null)fail('Specificare la data valuta già distinta dalla data operazione.');
 const valueDay=b.settlementDate==null?day:civil(b.settlementDate,now);
 if(valueDay!==day){
  if(transfer)fail('Trasferimento interno con date differenti non supportato.');
  if(valueDay<day&&b.operation!=='Imposta di bollo')fail('Valuta precedente supportata soltanto per il bollo documentato.');
  if(!reason)fail('Motivazione documentale obbligatoria per date differenti.');
 }
 if(transfer&&dest.id===a.id)fail('Conto di destinazione identico al conto di origine.');
 if(!transfer&&b.destinationId!=null)fail('Destinazione non pertinente.');
 const sum=amount(b.amount,{positive:true}),tax=b.operation==='Interessi conto'?amount(b.tax,{optional:true}):null;
 if(b.operation!=='Interessi conto'&&b.tax!=null)fail('Imposta non pertinente.');
 if(tax!=null&&decimal(tax)>decimal(sum))fail('Imposta superiore agli interessi.');
 const notes=str(b.notes,'Note',500);
 if(groups(db,all).some(e=>e.id!==event?.id&&e.operation===b.operation&&e.date===day&&e.accountId===a.id&&e.destinationId===(dest?.id??null)&&e.amount!=null&&decimal(e.amount)===decimal(sum))&&(!b.confirmDuplicate||!reason))fail('Possibile duplicato. Conferma e motiva.',409);
 const old=event?all.filter(m=>event.ids.includes(m.id)):null;
 if(event&&((event.operation==='Trasferimento interno')!==transfer))fail('Non cambiare la natura del trasferimento in una rettifica.',409);
 if(all.length+(event?0:transfer?2:1)>2000)fail('Limite registro raggiunto.',409);
 const max=db.prepare('SELECT max(sequence_no) n FROM movements WHERE operation_date=?').get(day).n;
 let seq=(max??0)+1;
 const legs=transfer?[[a.id,'Trasferimento uscita'],[dest.id,'Trasferimento entrata']]:[[a.id,b.operation]],ids=[];
 for(let j=0;j<legs.length;j++){
  const [accountId,op]=legs[j],previous=event?all.find(m=>m.id===event.ids[j]):null,sequence=previous?.operation_date===day?previous.sequence_no:seq++;
  if(!Number.isSafeInteger(sequence))fail('Sequenza non valida.');
  const actual=b.operation==='Interessi conto'?tax:null;
  if(previous){db.prepare('UPDATE movements SET operation_date=?,sequence_no=?,settlement_date=?,account_id=?,operation=?,amount_eur=?,actual_tax_eur=?,notes=? WHERE id=?').run(day,sequence,valueDay,accountId,op,sum,actual,notes,previous.id);ids.push(previous.id);}
  else ids.push(Number(db.prepare('INSERT INTO movements(operation_date,sequence_no,settlement_date,account_id,operation,amount_eur,actual_tax_eur,notes) VALUES(?,?,?,?,?,?,?,?)').run(day,sequence,valueDay,accountId,op,sum,actual,notes).lastInsertRowid));
 }
 const after=ids.map(k=>db.prepare('SELECT * FROM movements WHERE id=?').get(k));
 audit(db,now,'cash_event',ids[0],event?'correct':'create',old,{ids,movements:after,reason,duplicateConfirmed:b.confirmDuplicate===true},actor);
 try{verify();}catch(e){if(e.status)throw e;fail('Operazione incompatibile con lo storico contabile.',409);}
 return {id:ids[0]};
}
function save(db,b,now=new Date().toISOString()){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Scritture liquidità v3 non ancora abilitate.',409);
 db.exec('BEGIN IMMEDIATE');
 try{const r=b?.action==='account'?saveAccount(db,b,now):b?.action==='event'?saveEvent(db,b,now):fail('Azione non valida.');db.exec('COMMIT');return {ok:true,storage:'sqlite_local',...r};}
 catch(e){db.exec('ROLLBACK');throw e;}
}
// Internal staged caller owns the transaction and explicitly supplies v3 replay.
function stageWrite(db,b,now,actor){
 if(db.prepare('PRAGMA user_version').get().user_version!==3||!db.isTransaction||!actor)fail('Transazione di prova v3 richiesta.',409);
 if(b.action==='account')return saveAccount(db,b,now,actor);
 if(b.action==='event')return saveEvent(db,b,now,actor,()=>require('./custody-ledger').inspect(db));
 fail('Azione non valida.');
}
function stageEvents(db,asOf){if(db.prepare('PRAGMA user_version').get().user_version!==3)fail('Schema v3 richiesto.',409);return groups(db,rows(db,asOf));}
module.exports={list,save,balances,stageWrite,stageEvents,cashDay};
