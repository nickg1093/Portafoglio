'use strict';
// Phase 9.4: transactional movement register. No market fetches or fabricated tax.
const {createHash}=require('node:crypto');
const {replay,historicalMovement}=require('./ledger');
const {date}=require('./market-store');
const trade=new Set(['Acquisto','Vendita','Rimborso']);
const income=new Set(['Cedola','Dividendo','Premio fedeltà','Altro provento']);
const costs=new Set(['Commissione/Spesa','Imposta di bollo']);
const cash=new Set(['Versamento','Prelievo','Trasferimento uscita','Trasferimento entrata','Interessi conto']);
const cashManaged=r=>cash.has(r.operation)||r.instrument_id==null&&r.account_id!=null&&costs.has(r.operation);
const operations=[...trade,...income,...costs,'Frazionamento'];
const fields=['operation_date','settlement_date','instrument_id','account_id','operation','quantity','price','amount_eur','accrued_eur','commission_eur','tobin_eur','fx_rate','actual_tax_eur','notes','index_ratio','issue_discount_eur'];
const numeric=['quantity','price','amount_eur','accrued_eur','commission_eur','tobin_eur','fx_rate','actual_tax_eur','index_ratio','issue_discount_eur'];
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function revision(r){return createHash('sha256').update(JSON.stringify(r)).digest('hex');}
function today(now){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));}
function civil(v,required=false){if(v==null||v===''){if(required)fail('Data operazione obbligatoria.');return null;}try{return date(v);}catch{fail('Data non valida.');}}
function id(v,k){if(v==null||v==='')return null;if(!Number.isSafeInteger(v)||v<1)fail(k+' non valido.');return v;}
function note(v,k,max){if(v==null||v==='')return null;if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(k+' non valide.');return v.trim()||null;}
function number(v,k,signed=false){if(v==null||v==='')return null;if(typeof v!=='string'||! /^-?\d{1,15}(?:\.\d{1,18})?$/.test(v)||!signed&&v.startsWith('-'))fail('Numero non valido: '+k);const [a,b='']=v.replace(/^-/, '').split('.'),f=b.replace(/0+$/,'');const whole=a.replace(/^0+(?=\d)/,'');return (v.startsWith('-')&&(whole!=='0'||f)?'-':'')+whole+(f?'.'+f:'');}
function required(v,k,positive=false){if(v==null||positive&&v==='0')fail('Valore '+(positive?'positivo ':'')+'obbligatorio: '+k+'.');}
function master(db){const rows=db.prepare('SELECT * FROM instruments ORDER BY id LIMIT 101').all();if(rows.length>100)fail('Limite anagrafica raggiunto.',409);return rows.map(r=>({...r,indexed:['BTP Italia','BTP€i'].includes(r.structure)}));}
function rows(db){const r=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all();if(r.length>2000)fail('Limite registro raggiunto.',409);return r;}
function resolve(row){const {cached_json,...r}=row;if(r.import_batch_id==null)return r;if(typeof cached_json!=='string')fail('Archivio storico incompleto.',409);return historicalMovement(r,JSON.parse(cached_json));}
function validate(db,body,now){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!fields.includes(k)))fail('Campi non riconosciuti.');
 const v=Object.fromEntries(fields.map(k=>[k,body[k]??null]));
 v.operation_date=civil(v.operation_date,true);v.settlement_date=civil(v.settlement_date);
 if(v.operation_date>today(now))fail('Registrare solo operazioni già effettuate.');
 if(v.settlement_date&&v.settlement_date<v.operation_date)fail('Data valuta precedente alla data operazione.');
 if(!operations.includes(v.operation))fail('Tipo movimento non supportato.');
 v.instrument_id=id(v.instrument_id,'Strumento');v.account_id=id(v.account_id,'Conto');
 const i=v.instrument_id==null?null:db.prepare('SELECT * FROM instruments WHERE id=?').get(v.instrument_id);
 if(v.instrument_id!=null&&!i)fail('Strumento non trovato.');
 if(v.account_id!=null){const account=db.prepare('SELECT currency FROM accounts WHERE id=?').get(v.account_id);if(!account)fail('Conto non trovato.');if(account.currency!=='EUR')fail('Conto non EUR: registrazione non supportata.');}
 if(cashManaged(v))fail('Usa il modulo Liquidità per questo movimento.');
 if((trade.has(v.operation)||income.has(v.operation)||v.operation==='Frazionamento')&&!i)fail('Strumento obbligatorio.');
 v.notes=note(v.notes,'Note',500);
 for(const k of numeric)v[k]=number(v[k],k,k==='actual_tax_eur'||k==='quantity'&&v.operation==='Frazionamento');
 const allowed=trade.has(v.operation)?['quantity','price','accrued_eur','commission_eur','tobin_eur','fx_rate','actual_tax_eur','index_ratio','issue_discount_eur']:v.operation==='Frazionamento'?['quantity']:income.has(v.operation)?['amount_eur','actual_tax_eur']:['amount_eur'];
 for(const k of numeric)if(!allowed.includes(k)&&v[k]!=null)fail('Campo non pertinente: '+k+'.');
 if(trade.has(v.operation)){
  for(const k of ['quantity','price'])required(v[k],k,true);
  for(const k of ['commission_eur','tobin_eur'])required(v[k],k);
  if(i.quotation==='% nominale')required(v.accrued_eur,'rateo (anche zero)');
  else if(v.accrued_eur!=null&&v.accrued_eur!=='0')fail('Rateo non pertinente.');
  if(i.currency!=='EUR')required(v.fx_rate,'cambio',true);
  else if(v.fx_rate!=null&&v.fx_rate!=='1')fail('Cambio EUR deve essere 1.');
  if(['BTP Italia','BTP€i'].includes(i.structure))required(v.index_ratio,'coefficiente di indicizzazione',true);
  else if(v.index_ratio!=null&&v.index_ratio!=='1')fail('Coefficiente non pertinente.');
  if(v.fx_rate==='0'||v.index_ratio==='0')fail('Cambio o coefficiente non valido.');
  if(v.operation!=='Acquisto'&&v.tobin_eur!=='0')fail('Tobin in vendita/rimborso da verificare.');
  if(v.issue_discount_eur!=null&&v.issue_discount_eur!=='0'&&(i.quotation!=='% nominale'||v.operation==='Acquisto'))fail('Disaggio non pertinente.');
 }else if(v.operation==='Frazionamento'){required(v.quantity,'variazione quantità');if(v.quantity==='0')fail('Variazione nulla.');}
 else required(v.amount_eur,'importo lordo',true);
 return v;
}
function list(db){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Schema v3: usare il registro custodia di prova.',409);
 const instruments=master(db),all=rows(db),resolved=all.map(resolve),calculations=[];
 replay(instruments,resolved,a=>calculations.push(a));
 return {status:'ready',operations,instruments:instruments.map(i=>({id:i.id,ticker:i.ticker,name:i.name,quotation:i.quotation,currency:i.currency,indexed:i.indexed})),accounts:db.prepare('SELECT id,name,currency FROM accounts ORDER BY name LIMIT 101').all(),items:all.map((raw,j)=>{const {cached_json,...r}=raw;const m=resolved[j];return {id:r.id,revision:revision(r),imported:r.import_batch_id!=null,editable:operations.includes(r.operation)&&!cashManaged(r),sequence:r.sequence_no,fields:Object.fromEntries(fields.map(k=>[k,m[k]??null])),calculation:calculations[j]};}).reverse()};
}
function save(db,body,now=new Date().toISOString()){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Schema v3: usare il registro custodia di prova.',409);
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['id','revision','fields','reason','confirmDuplicate','sequence'].includes(k)))fail('Richiesta non valida.');
 const key=id(body.id,'Movimento');const reason=note(body.reason,'Motivazione',500);
 if(key!=null&&!reason)fail('Motivazione della rettifica obbligatoria.');
 if(body.confirmDuplicate!=null&&typeof body.confirmDuplicate!=='boolean')fail('Conferma duplicato non valida.');
 if(body.sequence!=null&&(!Number.isSafeInteger(body.sequence)||body.sequence<0))fail('Sequenza non valida.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const old=key==null?null:db.prepare('SELECT * FROM movements WHERE id=?').get(key);
  if(key!=null&&!old)fail('Movimento non trovato.',404);
  if(old&&body.revision!==revision(old))fail('Movimento aggiornato altrove. Ricarica prima di modificare.',409);
  if(old&&cashManaged(old))fail('Modifica questo movimento nel modulo Liquidità.',409);
  const v=validate(db,body.fields,now),all=rows(db);
  if(!old&&all.length>=2000)fail('Limite registro raggiunto.',409);
  const equivalent=(a,b)=>a==null&&b==null||String(a??'')===String(b??'')||a!=null&&b!=null&&/^-?\d+(?:\.\d+)?$/.test(String(a))&&/^-?\d+(?:\.\d+)?$/.test(String(b))&&String(a).replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'')===String(b).replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
  const keys=['operation_date','operation','instrument_id','account_id','quantity','price','amount_eur'];
  if(all.some(r=>r.id!==key&&keys.every(k=>equivalent(resolve(r)[k],v[k])))&&(!body.confirmDuplicate||!reason))fail('Possibile duplicato. Conferma e inserisci una motivazione.',409);
  const max=db.prepare('SELECT max(sequence_no) AS n FROM movements WHERE operation_date=?').get(v.operation_date).n;
  const sequence=body.sequence??(old&&old.operation_date===v.operation_date?old.sequence_no:(max??0)+1);
  if(!Number.isSafeInteger(sequence))fail('Sequenza non valida.');
  if(db.prepare('SELECT 1 FROM movements WHERE operation_date=? AND sequence_no=? AND id<>?').get(v.operation_date,sequence,key??-1))fail('Sequenza giornaliera già utilizzata.',409);
  let resultId=key;
  if(old){
   // Import cells remain immutable. The superseded row and its source IDs are retained
   // in audit. Detach the active correction to prevent reuse of cached Excel estimates.
   db.prepare('UPDATE movements SET '+fields.map(k=>k+'=?').join(',')+',sequence_no=?,import_batch_id=NULL,source_row=NULL WHERE id=?').run(...fields.map(k=>v[k]),sequence,key);
  }else resultId=Number(db.prepare('INSERT INTO movements('+fields.join(',')+',sequence_no) VALUES('+fields.map(()=>'?').join(',')+',?)').run(...fields.map(k=>v[k]),sequence).lastInsertRowid);
  // Replay the ENTIRE archive after the proposed change; reject later oversells,
  // account inconsistencies or historical gaps, not just the edited row.
  let accounting;try{accounting=replay(master(db),rows(db).map(resolve));}catch(e){if(e.status)throw e;fail('Operazione incompatibile con lo storico: '+(/Quantità superiore alla posizione|Riconciliare il conto dello strumento|Frazionamento non valido/.test(e.message)?e.message:'riconciliazione necessaria.'),409);}
  const after=db.prepare('SELECT * FROM movements WHERE id=?').get(resultId);
  db.prepare('INSERT INTO audit_log(occurred_at,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?)').run(now,'movement',String(resultId),old?(old.import_batch_id!=null?'correct_imported':'correct'):'create',old?JSON.stringify(old):null,JSON.stringify({movement:after,reason,duplicateConfirmed:body.confirmDuplicate===true}));
  db.exec('COMMIT');return {ok:true,id:resultId,revision:revision(after),storage:'sqlite_local',positions:accounting.positions.length};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={list,save,validate};
