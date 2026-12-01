'use strict';
// Versioned contractual evidence on the isolated v3 archive. Append-only audit
// records; candidate versions are NOT applied to the operational master or replay.
const {createHash}=require('node:crypto'),{date}=require('./market-store');
const catalogue=require('./instrument-catalogue');
const ENTITY='instrument_version_v1',ACTIVATION='instrument_version_activation_v1',MAX=100;
const supported=new Set(['isin_quote','market_url','ter','coupon_rate']);
const {instrumentAdapter}=require('./market-db-history'),{periodo,dateCedole}=require('./strutture');
const {borsaSpec,priceKey}=require('./market/quotes');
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
 const activations=[],activated=new Set();
 const activationRows=db.prepare('SELECT id,occurred_at,actor,action,after_json FROM audit_log WHERE entity=? AND entity_id=? ORDER BY id LIMIT 101').all(ACTIVATION,String(id));
 if(activationRows.length>MAX)fail('Limite attivazioni raggiunto.',409);
 for(const row of activationRows){
  let x;try{x=JSON.parse(row.after_json);}catch{fail('Attivazione non interpretabile.',409);}
  const p=x?.payload,v=versions.find(v=>v.digest===p?.versionDigest);
  if(!p||hash(p)!==x.digest||!v||p.instrumentId!==id||p.actor!==row.actor||p.recordedAt!==row.occurred_at||row.action!=='activate'||p.previous!==(activations.at(-1)?.digest??null)||v.auditId>=row.id||activated.has(v.digest)||v.auditId<=(activations.at(-1)?.versionAuditId??0)||!canApply(m.snapshot,v.snapshot,versions.filter(x=>x.effectiveFrom<v.effectiveFrom&&x.auditId<v.auditId&&activated.has(x.digest)).at(-1)?.snapshot??m.snapshot,v.effectiveFrom))fail('Catena attivazioni non coerente.',409);
  activated.add(v.digest);activations.push({...p,digest:x.digest,auditId:row.id,versionAuditId:v.auditId});
 }
 const revision=hash([m.digest,versions.map(v=>v.digest),activations.map(v=>v.digest)]);
 return {master:m,versions,activations,revision,masterConsistent:!versions.length||versions[0].masterDigest===m.digest};
}
// Compare with the original master, not merely the preceding candidate.
function canApply(base,next,previous=base,effectiveFrom=null){
 if(!keys.every(k=>supported.has(k)||base.fields[k]===next.fields[k]))return false;
 const a=previous.fields,b=next.fields;
 if(a.coupon_rate===b.coupon_rate&&hash(previous.plans)===hash(next.plans))return true;
 if(!['Fisso','Step-up'].includes(b.structure)||b.quotation!=='% nominale'||!effectiveFrom||!b.accrual_start||!b.maturity_date||effectiveFrom<b.accrual_start||effectiveFrom>=b.maturity_date)return false;
 try{
  const ins=instrumentAdapter(b,next.plans),d=new Date(effectiveFrom+'T00:00:00Z'),p=periodo(ins,d);
  if(!p||+p.inizio!==+d||!Number.isSafeInteger(ins.frq)||ins.frq<1||12%ins.frq!==0)return false;
  if((ins.scad-ins.emis)/86400000*ins.frq/365>390)return false;
  if(b.structure==='Fisso')return !next.plans.length&&!previous.plans.length&&typeof b.coupon_rate==='string';
  if(a.coupon_rate!==b.coupon_rate)return false;
  const before=instrumentAdapter(a,previous.plans);
  const rate=(i,start,end)=>{const plans=i.piano.filter(p=>p.dal<=start&&start<p.al);return plans.length===1&&plans[0].al>=end?plans[0].tasso:null;};
  for(const c of dateCedole(ins,ins.emis)){
   const start=ins.emis>c.prev?ins.emis:c.prev,newRate=rate(ins,start,c.data);
   if(newRate==null||start<d&&newRate!==rate(before,start,c.data))return false;
  }
  return true;
 }catch{return false;}
}
function resolved(r,asOf,cutoff=null){
 const visible=r.versions.filter(v=>cutoff==null||v.auditId<=cutoff);
 const candidate=visible.filter(v=>v.effectiveFrom<=asOf).at(-1)??null;
 const activated=new Set(r.activations.filter(a=>cutoff==null||a.auditId<=cutoff).map(a=>a.versionDigest));
 const active=visible.filter(v=>v.effectiveFrom<=asOf&&activated.has(v.digest)).at(-1)??null;
 // An effective candidate is never silently replaced by old contractual data.
 const blocked=!r.masterConsistent||!!candidate&&candidate.digest!==active?.digest;
 return {candidate,active,blocked};
}
function output(db,id,{asOf=today(new Date().toISOString()),recordedThrough=null}={}){
 asOf=day(asOf);if(recordedThrough!=null&&(!Number.isSafeInteger(recordedThrough)||recordedThrough<0))fail('Revisione temporale non valida.');
 const r=read(db,id),s=resolved(r,asOf,recordedThrough);
 return {status:r.masterConsistent?'staging':'blocked',schema:3,instrumentId:id,ticker:r.master.r.ticker,name:r.master.r.name,asOf,recordedThrough,revision:r.revision,masterConsistent:r.masterConsistent,master:r.master.snapshot,versions:r.versions,activations:r.activations,candidate:r.masterConsistent?s.candidate:null,operationalVersion:s.blocked?null:s.active,applied:!!s.active&&!s.blocked,valuationBlocked:s.blocked,certified:false,productionReady:false};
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
function activationPlan(db,b){
 obj(b,['instrumentId','revision','versionDigest','source','reason','actor','confirmEquivalent']);
 const r=read(db,key(b.instrumentId)),v=r.versions.find(x=>x.digest===b.versionDigest);
 if(b.revision!==r.revision||!r.masterConsistent)fail('Archivio cambiato o incoerente.',409);
 if(!v||r.versions.some(x=>x.effectiveFrom===v.effectiveFrom&&x.auditId>v.auditId)||v.auditId<=(r.activations.at(-1)?.versionAuditId??0))fail('Attivare una versione corrente, in ordine cronologico.',409);
 const preceding=r.versions.filter(x=>x.effectiveFrom<v.effectiveFrom&&r.activations.some(a=>a.versionDigest===x.digest)).at(-1)?.snapshot??r.master.snapshot;
 if(!canApply(r.master.snapshot,v.snapshot,preceding,v.effectiveFrom))fail('Condizioni economiche o fiscali non ancora supportate, oppure decorrenza cedolare non valida.',409);
 // Earlier unactivated versions with distinct terms would leave a hole in the
 // historical series; do not jump over them. Same-date corrections may supersede.
 const effective=new Map(r.versions.map(x=>[x.effectiveFrom,x]));
 const active=new Set(r.activations.map(x=>x.versionDigest));
 for(const x of effective.values())if(x.effectiveFrom<v.effectiveFrom&&!active.has(x.digest))fail('Attivare prima le versioni storiche precedenti.',409);
 const base=r.master.snapshot.fields,next=v.snapshot.fields;
 let oldKey=null,newKey=null;
 try{oldKey=priceKey(borsaSpec(base));}catch{}
 try{newKey=priceKey(borsaSpec(next));}catch{}
 if((base.isin_quote!==next.isin_quote||base.market_url!==next.market_url)&&(!newKey||b.confirmEquivalent!==true))fail('Documentare esplicitamente equivalenza e quotazione valida.',409);
 const payload={instrumentId:v.instrumentId,versionDigest:v.digest,previous:r.activations.at(-1)?.digest??null,source:str(b.source,'Fonte documentale'),reason:str(b.reason,'Motivazione'),actor:str(b.actor,'Operatore',160),oldKey,newKey};
 return {status:'ready',approval:hash([r.revision,payload]),payload,applied:false,productionReady:false};
}
function previewActivation(db,b){
 db.exec('BEGIN');try{const r=activationPlan(db,b);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}
}
function activate(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.',409);
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=activationPlan(db,b);if(p.approval!==approval)fail('Conferma non corrispondente all’anteprima.',409);
  const payload={...p.payload,recordedAt:new Date(now).toISOString()},digest=hash(payload);
  const a=db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(payload.recordedAt,payload.actor,ACTIVATION,String(payload.instrumentId),'activate',JSON.stringify({payload,digest}));
  read(db,payload.instrumentId);db.exec('COMMIT');return {ok:true,status:'staged',auditId:Number(a.lastInsertRowid),digest,productionReady:false,certified:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
// One resolver per read transaction; load each chain at most once.
function resolver(db){
 const cache=new Map();
 return (i,day)=>{
  if(!cache.has(i.id))try{cache.set(i.id,read(db,i.id));}catch{cache.set(i.id,null);}
  const r=cache.get(i.id);if(!r)return {...i,versionBlocked:true};
  const s=resolved(r,day);
  if(s.blocked)return {...i,versionBlocked:true};
  const snapshot=s.active?.snapshot??r.master.snapshot,f=snapshot.fields;
  return {...i,...Object.fromEntries([...supported].map(k=>[k,f[k]])),versionPlans:snapshot.plans,versionBlocked:false,versionDigest:s.active?.digest??null};
 };
}
// Check every effective boundary, not just sampled dates.
function timeline(db,id,from,to){
 try{
  const r=read(db,id),dates=[from,...new Set(r.versions.map(v=>v.effectiveFrom).filter(d=>d>from&&d<=to))];
  const states=dates.map(d=>resolved(r,d)),keysAt=states.map(s=>{try{return priceKey(borsaSpec(s.active?.snapshot.fields??r.master.snapshot.fields));}catch{return null;}});
  return {blocked:states.some(s=>s.blocked),changed:new Set(keysAt).size>1};
 }catch{return {blocked:true,changed:false};}
}
function economicPending(db,id,to){
 try{const r=read(db,id);if(!r.masterConsistent)return true;
  const latest=[...new Map(r.versions.map(v=>[v.effectiveFrom,v])).values()],active=new Set(r.activations.map(a=>a.versionDigest));let previous=r.master.snapshot;
  for(const x of latest){
   if(x.effectiveFrom>to)break;
   const changed=keys.some(k=>!['isin_quote','market_url','ter'].includes(k)&&x.snapshot.fields[k]!==previous.fields[k])||hash(x.snapshot.plans)!==hash(previous.plans);
   if(changed&&!active.has(x.digest))return true;
   if(active.has(x.digest))previous=x.snapshot;
  }
  return false;}catch{return true;}
}
function diagnostics(db){
 schema(db);
 const rows=db.prepare('SELECT DISTINCT entity_id FROM audit_log WHERE entity IN (?,?) ORDER BY entity_id LIMIT 101').all(ENTITY,ACTIVATION);
 if(rows.length>100)fail('Limite registri versioni raggiunto.',409);
 return rows.map(({entity_id})=>{const id=Number(entity_id);try{if(String(id)!==entity_id)throw Error();const r=read(db,id);return {id,status:!r.masterConsistent?'blocked':r.versions.at(-1)?.digest===r.activations.at(-1)?.versionDigest?'applied':'pending',count:r.versions.length};}catch{return {id:Number.isSafeInteger(id)?id:null,status:'blocked',count:null};}});
}
module.exports={list,preview,commit,previewActivation,activate,resolver,timeline,economicPending,diagnostics,ENTITY};
