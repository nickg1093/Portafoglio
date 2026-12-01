'use strict';
// Versioned contractual evidence on the isolated v3 archive. Append-only audit
// records; candidate versions are NOT applied to the operational master or replay.
const {createHash}=require('node:crypto'),{date}=require('./market-store');
const catalogue=require('./instrument-catalogue');
const ENTITY='instrument_version_v1',MAX=100;
const identity=['ticker','isin_held','instrument_type','quotation','currency'];
const mutable=['isin_quote','asset_class','market_url','structure','coupon_rate','coupons_per_year','maturity_date','accrual_start','issue_price','nominal_unit','loyalty_rate','early_redemption_date','base_index','buy_commission','sell_commission','whitelist_share','ter','target_weight'];
const keys=[...identity,...mutable];
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function fail(s,status=400){const e=Error(s);e.status=status;throw e;}
function obj(v,allowed){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k)))fail('Campi non riconosciuti.');}
function key(v){if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function day(v){if(typeof v!=='string')fail('Data non valida.');try{return date(v);}catch{fail('Data non valida.');}}
function str(v,k,max=500){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(k+' non valido.');return v.trim();}
function schema(db){if(db.prepare('PRAGMA user_version').get().user_version!==3)fail('Copia v3 richiesta.',409);}
const terms=r=>Object.fromEntries(keys.map(k=>[k,r[k]??null]));
function master(db,id){
 const r=db.prepare('SELECT * FROM instruments WHERE id=?').get(key(id));
 if(!r)fail('Strumento non trovato.',404);
 const plans=db.prepare('SELECT date_from,date_to,annual_rate,notes FROM coupon_plans WHERE instrument_id=? ORDER BY date_from LIMIT 61').all(id);
 if(plans.length>60)fail('Piano cedolare oltre limite.',409);
 const snapshot={fields:terms(r),plans};
 return {r,snapshot,digest:hash(snapshot)};
}
function read(db,id){
 schema(db);const m=master(db,id),rows=db.prepare('SELECT id,occurred_at,actor,action,after_json FROM audit_log WHERE entity=? AND entity_id=? ORDER BY id LIMIT 101').all(ENTITY,String(id));
 if(rows.length>MAX)fail('Limite versioni raggiunto.',409);
 const versions=[];let last=null;
 for(const row of rows){
  let x;try{x=JSON.parse(row.after_json);}catch{fail('Registro versioni non interpretabile.',409);}
  if(!x||!x.payload||x.digest!==hash(x.payload))fail('Integrità versione non confermata.',409);
  const p=x.payload;
  if(p.instrumentId!==id||p.previous!==(last?.digest??null)||p.actor!==row.actor||p.action!==row.action||p.recordedAt!==row.occurred_at||!['baseline','change','correction'].includes(p.action))fail('Catena versioni non coerente.',409);
  if(!last?p.action!=='baseline':p.action==='baseline'||p.effectiveFrom<last.effectiveFrom||p.action==='change'&&p.effectiveFrom===last.effectiveFrom||p.action==='correction'&&p.effectiveFrom!==last.effectiveFrom||p.action==='correction'&&last.action==='baseline')fail('Sequenza versioni non coerente.',409);
  if(last&&p.masterDigest!==last.masterDigest)fail('Riferimento anagrafico non coerente.',409);
  versions.push(last={...p,digest:x.digest,auditId:row.id});
 }
 const revision=hash([m.digest,versions.map(v=>v.digest)]);
 return {master:m,versions,revision,masterConsistent:!versions.length||versions[0].masterDigest===m.digest};
}
function output(db,id,{asOf=today(new Date().toISOString()),recordedThrough=null}={}){
 asOf=day(asOf);if(recordedThrough!=null&&(!Number.isSafeInteger(recordedThrough)||recordedThrough<0))fail('Revisione temporale non valida.');
 const r=read(db,id),visible=r.versions.filter(v=>recordedThrough==null||v.auditId<=recordedThrough);
 const candidate=!r.masterConsistent?null:visible.filter(v=>v.effectiveFrom<=asOf).at(-1)??null;
 return {status:r.masterConsistent?'staging':'blocked',schema:3,instrumentId:id,ticker:r.master.r.ticker,name:r.master.r.name,asOf,recordedThrough,revision:r.revision,masterConsistent:r.masterConsistent,master:r.master.snapshot,versions:r.versions,candidate,operationalVersion:null,applied:false,certified:false,productionReady:false};
}
function list(db,id,options={}){
 db.exec('BEGIN');try{const r=output(db,id,options);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}
}
function plan(db,b,now){
 obj(b,['instrumentId','revision','action','effectiveFrom','fields','plans','source','reason','actor']);
 const id=key(b.instrumentId),r=read(db,id),last=r.versions.at(-1),action=b.action;
 if(b.revision!==r.revision)fail('Archivio cambiato: rigenerare anteprima.',409);
 if(!r.masterConsistent)fail('Anagrafica di riferimento modificata: riconciliazione obbligatoria.',409);
 if(r.versions.length>=MAX)fail('Limite versioni raggiunto.',409);
 if(!['baseline','change','correction'].includes(action))fail('Azione non valida.');
 const source=str(b.source,'Fonte documentale'),reason=str(b.reason,'Motivazione'),actor=str(b.actor,'Operatore',160),effectiveFrom=day(b.effectiveFrom),current=today(now);
 if(effectiveFrom<'1900-01-01'||effectiveFrom>String(Number(current.slice(0,4))+10)+'-12-31')fail('Decorrenza fuori intervallo.');
 let snapshot;
 if(action==='baseline'){
  if(last||b.fields!=null||b.plans!=null)fail('La base iniziale acquisisce solo le condizioni già archiviate.',409);
  const m=db.prepare('SELECT min(operation_date) d FROM movements WHERE instrument_id=?').get(id).d;
  const e=db.prepare('SELECT min(payment_date) d FROM calendar_events WHERE instrument_id=?').get(id).d;
  const earliest=[m,e,current].filter(Boolean).sort()[0];
  if(effectiveFrom>earliest)fail('La base iniziale deve coprire lo storico già registrato.');
  snapshot=r.master.snapshot;
 }else{
  if(!last)fail('Documentare prima la base iniziale.',409);
  if(action==='change'&&effectiveFrom<=last.effectiveFrom)fail('La nuova decorrenza deve essere successiva alla precedente.');
  if(action==='correction'&&(last.action==='baseline'||effectiveFrom!==last.effectiveFrom))fail('Rettifica ammessa solo sull’ultima versione non iniziale, con identica decorrenza.');
  obj(b.fields??{},mutable);
  const merged={...last.snapshot.fields,...b.fields,name:r.master.r.name};
  // Legacy reference does not define custody; not part of versioned terms.
  if(merged.coupons_per_year!=null)merged.coupons_per_year=String(merged.coupons_per_year);
  const validated=catalogue.validate(merged,db),plans=catalogue.validatePlans(b.plans??last.snapshot.plans,validated);
  snapshot={fields:terms(validated),plans};
  if(hash(snapshot)===hash(last.snapshot))fail('Nessuna variazione da documentare.');
 }
 const content={instrumentId:id,action,effectiveFrom,masterDigest:r.master.digest,previous:last?.digest??null,snapshot,source,reason,actor};
 const approval=hash([r.revision,content]);
 return {status:'ready',approval,revision:r.revision,before:last?.snapshot??null,after:snapshot,content,applied:false,certified:false,productionReady:false};
}
function preview(db,b,now=new Date().toISOString()){
 db.exec('BEGIN');try{const r=plan(db,b,now);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}
}
function commit(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.',409);
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,b,now);if(p.approval!==approval)fail('Conferma non corrispondente all’anteprima.',409);
  const recordedAt=new Date(now).toISOString(),payload={...p.content,recordedAt},digest=hash(payload);
  const result=db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?,?)').run(recordedAt,payload.actor,ENTITY,String(payload.instrumentId),payload.action,null,JSON.stringify({payload,digest}));
  const r=read(db,payload.instrumentId);if(!r.masterConsistent||r.versions.at(-1).digest!==digest)fail('Catena dopo scrittura non coerente.',409);
  db.exec('COMMIT');return {ok:true,status:'staged',auditId:Number(result.lastInsertRowid),digest,applied:false,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
// Caller owns a read snapshot (diagnostics).
function diagnostics(db){
 schema(db);
 const rows=db.prepare('SELECT DISTINCT entity_id FROM audit_log WHERE entity=? ORDER BY entity_id LIMIT 101').all(ENTITY);
 if(rows.length>100)fail('Limite registri versioni raggiunto.',409);
 return rows.map(({entity_id})=>{const id=Number(entity_id);try{if(String(id)!==entity_id)throw Error();const r=read(db,id);return {id,status:r.masterConsistent?'pending':'blocked',count:r.versions.length};}catch{return {id:Number.isSafeInteger(id)?id:null,status:'blocked',count:null};}});
}
module.exports={list,preview,commit,diagnostics,ENTITY};
