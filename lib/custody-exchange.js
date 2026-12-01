'use strict';
// v3 incremental import: the same bounded parser/validator, explicit custody,
// full chronological replay, and a single transaction for movements + mapping.
const {createHash}=require('node:crypto');
const shared=require('./portfolio-exchange');
const {validate}=require('./movement-register');
const custody=require('./custody-ledger');
const {inventory}=require('./custody-register');
const {context}=require('./custody-accounting');
const {value}=require('./custody-summary');
const fiscal=require('./custody-fiscal');
const columns=[...shared.columns,'deposito_id','fonte_documentale'];
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const ops=new Set(['Acquisto','Vendita','Rimborso','Cedola','Dividendo','Premio fedeltà','Altro provento','Commissione/Spesa','Imposta di bollo','Frazionamento']);
function fail(s,status=400){const e=Error(s);e.status=status;throw e;}
function str(v,name,max=500){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(name+' non valido.');return v.trim();}
function key(v){const id=shared.int(v);if(id<1)fail('Identificativo non valido.');return id;}
const decode=(format,encoded)=>shared.decode(format,encoded,columns);
const templateXlsx=()=>shared.templateXlsx(columns);
function signature(m,deposit){return hash([shared.signature(m),deposit]);}
function build(db,file,meta,now){
 if(!file||!['csv','xlsx'].includes(file.format)||!/^[a-f0-9]{64}$/.test(file.sha??'')||!Array.isArray(file.rows)||!file.rows.length||file.rows.length>250)fail('Lotto non valido.');
 const actor=str(meta?.actor,'Operatore',160),reason=str(meta?.reason,'Motivazione');
 const c=context(db),errors=[],items=[],seen=new Set(c.entries.map(e=>signature(e.movement,e.mapping?.deposit_id??null))),sequences=new Set(c.entries.map(e=>e.movement.operation_date+':'+e.movement.sequence_no));
 if(db.prepare("SELECT 1 FROM audit_log WHERE entity IN ('movement_import','custody_import') AND entity_id=? LIMIT 1").get(file.sha))errors.push({row:0,message:'File già importato.'});
 if(c.entries.length+file.rows.length>2000)errors.push({row:0,message:'Limite registro raggiunto.'});
 const names=db.prepare('PRAGMA table_info(movements)').all().map(r=>r.name);
 const last=db.prepare('SELECT max(id) n FROM movements').get().n??0;
 if(!Number.isSafeInteger(last+file.rows.length))fail('Identificativo registro non disponibile.',409);
 for(let j=0;j<file.rows.length;j++){
  try{
   const a=file.rows[j];if(!Array.isArray(a)||a.length!==columns.length||a.some(v=>typeof v!=='string'||v.length>500)||a.every(v=>v===''))fail('Riga non valida.');
   const v={};shared.fields.forEach((k,i)=>{const x=a[i];if(k==='instrument_id'){const ins=c.instruments.find(z=>z.ticker===x);if(!ins)fail('Ticker non presente in anagrafica.');v[k]=ins.id;}
    else if(k==='account_id')v[k]=x?key(x):null;else if(k==='sequence_no')v[k]=shared.int(x);else if(k.endsWith('_date'))v[k]=shared.italianDate(x);else if(shared.numeric.has(k))v[k]=shared.number(x);else v[k]=x||null;});
   const {sequence_no,...input}=v,m=validate(db,input,now);
   if(m.operation==='Frazionamento')fail('Usare il registro dedicato degli eventi societari.');
   if(!ops.has(m.operation)||m.instrument_id==null)fail('Usare il registro monetario dedicato per flussi di sola cassa.');
   const depositId=key(a[shared.columns.length]),source=str(a[shared.columns.length+1],'Fonte documentale');
   const d=c.deposits.find(x=>x.id===depositId);if(!d)fail('Deposito inesistente.');
   if(m.operation!=='Frazionamento'&&m.account_id==null)fail('Conto monetario obbligatorio.');
   if(m.account_id!=null){const link=c.accountLinks.find(x=>x.account_id===m.account_id);if(!link||link.intermediary_id!==d.intermediary_id)fail('Conto e deposito non documentati presso lo stesso intermediario.');}
   const sig=signature(m,depositId),seq=m.operation_date+':'+sequence_no;
   if(seen.has(sig))fail('Possibile duplicato nel deposito: verificare separatamente.');
   if(sequences.has(seq))fail('Sequenza giornaliera già utilizzata.');
   seen.add(sig);sequences.add(seq);
   const id=last+j+1,values={...m,id,sequence_no,import_batch_id:null,source_row:null};
   const raw=Object.fromEntries(names.map(k=>[k,values[k]??null])),revision=custody.revision(raw);
   items.push({row:j+2,movement:raw,revision,mapping:{movement_id:id,deposit_id:depositId,movement_revision:revision,source,recorded_at:new Date(now).toISOString()}});
  }catch(e){errors.push({row:j+2,message:e.status?e.message:'Riga non valida.'});}
 }
 let after=null;
 if(!errors.length){
  try{after=custody.replayCustody(c.instruments,[...c.entries,...items].sort((a,b)=>a.movement.operation_date.localeCompare(b.movement.operation_date)||a.movement.sequence_no-b.movement.sequence_no),c);}
  catch(e){errors.push({row:0,message:'Lotto incompatibile con lo storico: '+({CUSTODY_PARTIAL_INSTRUMENT_MAPPING:'associare l’intero storico del titolo.',CUSTODY_STALE_MAPPING:'associazione storica da riconfermare.'}[e.message]??'verificare quantità, depositi e sequenze.')});}
 }
 const approval=hash([file.sha,c.revision,actor,reason,items.map(x=>[x.row,x.movement,x.mapping.deposit_id,x.mapping.source])]);
 return {status:errors.length?'blocked':'ready',sha:file.sha,approval,archiveRevision:c.revision,actor,reason,count:file.rows.length,items,errors,positions:after?.positions??[],aggregate:after?.aggregate??[],accountFlows:after?.accountFlows??[],issues:after?.issues??[],certified:false,productionReady:false};
}
function preview(db,file,meta,now=new Date().toISOString()){
 db.exec('BEGIN');try{const p=build(db,file,meta,now);db.exec('COMMIT');return p;}catch(e){db.exec('ROLLBACK');throw e;}
}
function commit(db,file,meta,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.',409);
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=build(db,file,meta,now);
  if(p.status!=='ready')fail('Importazione bloccata: '+p.errors[0].message,409);
  if(approval!==p.approval)fail('Archivio o piano cambiato: ripetere l’anteprima.',409);
  const fields=Object.keys(p.items[0].movement),insert=db.prepare('INSERT INTO movements('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')'),map=db.prepare('INSERT INTO movement_custody(movement_id,deposit_id,movement_revision,source,recorded_at) VALUES(?,?,?,?,?)');
  for(const x of p.items){
   insert.run(...fields.map(k=>x.movement[k]));
   const raw=db.prepare('SELECT * FROM movements WHERE id=?').get(x.movement.id);
   if(custody.revision(raw)!==x.revision)fail('Revisione movimento non coerente.',409);
   const m=x.mapping;map.run(m.movement_id,m.deposit_id,m.movement_revision,m.source,m.recorded_at);
  }
  const r=custody.inspect(db);
  if(hash([r.positions,r.aggregate,r.accountFlows,r.issues])!==hash([p.positions,p.aggregate,p.accountFlows,p.issues]))fail('Replay dopo scrittura non coerente.',409);
  if(db.prepare('PRAGMA foreign_key_check').get())fail('Relazioni SQLite incoerenti.',409);
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(now,p.actor,'custody_import',file.sha,'create',JSON.stringify({format:file.format,sha:file.sha,rows:p.items.map(x=>({row:x.row,id:x.movement.id,depositId:x.mapping.deposit_id,source:x.mapping.source,movementRevision:x.revision})),reason:p.reason,approval}));
  db.exec('COMMIT');return {ok:true,status:'staged',count:p.items.length,sha:file.sha,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
function info(db){
 const c=inventory(db);
 return {status:'staging',schema:3,columns,maxRows:250,limit:512*1024,revision:c.revision,instruments:c.instruments,accounts:c.accounts,deposits:c.deposits,relationships:c.relationships,batches:db.prepare("SELECT entity_id AS sha,occurred_at AS time,after_json FROM audit_log WHERE entity='custody_import' ORDER BY id DESC LIMIT 20").all().map(a=>({sha:a.sha,time:a.time,count:JSON.parse(a.after_json).rows.length})),productionReady:false};
}
function exportCsv(db,kind,{now=new Date().toISOString()}={}){
 if(kind==='template')return shared.csv(columns,[]);
 const {csv,dt}=shared;
 db.exec('BEGIN');
 try{
  const c=context(db),r=custody.replayCustody(c.instruments,c.entries,c),names=new Map(c.instruments.map(i=>[i.id,i.ticker]));
  let result;
  if(kind==='movements')result=csv([...columns,'id_registro','origine_excel','flusso_lordo','flusso_netto_effettivo','stato_associazione'],c.entries.map((e,j)=>[...shared.fields.map(k=>k==='instrument_id'?names.get(e.movement[k]):k.endsWith('_date')?dt(e.movement[k]):e.movement[k]),e.mapping?.deposit_id,e.mapping?.source,e.movement.id,e.movement.import_batch_id!=null?'Sì':'No',r.calculations[j].gross,r.calculations[j].net,e.mapping?'Documentata':e.movement.instrument_id==null?'Non pertinente':'Non documentata']),[1,4,6,7,8,9,10,11,12,13,15,16,17,19,21,22]);
  else if(kind==='positions'){const v=value(db,c,{now});result=csv(['data','ticker','strumento','deposito_id','rapporto_fiscale_id','quantita','costo_eur','valore_eur','stato','plus_minus_latente'],v.positions.map(p=>[dt(v.asOf),p.ticker,p.name,p.depositId,p.fiscalRelationshipId,p.quantity,p.cost,p.value,p.status,p.unrealized]),[3,4,5,6,7,9]);}
  else if(kind==='fiscal'){const v=fiscal.project(db,new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)));result=csv(['id_movimento','data_fiscale','operazione','strumento_id','conto_id','deposito_id','rapporto_fiscale_id','imposta_registrata','imposta_calcolata','minus_usate','minus_create','stato','evidenza','fuori_periodo'],v.rows.map(x=>[x.movementId,dt(x.fiscalDate),x.operation,x.instrumentId,x.accountId,x.depositId,x.relationshipId,x.actual,x.estimated,x.used,x.created,x.status,x.evidenceStatus,x.deferred?'Sì':'No']),[0,3,4,5,6,7,8,9,10]);}
  else if(kind==='custody'){const inv=inventory(db);result=csv(['id_movimento','data_operazione','strumento_id','conto_id','deposito_id','fonte','stato','revisione'],inv.movements.map(m=>[m.id,dt(m.date),m.instrumentId,m.accountId,m.depositId,m.mappingSource,m.mappingStale?'Da riconfermare':m.depositId==null?'Non documentata':'Documentata',m.revision]),[0,2,3,4]);}
  else if(kind==='settings')result=shared.exportCsv(db,'settings',{now});
  else fail('Esportazione non supportata.');
  db.exec('COMMIT');return result;
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={columns,decode,templateXlsx,preview,commit,info,exportCsv};
