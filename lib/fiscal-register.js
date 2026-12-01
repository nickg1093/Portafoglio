'use strict';
// Fiscal evidence is append-only, versioned in the existing SQLite audit log.
// It never writes actual broker taxes, accounting movements, or imported cells.
const {createHash}=require('node:crypto');
const {reconstruct}=require('./fiscal-ledger');
const {date}=require('./market-store');
const S=10n**18n;
const neutral=new Set(['Frazionamento','Commissione/Spesa','Imposta di bollo','Versamento','Prelievo','Trasferimento uscita','Trasferimento entrata']);
const kinds={Azione:'equity',ETF:'fund',Fondo:'fund',ETC:'etc','Titolo di Stato':'bond',Obbligazione:'bond',Certificato:'derivative'};
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function civil(v){try{return date(v);}catch{fail('Data non valida.');}}
function id(v){if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function str(v,k,required=true){if(v==null||v===''){if(required)fail(k+' obbligatoria.');return null;}if(typeof v!=='string'||v.length>500||/[\u0000-\u001f\u007f]/.test(v)||!v.trim())fail(k+' non valida.');return v.trim();}
function dec(v,k,signed=false,optional=false){if(v==null&&optional)return null;if(typeof v!=='string'||! /^-?\d{1,15}(?:\.\d{1,18})?$/.test(v)||!signed&&v.startsWith('-'))fail(k+': importo non valido.');const [a,b='']=v.replace(/^-/, '').split('.');const f=b.replace(/0+$/,'');return (v.startsWith('-')&&/[1-9]/.test(a+b)?'-':'')+a.replace(/^0+(?=\d)/,'')+(f?'.'+f:'');}
function units(v){const [a,b='']=v.replace(/^-/, '').split('.');return (BigInt(a)*S+BigInt(b.padEnd(18,'0')))*(v.startsWith('-')?-1n:1n);}
function snapshot(db,asOf){
 const instruments=db.prepare('SELECT * FROM instruments ORDER BY id LIMIT 101').all().map(r=>({...r,indexed:['BTP Italia','BTP€i'].includes(r.structure)}));
 const accounts=db.prepare('SELECT * FROM accounts ORDER BY id LIMIT 101').all();
 const rows=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row WHERE m.operation_date<=? ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all(asOf);
 if(instruments.length>100||accounts.length>100||rows.length>2000)fail('Limite archivio raggiunto.',409);
 if(rows.some(r=>r.import_batch_id!=null&&typeof r.cached_json!=='string'))fail('Archivio storico incompleto.',409);
 const prefixes=new Map(),fingerprints=new Map(),master=new Map(instruments.map(i=>[i.id,i]));
 for(const m of rows){const k=m.instrument_id,previous=prefixes.get(k)??hash(master.get(k)??null),next=hash([previous,m]);prefixes.set(k,next);fingerprints.set(m.id,next);}
 return {instruments,accounts,rows,fingerprints};
}
function evidenceHash(c,m){
 return c.fingerprints.get(m.id);
}
function scopeHash(c,a,day){
 return hash([a,c.rows.filter(r=>(r.account_id===a.id||r.account_id==null)&&r.operation_date<=day)]);
}
function records(db,entity){
 const out=db.prepare("SELECT a.* FROM audit_log a JOIN (SELECT entity_id,max(id) id FROM audit_log WHERE entity=? GROUP BY entity_id) b ON a.id=b.id ORDER BY a.id LIMIT 2001").all(entity);
 if(out.length>2000)fail('Limite evidenze fiscali raggiunto.',409);
 return new Map(out.map(a=>[Number(a.entity_id),{...JSON.parse(a.after_json),revision:hash([a.id,a.after_json])}]));
}
function project(db,asOf){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Schema v3: utilizzare rapporti fiscali autonomi.',409);
 civil(asOf);
 const c=snapshot(db,asOf),through=asOf>'2026-12-31'?'2026-12-31':asOf;
 const evidence=records(db,'fiscal_evidence'),certificates=records(db,'fiscal_scope');
 const scopes=[],certs=c.accounts.map(a=>{
  const cert=certificates.get(a.id);
  if(!cert)return {accountId:a.id,name:a.name,certificate:null,status:'missing',losses:null};
  const valid=cert.asOf<=through&&cert.fingerprint===scopeHash(c,a,cert.asOf);
  const uncertain=valid&&c.rows.some(m=>{const ev=evidence.get(m.id);return (m.account_id===a.id||m.account_id==null)&&m.operation_date<=cert.asOf&&!m.settlement_date&&!neutral.has(m.operation)&&m.operation!=='Acquisto'&&!(ev&&ev.fingerprint===evidenceHash(c,m));});
  if(valid&&!uncertain)scopes.push({id:String(a.id),regime:'amministrato',asOf:cert.asOf,losses:cert.losses});
  return {accountId:a.id,name:a.name,certificate:cert,status:uncertain?'blocked':valid?'documented':cert.asOf>through?'outside_period':'stale',losses:null};
 });
 const docs=new Map(),groups=new Map();
 for(const m of c.rows){
  const ev=evidence.get(m.id),valid=ev!=null&&ev.fingerprint===evidenceHash(c,m);
  const fiscalDate=valid?ev.date:m.settlement_date??m.operation_date;
  const entry={m,ev,valid,fiscalDate,sequence:0};
  docs.set(m.id,entry);if(!groups.has(fiscalDate))groups.set(fiscalDate,[]);groups.get(fiscalDate).push(entry);
 }
 // Unknown order comes first, so an unresolved event cannot leave a later
 // same-day certified compensation appearing usable. Each date gets unique
 // replay sequence numbers; the original movement sequence remains separate.
 for(const g of groups.values()){
  const counts=new Map();
  for(const x of g)if(x.valid&&x.m.account_id!=null){const k=x.m.account_id+':'+x.ev.sequence;counts.set(k,(counts.get(k)??0)+1);}
  for(const x of g)if(x.valid&&x.m.account_id!=null&&counts.get(x.m.account_id+':'+x.ev.sequence)>1)x.valid=false;
  g.sort((a,b)=>Number(a.valid)-Number(b.valid)||(a.valid&&b.valid?a.ev.sequence-b.ev.sequence:0)||a.m.operation_date.localeCompare(b.m.operation_date)||a.m.sequence_no-b.m.sequence_no);
  g.forEach((x,j)=>x.sequence=j+1);
 }
 const result=reconstruct({instruments:c.instruments,movements:c.rows,scopes,asOf,deferOutsidePeriod:true,
 profileFor:(_,m)=>{const x=docs.get(m.id);return x.valid?{kind:x.ev.kind,treatment:x.ev.treatment,source:x.ev.source,verified:true}:null;},
 inputFor:m=>{const x=docs.get(m.id);if(!x.valid)return {fiscalSequence:x.sequence};
 const e=x.ev;return {date:e.date,fiscalSequence:x.sequence,scope:m.account_id==null?undefined:String(m.account_id),bases:e.bases,basesConfirmed:true,basesSource:e.source,whiteListShare:e.whiteListShare};}});
 for(const c of certs){const pool=result.pools.find(p=>p.id===String(c.accountId));if(pool&&asOf===through){c.status=pool.blocked?'blocked':'calculated';c.losses=pool.blocked?null:pool.losses;}}
 const rows=[...result.rows,...result.deferred].map(r=>{const x=docs.get(r.movementId);return {...r,evidence:x.ev??null,evidenceStatus:x.valid?'documented':x.ev?'stale':'missing',editable:x.m.instrument_id!=null&&!neutral.has(x.m.operation)&&!!kinds[c.instruments.find(i=>i.id===x.m.instrument_id)?.instrument_type]&&(x.m.operation!=='Acquisto'||kinds[c.instruments.find(i=>i.id===x.m.instrument_id)?.instrument_type]==='bond'),deferred:result.deferred.includes(r)};}).sort((a,b)=>b.fiscalDate.localeCompare(a.fiscalDate)||b.sequence-a.sequence);
 const imported=db.prepare('SELECT * FROM tax_opening_losses ORDER BY origin_year,id LIMIT 2001').all();
 if(imported.length>2000)fail('Limite saldi fiscali importati raggiunto.',409);
 return {...result,rows,certificates:certs,imported,asOf,through,instruments:c.instruments.map(i=>({id:i.id,ticker:i.ticker,name:i.name,kind:kinds[i.instrument_type]??null,type:i.instrument_type})),accounts:c.accounts.map(a=>({id:a.id,name:a.name,intermediary:a.intermediary,currency:a.currency}))};
}
function list(db,{now=new Date().toISOString(),asOf=today(now)}={}){
 if(civil(asOf)>today(now))fail('Data futura non consentita.');
 const r=project(db,asOf);
 return {status:'ready',asOf:r.asOf,through:r.through,instruments:r.instruments,accounts:r.accounts,rows:r.rows,annual:r.annual,certificates:r.certificates,imported:r.imported};
}
function audit(db,entity,key,old,after,now){
 db.prepare('INSERT INTO audit_log(occurred_at,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?)').run(now,entity,String(key),old?'update':'create',old?JSON.stringify(old):null,JSON.stringify(after));
}
function validateEvidence(b,m,i,asOf){
   const day=civil(b.date);if(day<m.operation_date||day>asOf||day<'2021-01-01')fail('Data fiscale fuori intervallo.');
 if(!Number.isSafeInteger(b.sequence)||b.sequence<1||b.sequence>1000000)fail('Ordine fiscale documentato non valido.');
 const kind=kinds[i.instrument_type],treatment=b.treatment;
 if(b.kind!==kind||!(kind==='fund'?treatment==='fund':kind==='bond'?['ordinary','public'].includes(treatment):treatment==='ordinary')||treatment==='public'&&i.instrument_type!=='Titolo di Stato')fail('Classificazione incoerente con anagrafica.');
 const capital=dec(b.capital,'Reddito di capitale',false,true),other=dec(b.other,'Reddito diverso',true,true),adjustment=dec(b.adjustment,'Conguaglio',true,true);
 const sale=['Vendita','Rimborso'].includes(m.operation);
 if(m.operation==='Acquisto'&&(capital!=null||other!=null||kind!=='bond'||adjustment==null))fail('Acquisto: solo conguaglio obbligazionario documentato.');
 if(sale&&kind==='bond'&&(other==null||capital==null&&adjustment==null))fail('Cessione obbligazionaria: basi capitale/conguaglio e diversa richieste, anche zero.');
 if(kind==='fund'&&sale&&((capital==null)===(other==null)||other!=null&&units(other)>0n))fail('OICR: indicare solo guadagno di capitale o perdita diversa.');
 if(sale&&!['fund','bond'].includes(kind)&&(other==null||capital!=null))fail('Cessione: base diversa richiesta.');
 if(adjustment!=null&&kind!=='bond')fail('Conguaglio non pertinente.');
 if(!sale&&m.operation!=='Acquisto'&&(kind==='derivative'?other==null||capital!=null:capital==null||other!=null||adjustment!=null))fail('Natura del provento incoerente.');
 const share=dec(b.whiteListShare,'Quota white list',false,kind!=='fund');
 if(share!=null&&(kind!=='fund'||units(share)>S))fail('Quota white list non pertinente o fuori intervallo.');
 return {date:day,sequence:b.sequence,kind,treatment,bases:Object.fromEntries(Object.entries({capital,other,adjustment}).filter(([,v])=>v!=null)),whiteListShare:share};
}
function save(db,b,now=new Date().toISOString()){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Schema v3: utilizzare rapporti fiscali autonomi.',409);
 const asOf=today(now);if(asOf<'2021-01-01'||asOf>'2026-12-31')fail('Periodo fiscale non verificato: scrittura sospesa.',409);
 db.exec('BEGIN IMMEDIATE');
 try{
  const c=snapshot(db,asOf);
  if(b?.action==='evidence'){
   obj(b,['action','id','revision','movementFingerprint','date','sequence','kind','treatment','capital','other','adjustment','whiteListShare','source','reason']);
   const m=c.rows.find(r=>r.id===id(b.id)),i=m&&c.instruments.find(i=>i.id===m.instrument_id);
   if(!m||!i||neutral.has(m.operation)||!kinds[i.instrument_type])fail('Movimento non gestibile.',404);
   const fingerprint=evidenceHash(c,m);
   if(b.movementFingerprint!==fingerprint)fail('Movimento o storico cambiato: ricaricare.',409);
   const old=records(db,'fiscal_evidence').get(m.id);
   if((old?.revision??null)!==(b.revision??null))fail('Evidenza aggiornata altrove.',409);
   const reason=str(b.reason,'Motivazione',!!old),source=str(b.source,'Fonte documentale');
   const values=validateEvidence(b,m,i,asOf);
   for(const [otherId,e] of records(db,'fiscal_evidence')){const x=c.rows.find(r=>r.id===otherId);if(otherId!==m.id&&x&&x.account_id===m.account_id&&e.fingerprint===evidenceHash(c,x)&&e.date===values.date&&e.sequence===b.sequence)fail('Ordine fiscale già utilizzato nel rapporto.',409);}
   audit(db,'fiscal_evidence',m.id,old,{fingerprint,...values,source,reason},now);
  }else if(b?.action==='scope'){
   obj(b,['action','id','revision','accountFingerprint','asOf','losses','source','reason']);
   const a=c.accounts.find(x=>x.id===id(b.id));if(!a||a.currency!=='EUR')fail('Rapporto EUR non trovato.',404);
   if(b.accountFingerprint!==hash(a))fail('Conto cambiato: ricaricare.',409);
   const old=records(db,'fiscal_scope').get(a.id);
   if((old?.revision??null)!==(b.revision??null))fail('Certificazione aggiornata altrove.',409);
   const day=civil(b.asOf),y=Number(day.slice(0,4));if(day>asOf||day<'2020-12-31')fail('Data certificazione fuori intervallo.');
   if(!Array.isArray(b.losses)||b.losses.length>5)fail('Massimo cinque annualità.');
   const seen=new Set(),losses=b.losses.map(l=>{obj(l,['year','remaining']);if(!Number.isInteger(l.year)||l.year>y||l.year+4<y||seen.has(l.year))fail('Anno minusvalenze non valido.');seen.add(l.year);return {year:l.year,remaining:dec(l.remaining,'Residuo normalizzato')};}).sort((a,b)=>a.year-b.year);
   audit(db,'fiscal_scope',a.id,old,{asOf:day,losses,source:str(b.source,'Fonte certificazione'),reason:str(b.reason,'Motivazione',!!old),fingerprint:scopeHash(c,a,day)},now);
  }else fail('Azione non valida.');
  // Validate all fiscal evidence together before commit. No changes to ledger.
  project(db,asOf);db.exec('COMMIT');return {ok:true,storage:'sqlite_local'};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
function monetaryTotals(rows){
 const value=xs=>{if(!xs.length)return null;const n=xs.reduce((a,v)=>a+units(v),0n),u=n<0n?-n:n,f=(u%S).toString().padStart(18,'0').replace(/0+$/,'');return (n<0n?'-':'')+u/S+(f?'.'+f:'');};
 return [...new Set(rows.filter(r=>!r.deferred).map(r=>r.fiscalDate.slice(0,4)))].sort().map(year=>{const ys=rows.filter(r=>!r.deferred&&r.fiscalDate.startsWith(year+'-'));const ftt=ys.filter(r=>r.fttActual!=null),legacy=ys.filter(r=>r.fttLegacy!=null),stamp=ys.filter(r=>r.operation==='Imposta di bollo'&&r.gross!=null);return {year,ftt:value(ftt.map(r=>r.fttActual)),fttCount:ftt.length,fttLegacy:value(legacy.map(r=>r.fttLegacy)),stamp:value(stamp.map(r=>r.gross.startsWith('-')?r.gross.slice(1):r.gross)),stampCount:stamp.length};});
}
function dashboard(db,opts={}){
 const r=list(db,opts),c=snapshot(db,r.asOf);
 r.rows=r.rows.map(x=>({...x,movementFingerprint:evidenceHash(c,c.rows.find(m=>m.id===x.movementId))}));
 r.certificates=r.certificates.map(x=>({...x,accountFingerprint:hash(c.accounts.find(a=>a.id===x.accountId))}));r.costs=monetaryTotals(r.rows);
 return r;
}
module.exports={dashboard,project,save,validateEvidence};
