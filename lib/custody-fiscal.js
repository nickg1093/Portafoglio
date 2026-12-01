'use strict';
// v3 fiscal register on a staging copy. Evidence and closing snapshots are
// independent of legacy account-based tax records. No writes to cash or trades.
const {createHash}=require('node:crypto');
const custody=require('./custody-ledger');
const {buildFiscalEvent,projectEvents}=require('./fiscal-ledger');
const {validateEvidence}=require('./fiscal-register');
const {date}=require('./market-store');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
const neutral=new Set(['Frazionamento','Commissione/Spesa','Imposta di bollo','Versamento','Prelievo','Trasferimento uscita','Trasferimento entrata','Trasferimento titoli uscita','Trasferimento titoli entrata','Concambio titoli uscita','Concambio titoli entrata','Scissione costo uscita','Scissione titoli entrata','Rimborso parziale capitale',custody.fractionOp,...custody.rightsOps,...custody.bootOps]);
const kinds={Azione:'equity',ETF:'fund',Fondo:'fund',ETC:'etc','Titolo di Stato':'bond',Obbligazione:'bond',Certificato:'derivative'};
const ENT={evidence:'custody_fiscal_evidence',scope:'custody_fiscal_scope',transfer:'custody_fiscal_transfer'};
function fail(s,status=400){const e=Error(s);e.status=status;throw e;}
function civil(v){try{return date(v);}catch{fail('Data non valida.');}}
function id(v){if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function str(v,k,max=500){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(k+' non valido.');return v.trim();}
function dec(v){if(typeof v!=='string'||!/^\d{1,15}(?:\.\d{1,18})?$/.test(v))fail('Residuo normalizzato non valido.');const [a,b='']=v.split('.'),f=b.replace(/0+$/,'');return a.replace(/^0+(?=\d)/,'')+(f?'.'+f:'');}
function records(db,entity){
 const out=db.prepare("SELECT a.* FROM audit_log a JOIN (SELECT entity_id,max(id) id FROM audit_log WHERE entity=? GROUP BY entity_id) b ON a.id=b.id ORDER BY a.id LIMIT 2001").all(entity);
 if(out.length>2000)fail('Limite evidenze fiscali raggiunto.',409);
 return new Map(out.map(a=>[Number(a.entity_id),{...JSON.parse(a.after_json),revision:hash([a.id,a.after_json])}]));
}
function context(db,asOf,overlay=null){
 civil(asOf);
 const c=custody.load(db),entries=(overlay?.entries??c.entries).filter(e=>e.movement.operation_date<=asOf);
 const accounting=custody.replayCustody(c.instruments,entries,{...c,allowRightsPreview:!!overlay,allowFractionPreview:!!overlay,allowBootPreview:!!overlay});
 const basis=require('./custody-transfer-basis').replay(c.instruments,entries,accounting.calculations);
 const master=new Map(c.instruments.map(i=>[i.id,i])),deposits=new Map(c.deposits.map(d=>[d.id,d])),relationships=new Map(c.relationships.map(r=>[r.id,r])),links=new Map(c.accountLinks.map(a=>[a.account_id,a]));
 const raw=db.prepare("SELECT m.id,m.commission_eur,m.tobin_eur,i.cached_json FROM movements m JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row WHERE m.operation_date<=?").all(asOf);
 const imported=new Map(raw.map(r=>[r.id,r]));
 const evidence=records(db,ENT.evidence),certs=records(db,ENT.scope),transfers=records(db,ENT.transfer),prefixes=new Map();
 const rows=entries.map((e,j)=>{
  let m=e.movement;const i=master.get(m.instrument_id),d=deposits.get(e.mapping?.deposit_id),link=links.get(m.account_id);
  // Securities belong to the deposit's fiscal relationship, NOT the cash
  // account's relationship. Cash-only events use the documented cash link.
  const rel=relationships.get(m.instrument_id==null?link?.fiscal_relationship_id:d?.fiscal_relationship_id)??null;
  const legacy=imported.get(m.id);
  if(legacy){const cells=JSON.parse(legacy.cached_json);m={...m,actual_tobin_eur:legacy.tobin_eur,original_tax_eur:cells.AA??null,costsProvisional:['Acquisto','Vendita','Rimborso'].includes(m.operation)&&(legacy.commission_eur==null||legacy.tobin_eur==null)};}
  const k=JSON.stringify([m.instrument_id??null,d?.id??null,m.instrument_id==null?m.account_id:null]);
  // Bind the previous cost-basis chain, source cells, mapping and relation.
  // Never reuse an earlier fiscal basis after an earlier custody correction.
  const fingerprint=hash([prefixes.get(k)??hash(i??null),e.revision,e.mapping??null,d??null,rel,link??null,...(e.transfer?.lifecycle===2?[require('./custody-transfer-parts').fingerprint(e.transfer,m)]:e.transfer?.lifecycle===1?[['lifecycle_v1',e.transfer.out,e.transfer.instrumentId,e.transfer.from,e.transfer.to,e.transfer.date,e.transfer.quantity,e.transfer.cost,e.transfer.sourceRef,...(m.id===e.transfer.out.id?[]:[e.transfer.in,e.transfer.receivedOn,e.transfer.receiptRef])]]:e.transfer?.destinationRelationshipId||e.transfer?.receivedOn?[e.transfer]:[]),...(e.corporate?[e.corporate]:[]),...(e.merger?[e.merger]:[]),...(e.spinoff?[e.spinoff]:[]),...(e.capital?[e.capital]:[]),...(e.rights?[e.rights]:[]),...(e.fraction?[e.fraction,e.fractionFiscal]:[]),...(e.boot?[e.boot,e.bootFiscal]:[])]);
  prefixes.set(k,fingerprint);
  const ev=evidence.get(m.id)??null,disposal=basis.sales.get(m.id)??null,valid=!!ev&&ev.fingerprint===fingerprint&&ev.relationshipId===rel?.id&&rel?.regime==='amministrato'&&(!disposal||ev.bases?.other===disposal.expectedOther&&ev.date===m.settlement_date);
  return {m,i,d,rel,ev,valid,disposal,merger:e.merger??e.spinoff??e.capital??null,rights:e.rights??null,fraction:e.fractionFiscal??e.bootFiscal??null,fingerprint,calculation:accounting.calculations[j],fiscalDate:valid?ev.date:m.settlement_date??m.operation_date};
 });
 // Scope of unknown regime is uncertain even if the institutional identity is known.
 const mayAffect=x=>!!x.rights?.fiscalEffect||!!x.fraction&&x.fraction.taxableOther!=='0'||!neutral.has(x.m.operation)&&x.m.operation!=='Acquisto'&&x.m.operation!=='Interessi conto';
 return {...c,rows,accounting,evidence,certs,transfers,mayAffect,fiscalPositions:basis.positions};
}
function scopeHash(c,r,day){
 return hash([r,c.rows.filter(x=>(x.rel?.id===r.id||!x.rel||x.rel.regime==='unknown')&&
 (x.m.operation_date<=day||x.fiscalDate<=day)).map(x=>[x.fingerprint,x.ev?.revision??null])]);
}
// Bind the opening certificates and all fiscal evidence up to each leg.
// Subsequent edits do not silently re-authorize a transfer.
function transferFingerprint(c,t){
 const from=c.relationships.find(r=>r.id===t.from),to=c.relationships.find(r=>r.id===t.to);
 return hash([from??null,to??null,c.certs.get(t.from)?.revision??null,c.certs.get(t.to)?.revision??null,
 from?scopeHash(c,from,t.closedOn):null,to?scopeHash(c,to,t.receivedOn):null]);
}
function transferContext(db,asOf,overlay=null){
 const c=context(db,asOf,overlay);
 return hash([c.relationships,c.rows.map(x=>[x.fingerprint,x.ev?.revision??null]),[...c.certs],[...c.transfers]]);
}
function project(db,asOf,overlay=null){
 const c=context(db,asOf,overlay),through=asOf>'2026-12-31'?'2026-12-31':asOf;
 // Duplicate evidence order across deposits of the SAME fiscal relationship
 // invalidates both entries, even if they have distinct monetary accounts.
 const groups=new Map();
 for(const x of c.rows){if(!groups.has(x.fiscalDate))groups.set(x.fiscalDate,[]);groups.get(x.fiscalDate).push(x);}
 for(const g of groups.values()){
  const counts=new Map();
  for(const x of g)if(x.valid){const k=x.rel.id+':'+x.ev.sequence;counts.set(k,(counts.get(k)??0)+1);}
  for(const x of g)if(x.valid&&counts.get(x.rel.id+':'+x.ev.sequence)>1)x.valid=false;
  g.sort((a,b)=>Number(a.valid)-Number(b.valid)||(a.valid&&b.valid?a.ev.sequence-b.ev.sequence:0)||a.m.operation_date.localeCompare(b.m.operation_date)||a.m.sequence_no-b.m.sequence_no);
  g.forEach((x,j)=>x.sequence=j+1);
 }
 const scopes=[],certificates=c.relationships.map(r=>{
  const cert=c.certs.get(r.id)??null;
  let status=r.regime!=='amministrato'?'unsupported':!cert?'missing':cert.asOf>through?'outside_period':cert.fingerprint!==scopeHash(c,r,cert.asOf)?'stale':'documented';
  if(status==='documented'&&c.rows.some(x=>(x.rel?.id===r.id||!x.rel||x.rel.regime==='unknown')&&x.m.operation_date<=cert.asOf&&c.mayAffect(x)&&!x.m.settlement_date&&!x.valid))status='blocked';
  if(status==='documented')scopes.push({id:String(r.id),regime:r.regime,asOf:cert.asOf,losses:cert.losses});
  return {relationshipId:r.id,intermediaryId:r.intermediary_id,name:r.name,regime:r.regime,certificate:cert,status,losses:null,relationshipFingerprint:hash(r),snapshotFingerprint:scopeHash(c,r,asOf)};
 });
 const pending=c.rows.map(x=>{
  const e=x.ev,admin=x.rel?.regime==='amministrato',known=x.rel!=null&&x.rel.regime!=='unknown';
  const input={fiscalSequence:x.sequence,...(admin?{scope:String(x.rel.id)}:{})};
  if(x.valid)Object.assign(input,{date:e.date,bases:e.bases,basesConfirmed:true,basesSource:e.source,whiteListShare:e.whiteListShare});
  const profile=x.valid?{kind:e.kind,treatment:e.treatment,source:e.source,verified:true}:null;
  const merger=x.merger;
  const item=buildFiscalEvent(merger||x.rights||x.fraction?{...x.m,operation:'Frazionamento',actual_tax_eur:'0'}:x.m,x.calculation,x.i,profile,input);
  if(merger){item.operation=x.m.operation;item.flags=[];item.source=merger.fiscalEvidence.find(e=>e.depositId===x.d.id).documentRef;if(merger.status==='pending'){item.event.actualTax=null;item.event.unresolved=true;item.event.mayAffectLosses=false;item.cashDate=null;item.cashDateConfirmed=false;item.gross=null;item.accountingNet=null;item.reason='Credito di capitale maturato, accredito non ancora documentato';}}
  if(x.rights){item.operation=x.m.operation;item.flags=[];item.source=x.rights.fiscalDocument;const v=x.rights.fiscalEffect;if(v){item.event.actualTax=v.actual;item.event.components=[{kind:'other',basis:v.basis,treatment:'ordinary'}];item.event.mayAffectLosses=true;item.event.expectedLosses={used:v.used,created:v.created};}}
  if(x.fraction){const v=x.fraction;item.operation=x.m.operation;item.flags=[];item.source=v.documentRef;item.event.actualTax=v.taxWithheld;if(v.taxableOther!=='0'){item.event.components=[{kind:'other',basis:v.taxableOther,treatment:'ordinary'}];item.event.mayAffectLosses=true;item.event.expectedLosses={used:v.lossUsed,created:v.lossCreated};}}
  item.event.scopeKnown=known;
  // Do not infer an administered tax estimate for other/unknown regimes.
  if(!admin&&!neutral.has(x.m.operation)){
   item.event.unresolved=true;item.event.components=[];item.event.mayAffectLosses=!known&&c.mayAffect(x);
   item.reason=known?'Regime fiscale non supportato':'Rapporto fiscale non documentato';
  }
  // An undocumented basis must not create/consume a loss pool, even when
  // the imported profile would otherwise allow an indicative estimate.
  if(admin&&!x.valid&&!x.rights?.fiscalEffect&&!x.fraction&&item.event.mayAffectLosses){item.event.unresolved=true;item.reason='Evidenza fiscale da documentare';}
  // An unconfirmed fiscal date may belong on either side of a snapshot.
  // Do not silently roll a guessed pre-period date into an active pool.
  if(!x.valid&&!x.m.settlement_date&&c.mayAffect(x)){item.event.unresolved=true;item.event.mayAffectLosses=true;item.reason='Data fiscale non documentata';}
  return {...item,movementId:x.m.id,accountId:x.m.account_id??null,relationshipId:x.rel?.id??null,depositId:x.d?.id??null};
 });
 const lastReceipt=[...c.transfers.values()].reduce((max,t)=>t.receivedOn>max?t.receivedOn:max,asOf);
 const verification=lastReceipt>asOf?context(db,lastReceipt,overlay):c;
 const transfers=[...c.transfers].map(([id,t])=>{
  // A transfer recorded later is visible historically only from closure.
  const relevant=t.closedOn<=through;
  const valid=t.fingerprint===transferFingerprint(verification,t)&&
   !verification.rows.some(x=>x.rel?.id===t.from&&x.fiscalDate>t.closedOn&&!neutral.has(x.m.operation))&&
   !verification.rows.some(x=>x.rel?.id===t.to&&x.fiscalDate===t.receivedOn&&c.mayAffect(x));
  return {...t,id,from:String(t.from),to:String(t.to),valid:relevant&&valid};
 });
 const result=projectEvents({accounting:c.accounting,pending,scopes,asOf,deferOutsidePeriod:true,transfers});
 const transferRows=transfers.filter(t=>t.closedOn<=through).map(t=>{
  const legs=(result.transferResults??[]).filter(l=>l.id===t.id);
  return {...t,from:Number(t.from),to:Number(t.to),status:!t.valid||legs.some(l=>l.status==='blocked')?'blocked':legs.some(l=>l.leg==='in'&&l.status==='applied')?'received':legs.some(l=>l.leg==='out'&&l.status==='applied')?'in_transit':'blocked',legs};
 });
 for(const cert of certificates){
  const pool=result.pools.find(p=>p.id===String(cert.relationshipId));
  if(pool&&asOf===through){cert.status=pool.blocked?'blocked':pool.closed?'closed':'calculated';cert.losses=pool.blocked?null:pool.losses;}
  else if(asOf!==through&&cert.status==='documented')cert.status='outside_period';
 }
 const byId=new Map(c.rows.map(x=>[x.m.id,x]));
 const rows=[...result.rows,...result.deferred].map(r=>{const x=byId.get(r.movementId);return {...r,evidence:x.ev,...(x.disposal?{fiscalDisposal:x.disposal}:{}),evidenceStatus:x.merger?.status==='pending'?'pending_settlement':x.merger||x.rights||x.fraction?'documented':x.valid?'documented':x.ev?'stale':'missing',movementFingerprint:x.fingerprint,deferred:result.deferred.includes(r)};}).sort((a,b)=>b.fiscalDate.localeCompare(a.fiscalDate)||b.sequence-a.sequence);
 const legacyCounts={accountCertificates:records(db,'fiscal_scope').size,accountEvidence:records(db,'fiscal_evidence').size,importedLosses:db.prepare('SELECT count(*) n FROM tax_opening_losses').get().n};
 return {...result,status:'staging',schema:3,asOf,through,rows,certificates,fiscalPositions:c.fiscalPositions,transfers:transferRows,transferFingerprint:transferContext(db,asOf,overlay),legacyCounts,certified:false,productionReady:false};
}
function list(db,{now=new Date().toISOString(),asOf=today(now)}={}){
 if(civil(asOf)>today(now))fail('Data futura non consentita.');
 db.exec('BEGIN');try{const {accounting,pools,deferred,...r}=project(db,asOf);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}
}
function save(db,b,now=new Date().toISOString()){
 const asOf=today(now);if(asOf<'2021-01-01'||asOf>'2026-12-31')fail('Periodo fiscale non verificato: scrittura sospesa.',409);
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.',409);
 db.exec('BEGIN IMMEDIATE');
 try{
  const c=context(db,asOf);
  const actor=str(b?.actor,'Operatore',160),source=str(b?.source,'Fonte documentale'),reason=str(b?.reason,'Motivazione');
  let old,after,entity,key;
  if(b.action==='evidence'){
   obj(b,['action','id','revision','movementFingerprint','date','sequence','kind','treatment','capital','other','adjustment','whiteListShare','source','reason','actor','confirm']);
   key=id(b.id);entity=ENT.evidence;
   const x=c.rows.find(x=>x.m.id===key);
   if(c.identityEvents.some(e=>e.kind==='transition'&&e.from===x?.rel?.id))fail('Rapporto chiuso: riconciliazione congiunta obbligatoria.',409);
   if(!x||!x.i||x.rel?.regime!=='amministrato'||neutral.has(x.m.operation)||!kinds[x.i.instrument_type])fail('Movimento con rapporto amministrato documentato non trovato.',404);
   if(x.fingerprint!==b.movementFingerprint)fail('Movimento o storico cambiato: ricaricare.',409);
   old=x.ev;
   if((old?.revision??null)!==(b.revision??null))fail('Evidenza aggiornata altrove.',409);
   const v=validateEvidence(b,x.m,x.i,asOf);
   if(x.disposal&&(v.bases.other!==x.disposal.expectedOther||v.date!==x.m.settlement_date))fail('Base fiscale documentata non coerente con il costo fiscale ricevuto e la data di regolamento.',409);
   if(c.rows.some(y=>y.m.id!==key&&y.rel?.id===x.rel.id&&y.valid&&y.ev.date===v.date&&y.ev.sequence===v.sequence))fail('Ordine fiscale già utilizzato nel rapporto.',409);
   after={...v,fingerprint:x.fingerprint,relationshipId:x.rel.id,source,reason};
  }else if(b.action==='scope'){
   obj(b,['action','id','revision','relationshipFingerprint','snapshotFingerprint','asOf','losses','source','reason','actor','confirm']);
   key=id(b.id);entity=ENT.scope;
   if(c.identityEvents.some(e=>e.kind==='transition'&&e.from===key))fail('Rapporto chiuso: riconciliazione congiunta obbligatoria.',409);
   const opening=c.identityEvents.find(e=>e.kind==='transition'&&e.to===key);if(opening&&b.asOf<opening.effectiveFrom)fail('Certificazione precedente all’apertura del rapporto.',409);
   if([...c.transfers.values()].some(t=>t.from===key||t.to===key))fail('Saldo coinvolto in trasferimento: riconciliazione congiunta obbligatoria.',409);
   const r=c.relationships.find(r=>r.id===key);
   if(!r||r.regime!=='amministrato')fail('Rapporto amministrato non trovato.',404);
   if(b.relationshipFingerprint!==hash(r)||b.snapshotFingerprint!==scopeHash(c,r,asOf))fail('Rapporto o storico cambiato: ricaricare.',409);
   old=c.certs.get(key);
   if((old?.revision??null)!==(b.revision??null))fail('Certificazione aggiornata altrove.',409);
   const day=civil(b.asOf),y=Number(day.slice(0,4));if(day>asOf||day<'2020-12-31')fail('Data certificazione fuori intervallo.');
   if(!Array.isArray(b.losses)||b.losses.length>5)fail('Massimo cinque annualità.');
   const seen=new Set(),losses=b.losses.map(l=>{obj(l,['year','remaining']);if(!Number.isInteger(l.year)||l.year>y||l.year+4<y||seen.has(l.year))fail('Anno minusvalenze non valido.');seen.add(l.year);return {year:l.year,remaining:dec(l.remaining)};}).sort((a,b)=>a.year-b.year);
   after={asOf:day,losses,fingerprint:scopeHash(c,r,day),source,reason};
  }else fail('Azione non valida.');
  if(b.confirm!==true)fail('Conferma documentale esplicita obbligatoria.');
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?,?)').run(now,actor,entity,String(key),old?'update':'create',old?JSON.stringify(old):null,JSON.stringify(after));
  const result=project(db,asOf);
  db.exec('COMMIT');return {ok:true,status:'staged',certificates:result.certificates,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
function transfer(db,b,now=new Date().toISOString()){
 const asOf=today(now);
 if(asOf<'2021-01-01'||asOf>'2026-12-31')fail('Periodo fiscale non verificato.',409);
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.',409);
 obj(b,['fingerprint','transferId','revision','from','to','closedOn','receivedOn','losses','certificateRef','receiptRef','closureRef','sameHolders','actor','reason','confirm']);
 const from=id(b.from),to=id(b.to);
 if(from===to||b.sameHolders!==true||b.confirm!==true)fail('Rapporti distinti, stessi intestatari documentati e conferma obbligatori.');
 const closedOn=civil(b.closedOn),receivedOn=civil(b.receivedOn);
 if(closedOn<'2021-01-01'||receivedOn<closedOn||receivedOn>asOf)fail('Date trasferimento non valide.');
 const actor=str(b.actor,'Operatore',160),reason=str(b.reason,'Motivazione'),certificateRef=str(b.certificateRef,'Certificazione di provenienza'),receiptRef=str(b.receiptRef,'Conferma ricezione'),closureRef=str(b.closureRef,'Documento chiusura');
 if(!Array.isArray(b.losses)||!b.losses.length||b.losses.length>5)fail('Indicare le annualità del residuo certificato.');
 const y=Number(closedOn.slice(0,4)),ry=Number(receivedOn.slice(0,4)),seen=new Set();
 const losses=b.losses.map(l=>{obj(l,['year','remaining']);if(!Number.isInteger(l.year)||l.year>y||l.year+4<ry||seen.has(l.year))fail('Annualità scaduta, futura o duplicata.');seen.add(l.year);const remaining=dec(l.remaining);if(remaining==='0')fail('Residuo positivo obbligatorio.');return {year:l.year,remaining};}).sort((a,b)=>a.year-b.year);
 db.exec('BEGIN IMMEDIATE');
 try{
  const c=context(db,asOf);
  if(c.identityEvents.some(e=>e.kind==='transition'&&[e.from,e.to].some(id=>id===from||id===to)))fail('Rapporto con transizione documentata: riconciliazione congiunta obbligatoria.',409);
  if(b.fingerprint!==transferContext(db,asOf))fail('Archivio fiscale cambiato: ricaricare.',409);
  const a=c.relationships.find(r=>r.id===from),z=c.relationships.find(r=>r.id===to);
  if(a?.regime!=='amministrato'||z?.regime!=='amministrato')fail('Due rapporti amministrati documentati obbligatori.');
  // Conservative first implementation: independent, non-chained transfers.
  // Never reuse a source or a receipt, nor replace an opening snapshot
  // with a balance already incorporating a transferred amount.
  const existing=b.transferId==null?null:c.transfers.get(id(b.transferId));
  if(b.transferId!=null&&(!existing||existing.revision!==b.revision))fail('Trasferimento aggiornato altrove.',409);
  if(existing&&hash([existing.from,existing.to,existing.closedOn,existing.receivedOn,existing.losses])!==hash([from,to,closedOn,receivedOn,losses]))fail('Modifica sostanziale non supportata: riconciliazione documentale congiunta necessaria.',409);
  if([...c.transfers].some(([k,t])=>k!==b.transferId&&(t.from===from||t.to===from||t.from===to||t.to===to||t.certificateRef===certificateRef||t.receiptRef===receiptRef)))fail('Rapporto o documento già coinvolto in trasferimento.',409);
  if(!c.certs.get(from)||!c.certs.get(to)||c.certs.get(from).asOf>=closedOn||c.certs.get(to).asOf>=receivedOn)fail('Saldi iniziali documentati precedenti alle rispettive date obbligatori.',409);
  if(c.rows.some(x=>x.rel?.id===from&&x.fiscalDate>closedOn&&!neutral.has(x.m.operation)))fail('Eventi fiscali successivi alla chiusura: riconciliare.',409);
  if(c.rows.some(x=>x.rel?.id===to&&x.fiscalDate===receivedOn&&c.mayAffect(x)))fail('Eventi fiscali nella giornata di ricezione: ordine da riconciliare.',409);
  const t={from,to,closedOn,receivedOn,losses,certificateRef,receiptRef,closureRef,sameHolders:true,reason};
  t.fingerprint=transferFingerprint(c,t);
  const key=b.transferId??((db.prepare("SELECT max(CAST(entity_id AS INTEGER)) n FROM audit_log WHERE entity=?").get(ENT.transfer).n??0)+1);
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?,?)').run(now,actor,ENT.transfer,String(key),existing?'reconfirm':'create',existing?JSON.stringify(existing):null,JSON.stringify(t));
  const result=project(db,asOf),entry=result.transfers.find(x=>x.id===key);
  if(entry?.status!=='received'||result.certificates.find(x=>x.relationshipId===from)?.status!=='closed'||result.certificates.find(x=>x.relationshipId===to)?.status!=='calculated')fail('Trasferimento non riconciliato: residui, evidenze o saldi incompatibili.',409);
  db.exec('COMMIT');return {ok:true,status:'staged',transfer:entry,certificates:result.certificates,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={list,project,save,transfer};
