'use strict';
// A pending capital claim reduces documented cost, but does not constitute cash.
// Only a matching complete receipt may settle it; prior audit remains immutable.
const {createHash}=require('node:crypto'),{date}=require('./market-store');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function fail(s='CUSTODY_CAPITAL_LIFECYCLE'){const e=Error(s);e.status=409;throw e;}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta accredito non valida.');}
function doc(v){if(typeof v!=='string'||!v.trim()||v.length>500||/[\u0000-\u001f\u007f]/.test(v))fail('Documento accredito non valido.');return v.trim();}
function settledPayload(old,b,legs,recordedAt){return {...old,status:'received',settlementDate:b.date,confirmSettlement:true,receiptActor:b.actor,receiptRecordedAt:recordedAt,receiptSource:b.source,receiptReason:b.reason,openingDigest:hash(old),legs};}
function validateBoundaries(entries){
 const events=new Map();for(const e of entries)if(e.capital?.lifecycle===1)events.set(e.capital.legs[0].id,e.capital);
 for(const t of events.values()){const ids=new Set(t.legs.map(l=>l.id));if(entries.some(e=>e.movement.instrument_id===t.instrumentId&&!ids.has(e.movement.id)&&e.movement.operation_date>=t.date&&(t.status==='pending'||e.movement.operation_date<=t.settlementDate)))fail('CUSTODY_CAPITAL_PENDING_BOUNDARY');}
}
function records(rows,rowById){
 const byId=new Map(),claims=new Set();
 for(const a of rows){
  const x=JSON.parse(a.after_json),t=x?.payload;
  if(!t||hash(t)!==x.digest||a.entity_id!==String(t.legs?.[0]?.id)||!Array.isArray(t.legs)||!t.legs.length)fail();
  const id=t.legs[0].id,old=byId.get(id);
  if(a.action==='create'||a.action==='open'){
   if(old||a.actor!==t.actor||a.occurred_at!==t.recordedAt)fail();
   if(a.action==='create'){if(t.lifecycle!=null||t.status!=null)fail();}
   else{
    if(t.lifecycle!==1||t.status!=='pending'||t.confirmPending!==true||t.settlementDate!==null||t.confirmSettlement!=null)fail();
    for(const l of t.legs){const k=JSON.stringify([t.instrumentId,l.depositId,doc(l.claimRef)]);if(claims.has(k)||l.creditRef!==null||l.tax!=='0'||l.net!==l.gross)fail();claims.add(k);}
   }
  }else if(a.action==='receive'){
   if(old?.status!=='pending'||old.lifecycle!==1||t.lifecycle!==1||t.status!=='received'||t.openingDigest!==hash(old)||t.confirmSettlement!==true||date(t.settlementDate)!==t.settlementDate||t.settlementDate<=old.date||t.settlementDate.slice(0,4)!==old.date.slice(0,4)||a.actor!==t.receiptActor||a.occurred_at!==t.receiptRecordedAt||t.receiptRecordedAt<old.recordedAt||t.legs.length!==old.legs.length)fail();
   for(const k of ['receiptActor','receiptSource','receiptReason'])doc(t[k]);
   const legs=old.legs.map((l,j)=>{
    const z=t.legs[j],m=rowById.get(l.id);if(!m||z.id!==l.id||m.actual_tax_eur!=='0'||m.settlement_date!==t.settlementDate)fail();
    const {cached_json,...raw}=m,original={...raw,settlement_date:null,actual_tax_eur:null};
    if(hash(original)!==l.revision||hash(raw)!==z.revision)fail();
    return {...l,creditRef:doc(z.creditRef),revision:z.revision};
   });
   if(hash(settledPayload(old,{date:t.settlementDate,actor:t.receiptActor,source:t.receiptSource,reason:t.receiptReason},legs,t.receiptRecordedAt))!==hash(t))fail();
  }else fail();
  byId.set(id,t);
 }
 return [...byId.values()].map(payload=>({payload}));
}
function prepare(db,b,now){
 obj(b,['kind','revision','eventId','date','source','reason','actor','confirmReceipt','receipts']);
 const custody=require('./custody-ledger'),{context}=require('./custody-accounting'),c=context(db);
 if(b.kind!=='receive'||b.revision!==c.revision||!Number.isSafeInteger(b.eventId)||b.confirmReceipt!==true)fail('Credito, revisione e conferma ricezione obbligatori.');
 const old=c.entries.find(e=>e.capital?.legs[0].id===b.eventId)?.capital;
 if(old?.status!=='pending'||old.lifecycle!==1)fail('Credito non più pendente.');
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)),day=date(b.date),recordedAt=new Date(now).toISOString();
 if(day<=old.date||day>today||day.slice(0,4)!==old.date.slice(0,4)||recordedAt<old.recordedAt)fail('Data accredito successiva, effettiva e nello stesso anno obbligatoria.');
 const actor=doc(b.actor),source=doc(b.source),reason=doc(b.reason);
 if(!Array.isArray(b.receipts)||b.receipts.length!==old.legs.length)fail('Documentare tutti gli accrediti.');
 const byDeposit=new Map();
 for(const r of b.receipts){obj(r,['depositId','net','tax','creditRef']);if(byDeposit.has(r.depositId))fail('Deposito duplicato.');byDeposit.set(r.depositId,r);}
 const updated=[],legs=old.legs.map(l=>{
  const r=byDeposit.get(l.depositId),e=c.entries.find(e=>e.movement.id===l.id);
  if(!r||!e||r.net!==l.net||r.tax!=='0'||e.movement.settlement_date!==null||e.movement.actual_tax_eur!==null)fail('Accredito o ritenuta divergente: riconciliazione separata.');
  const creditRef=doc(r.creditRef),movement={...e.movement,settlement_date:day,actual_tax_eur:'0'},revision=hash(movement);
  updated.push({...e,movement,revision,mapping:{...e.mapping,movement_revision:revision}});
  return {...l,creditRef,revision};
 });
 const payload=settledPayload(old,{date:day,actor,source,reason},legs,recordedAt),byMove=new Map(updated.map(e=>[e.movement.id,{...e,capital:payload}]));
 const entries=c.entries.map(e=>byMove.get(e.movement.id)??e),before=custody.replayCustody(c.instruments,c.entries,c),after=custody.replayCustody(c.instruments,entries,{...c,allowCapitalPreview:true});
 if(hash(before.positions.map(p=>[p.instrumentId,p.depositId,p.qty,p.cost]))!==hash(after.positions.map(p=>[p.instrumentId,p.depositId,p.qty,p.cost]))||hash(before.issues)!==hash(after.issues)||before.unassigned!==after.unassigned)fail('Parità delle posizioni non confermata.');
 const balances=require('./liquidity').balances,a=balances(db,day,c.entries.map(e=>e.movement),before.calculations),z=balances(db,day,entries.map(e=>e.movement),after.calculations);
 const dec=v=>{if(typeof v!=='string'||!/^-?\d+(?:\.\d{1,18})?$/.test(v))fail('Saldo non riconciliato.');const [x,y='']=v.replace(/^-/,'').split('.');return (BigInt(x)*10n**18n+BigInt(y.padEnd(18,'0')))*(v.startsWith('-')?-1n:1n);};
 const accounts=[...new Set(legs.map(l=>l.accountId))],checks=accounts.map(accountId=>{
  const old=a.accounts.find(x=>x.id===accountId),next=z.accounts.find(x=>x.id===accountId),total=legs.filter(l=>l.accountId===accountId).reduce((n,l)=>n+dec(l.net),0n);
  if(!old?.openingDate||old.openingDate>=day||old.partial==null||next?.value==null||dec(next.partial)-dec(old.partial)!==total)fail('Accredito non riconciliato con il saldo.');
  if(c.entries.some(e=>{const m=e.movement;return m.account_id===accountId&&m.settlement_date===day&&m.operation==='Versamento'&&m.instrument_id==null&&m.amount_eur!=null&&(dec(m.amount_eur)===total||legs.some(l=>l.accountId===accountId&&dec(l.net)===dec(m.amount_eur)));}))fail('Accredito duplicato.');
  return {accountId,before:old.partial,after:next.partial,verified:true};
 });
 const approval=hash([c.revision,{...payload,receiptRecordedAt:null},checks]);
 return {payload,updated,after,response:{status:'preview_only',revision:c.revision,approval,writeSupported:true,creditStatus:'received',event:payload,cashChecks:checks,certified:false,productionReady:false}};
}
function preview(db,b,now){db.exec('BEGIN');try{const p=prepare(db,b,now);db.exec('COMMIT');return p.response;}catch(e){db.exec('ROLLBACK');throw e;}}
function commit(db,b,approval,now){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=prepare(db,b,now),t=p.payload;if(approval!==p.response.approval)fail('Conferma non corrispondente all’anteprima.');
  for(const e of p.updated){db.prepare('UPDATE movements SET settlement_date=?,actual_tax_eur=? WHERE id=?').run(t.settlementDate,'0',e.movement.id);db.prepare('UPDATE movement_custody SET movement_revision=? WHERE movement_id=?').run(e.revision,e.movement.id);}
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(t.receiptRecordedAt,t.receiptActor,require('./custody-ledger').CAPITAL,String(t.legs[0].id),'receive',JSON.stringify({payload:t,digest:hash(t)}));
  const custody=require('./custody-ledger'),after=custody.inspect(db);
  if(hash(after)!==hash(p.after)||db.prepare('PRAGMA foreign_key_check').get())fail('Replay dopo accredito incoerente.');
  const projected=require('./custody-fiscal').project(db,t.settlementDate),ids=new Set(t.legs.map(l=>l.id)),rows=projected.rows.filter(r=>ids.has(r.movementId));
  if(rows.length!==ids.size||rows.some(r=>r.effective!=='0'||r.netEffective!==t.legs.find(l=>l.id===r.movementId).net||r.status==='pending'||r.status==='reconcile'))fail('Proiezione fiscale accredito incoerente.');
  db.exec('COMMIT');return {ok:true,status:'staged',id:t.legs[0].id,event:t,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={records,validateBoundaries,preview,commit};
