'use strict';
// Dated documentary identities, not mutable economic master fields.
// A relationship transition is operational only with a documented zero
// source balance and an unused destination. No assets, basis or losses moved.
const {createHash}=require('node:crypto'),{date}=require('./market-store');
const ENTITY='custody_identity_v1',MAX=300,hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function fail(s){const e=Error(s);e.status=409;throw e;}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta identità non valida.');}
function key(v){if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function txt(v,max=500){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail('Riferimento documentale non valido.');return v.trim();}
function civil(v){try{return date(v);}catch{fail('Data non valida.');}}
function prevDay(v){const d=new Date(v+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);}
const ticker=v=>{if(typeof v!=='string'||!/^[A-Z0-9][A-Z0-9._:/-]{0,39}$/.test(v))fail('Ticker non valido: usare il simbolo documentato in maiuscolo.');return v;};
const holder=v=>{if(typeof v!=='string'||!/^H-[A-Z0-9_-]{1,30}$/.test(v))fail('Usare un codice pseudonimo H-... senza dati identificativi.');return v;};
const instrumentKey=i=>[i?.id,i?.ticker,i?.isin_held,i?.instrument_type,i?.quotation,i?.currency];
const relationKey=r=>[r?.id,r?.intermediary_id,r?.regime];
function scope(c,id){return {deposits:c.deposits.filter(d=>d.fiscal_relationship_id===id).map(d=>d.id).sort((a,b)=>a-b),accounts:c.accountLinks.filter(a=>a.fiscal_relationship_id===id).map(a=>a.account_id).sort((a,b)=>a-b)};}
function touches(e,s){return s.deposits.includes(e.mapping?.deposit_id)||s.accounts.includes(e.movement.account_id);}
function accountKey(db,ids){return ids.map(id=>{const a=db.prepare('SELECT id,currency,opening_balance,opening_date FROM accounts WHERE id=?').get(id);if(!a)fail('Conto monetario inesistente.');return a;});}
function fiscalAudit(db,id,entries){
 const ids=new Set(entries.map(e=>String(e.movement.id))),all=db.prepare("SELECT * FROM audit_log WHERE entity IN ('custody_fiscal_scope','custody_fiscal_evidence','custody_fiscal_transfer') ORDER BY id LIMIT 4001").all();
 if(all.length>4000)fail('Limite evidenze fiscali raggiunto: riconciliazione separata.');
 return all.filter(a=>a.entity==='custody_fiscal_scope'?a.entity_id===String(id):a.entity==='custody_fiscal_evidence'?ids.has(a.entity_id):(()=>{const p=JSON.parse(a.after_json);return p.from===id||p.to===id;})());
}
function sourceProof(db,c,id){
 const s=scope(c,id),entries=c.entries.filter(e=>touches(e,s)),observations=s.accounts.flatMap(a=>db.prepare('SELECT * FROM account_balances WHERE account_id=? ORDER BY id').all(a));
 return hash([relationKey(c.relationships.find(r=>r.id===id)),s,entries,accountKey(db,s.accounts),observations,fiscalAudit(db,id,entries)]);
}
function validateBoundaries(entries,events,deposits,links){
 for(const t of events){
  if(t.kind==='holders'){
   const s=scope({deposits,accountLinks:links},t.subject);
   if(entries.some(e=>touches(e,s)&&e.movement.operation_date<t.effectiveFrom))throw Error('CUSTODY_HOLDER_DATE_BOUNDARY');
   continue;
  }
  if(t.kind!=='transition')continue;
  const from=scope({deposits,accountLinks:links},t.from),to=scope({deposits,accountLinks:links},t.to);
  if(hash(from)!==hash(t.fromScope)||hash(to)!==hash(t.toScope))throw Error('CUSTODY_RELATIONSHIP_SCOPE_CHANGED');
  for(const e of entries){const m=e.movement;
   if(touches(e,from)&&(m.operation_date>=t.effectiveFrom||m.settlement_date!=null&&m.settlement_date>=t.effectiveFrom))throw Error('CUSTODY_RELATIONSHIP_CLOSED');
   if(touches(e,to)&&(m.operation_date<t.effectiveFrom||m.settlement_date!=null&&m.settlement_date<t.effectiveFrom))throw Error('CUSTODY_RELATIONSHIP_NOT_YET_OPEN');
  }
 }
}
function read(db,c){
 const rows=db.prepare('SELECT id,entity_id,actor,occurred_at,action,after_json FROM audit_log WHERE entity=? ORDER BY id LIMIT ?').all(ENTITY,MAX+1);
 if(rows.length>MAX)fail('Limite registro identità raggiunto.');
 if(!rows.length)return [];
 const events=[],aliases=new Map(),holders=new Map(),closed=new Set(),opened=new Set(),names=new Map();
 for(const i of c.instruments){const k=i.ticker.toUpperCase();if(names.has(k)&&names.get(k)!==i.id)fail('Ticker anagrafici ambigui.');names.set(k,i.id);}
 for(const a of rows){
  const x=JSON.parse(a.after_json),p=x?.payload;
  if(!p||hash(p)!==x.digest||p.previous!==(events.at(-1)?.digest??null)||p.actor!==a.actor||p.recordedAt!==a.occurred_at||a.action!==p.kind||a.entity_id!==String(p.subject)||civil(p.effectiveFrom)!==p.effectiveFrom)fail('Integrità del registro identità non confermata.');
  if(p.kind==='ticker'){
   const i=c.instruments.find(i=>i.id===p.subject),last=aliases.get(p.subject);
   if(!i||hash(instrumentKey(i))!==hash(p.instrumentKey)||p.oldTicker!==(last?.newTicker??i.ticker)||p.newTicker===p.oldTicker||last&&p.effectiveFrom<=last.effectiveFrom||ticker(p.newTicker)!==p.newTicker||names.has(p.newTicker)&&names.get(p.newTicker)!==i.id||p.confirmSameListing!==true)fail('Catena ticker non coerente.');
   aliases.set(i.id,p);names.set(p.newTicker,i.id);
  }else if(p.kind==='holders'){
   const r=c.relationships.find(r=>r.id===p.subject);
   if(!r||hash(relationKey(r))!==hash(p.relationshipKey)||holders.has(r.id)||holder(p.holderRef)!==p.holderRef||p.confirmDocumented!==true)fail('Intestatari documentati non coerenti.');
   const s=scope(c,r.id);if(accountKey(db,s.accounts).some(a=>a.opening_date!=null&&a.opening_date<p.effectiveFrom))fail('Saldo iniziale precedente all’evidenza degli intestatari.');
   holders.set(r.id,p);
  }else if(p.kind==='transition'){
   const a=c.relationships.find(r=>r.id===p.from),z=c.relationships.find(r=>r.id===p.to),ah=holders.get(p.from),zh=holders.get(p.to);
   if(!a||!z||p.from===p.to||p.subject!==p.from||a.intermediary_id!==z.intermediary_id||hash(relationKey(a))!==hash(p.fromKey)||hash(relationKey(z))!==hash(p.toKey)||!ah||!zh||ah.holderRef!==p.fromHolder||zh.holderRef!==p.toHolder||ah.effectiveFrom>prevDay(p.effectiveFrom)||zh.effectiveFrom!==p.effectiveFrom||closed.has(p.from)||closed.has(p.to)||opened.has(p.to)||a.regime===z.regime&&ah.holderRef===zh.holderRef||p.confirmZeroClosure!==true||sourceProof(db,c,p.from)!==p.sourceProof||hash(accountKey(db,p.toScope.accounts))!==p.destinationAccountKey)fail('Transizione del rapporto non riconciliata.');
   if(p.toScope.accounts.some(id=>db.prepare('SELECT 1 FROM account_balances WHERE account_id=? AND (as_of_date IS NULL OR as_of_date<?) LIMIT 1').get(id,p.effectiveFrom)))fail('Osservazione monetaria precedente all’apertura del rapporto.');
   closed.add(p.from);opened.add(p.to);
  }else fail('Evento identità sconosciuto.');
  events.push({...p,digest:x.digest,auditId:a.id});
 }
 validateBoundaries(c.entries,events,c.deposits,c.accountLinks);
 return events;
}
function displayTicker(events,i,asOf){return events.filter(e=>e.kind==='ticker'&&e.subject===i.id&&e.effectiveFrom<=asOf).at(-1)?.newTicker??i.ticker;}
function prepare(db,b,now){
 obj(b,['revision','kind','subject','effectiveFrom','newTicker','confirmSameListing','holderRef','confirmDocumented','to','confirmZeroClosure','source','reason','actor']);
 const c=require('./custody-accounting').context(db),events=c.identityEvents??[];
 if(c.revision!==b.revision)fail('Archivio cambiato: rigenerare anteprima.');
 if(events.length>=MAX)fail('Limite registro identità raggiunto.');
 const subject=key(b.subject),effectiveFrom=civil(b.effectiveFrom),current=today(now);
 if(effectiveFrom<'1900-01-01'||effectiveFrom>current)fail('Decorrenza non valida o futura.');
 const common={kind:b.kind,subject,effectiveFrom,source:txt(b.source),reason:txt(b.reason),actor:txt(b.actor,160),previous:events.at(-1)?.digest??null};
 let payload,blockers=[],checks=null;
 if(b.kind==='ticker'){
  obj(b,['revision','kind','subject','effectiveFrom','newTicker','confirmSameListing','source','reason','actor']);
  const i=c.instruments.find(i=>i.id===subject),last=events.filter(e=>e.kind==='ticker'&&e.subject===subject).at(-1),next=ticker(b.newTicker);
  if(!i?.isin_held||b.confirmSameListing!==true||last&&effectiveFrom<=last.effectiveFrom)fail('ISIN, continuità documentata e decorrenza crescente obbligatori.');
  const old=last?.newTicker??i.ticker;if(next===old)fail('Ticker invariato.');
  if(c.instruments.some(x=>x.id!==subject&&x.ticker.toUpperCase()===next)||events.some(e=>e.kind==='ticker'&&e.subject!==subject&&e.newTicker===next))fail('Ticker già associato a un altro strumento.');
  payload={...common,instrumentKey:instrumentKey(i),oldTicker:old,newTicker:next,confirmSameListing:true};
  checks={historicalMasterUnchanged:true,marketSeriesChanged:false};
 }else if(b.kind==='holders'){
  obj(b,['revision','kind','subject','effectiveFrom','holderRef','confirmDocumented','source','reason','actor']);
  const r=c.relationships.find(r=>r.id===subject);
  if(!r||b.confirmDocumented!==true||events.some(e=>e.kind==='holders'&&e.subject===subject))fail('Rapporto e prima evidenza documentale obbligatori; non sovrascrivere gli intestatari.');
  const s=scope(c,subject),dates=[...c.entries.filter(e=>touches(e,s)).map(e=>e.movement.operation_date),...accountKey(db,s.accounts).map(a=>a.opening_date)].filter(Boolean).sort();
  if(dates.length&&effectiveFrom>dates[0])fail('La prima evidenza deve coprire lo storico esistente.');
  payload={...common,relationshipKey:relationKey(r),holderRef:holder(b.holderRef),confirmDocumented:true};
  checks={documentaryOnly:true,positionsChanged:false};
 }else if(b.kind==='transition'){
  obj(b,['revision','kind','subject','effectiveFrom','to','confirmZeroClosure','source','reason','actor']);
  const from=subject,to=key(b.to),a=c.relationships.find(r=>r.id===from),z=c.relationships.find(r=>r.id===to),cutoff=prevDay(effectiveFrom),ah=events.find(e=>e.kind==='holders'&&e.subject===from),zh=events.find(e=>e.kind==='holders'&&e.subject===to);
  if(!a||!z||from===to||a.intermediary_id!==z.intermediary_id||!ah||!zh||ah.effectiveFrom>cutoff||zh.effectiveFrom!==effectiveFrom||a.regime===z.regime&&ah.holderRef===zh.holderRef)fail('Rapporti distinti dello stesso intermediario e intestatari documentati alle rispettive date obbligatori.');
  if(events.some(e=>e.kind==='transition'&&(e.from===from||e.from===to||e.to===to)))fail('Rapporto già coinvolto in una chiusura o apertura.');
  const fromScope=scope(c,from),toScope=scope(c,to),oldEntries=c.entries.filter(e=>touches(e,fromScope)),newEntries=c.entries.filter(e=>touches(e,toScope)),oldKeys=accountKey(db,fromScope.accounts),newKeys=accountKey(db,toScope.accounts);
  if(!fromScope.deposits.length||!fromScope.accounts.length||!toScope.deposits.length||!toScope.accounts.length)blockers.push('Depositi e conti di entrambi i rapporti da documentare.');
  if(oldEntries.some(e=>e.movement.operation_date>=effectiveFrom||!e.movement.settlement_date||e.movement.settlement_date>=effectiveFrom)||newEntries.length)blockers.push('Movimenti contestuali, successivi, pendenti o destinazione già movimentata.');
  if(newKeys.some(x=>x.currency!=='EUR'||x.opening_balance!=='0'||x.opening_date!==effectiveFrom)||oldKeys.some(x=>x.currency!=='EUR'||!x.opening_date||x.opening_date>cutoff))blockers.push('Saldi iniziali e date valuta dei conti non coerenti.');
  if(fromScope.accounts.some(id=>db.prepare('SELECT 1 FROM account_balances WHERE account_id=? AND (as_of_date IS NULL OR as_of_date>=?) LIMIT 1').get(id,effectiveFrom))||toScope.accounts.some(id=>db.prepare('SELECT 1 FROM account_balances WHERE account_id=? LIMIT 1').get(id)))blockers.push('Osservazioni monetarie della chiusura o della destinazione da riconciliare.');
  const prefix=c.entries.filter(e=>e.movement.operation_date<=cutoff),r=require('./custody-ledger').replayCustody(c.instruments,prefix,c),positions=r.positions.filter(p=>fromScope.deposits.includes(p.depositId)&&p.qty!=='0'),transit=r.transit;
  if(positions.length||transit.length||!r.complete||r.unassigned)blockers.push('Posizioni aperte, titoli in transito o storico incompleto.');
  const liq=require('./liquidity').balances(db,cutoff,prefix.map(e=>e.movement),r.calculations),balances=liq.accounts.filter(x=>fromScope.accounts.includes(x.id));
  if(balances.length!==fromScope.accounts.length||balances.some(x=>x.value!=='0'||x.date!==cutoff||x.issues.length||x.status!=='provisional')||liq.unassigned)blockers.push('Saldo monetario di chiusura non riconciliato a zero.');
  let cert=null;
  if(cutoff<'2021-01-01'||cutoff>'2026-12-31'||a.regime!=='amministrato')blockers.push('Regime fiscale originario o periodo non supportato.');
  else{
   const tax=require('./custody-fiscal').project(db,cutoff);cert=tax.certificates.find(x=>x.relationshipId===from);
   if(cert?.status!=='calculated'||!Array.isArray(cert.losses)||cert.losses.some(x=>x.remaining!=='0')||tax.rows.some(x=>x.relationshipId===from&&['pending','reconcile'].includes(x.status))||fiscalAudit(db,from,oldEntries).some(x=>x.entity==='custody_fiscal_transfer')||fiscalAudit(db,to,newEntries).length)blockers.push('Zainetto fiscale, evidenze o trasferimenti non riconciliati a zero.');
  }
  if(b.confirmZeroClosure!==true)blockers.push('Attestazione documentale della chiusura senza attività o residui obbligatoria.');
  checks={cutoff,positions,balances:balances.map(x=>({accountId:x.id,value:x.value,status:x.status})),fiscalStatus:cert?.status??'unsupported',losses:cert?.losses??null,destinationRegime:z.regime,destinationFiscalSupported:z.regime==='amministrato'};
  payload={...common,from,to,fromKey:relationKey(a),toKey:relationKey(z),fromHolder:ah.holderRef,toHolder:zh.holderRef,fromScope,toScope,sourceProof:sourceProof(db,c,from),destinationAccountKey:hash(newKeys),confirmZeroClosure:true};
 }else fail('Tipo di evento identità non supportato.');
 const writeSupported=!blockers.length;
 return {payload,response:{status:'preview_only',revision:c.revision,kind:b.kind,event:payload,checks,blockers,writeSupported,approval:writeSupported?hash([c.revision,payload]):null,certified:false,productionReady:false}};
}
function preview(db,b,now=new Date().toISOString()){db.exec('BEGIN');try{const p=prepare(db,b,now);db.exec('COMMIT');return p.response;}catch(e){db.exec('ROLLBACK');throw e;}}
function commit(db,b,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=prepare(db,b,now);if(!p.response.writeSupported||p.response.approval!==approval)fail('Conferma non corrispondente all’anteprima o verifiche mancanti.');
  const custody=require('./custody-ledger'),before=custody.inspect(db),payload={...p.payload,recordedAt:new Date(now).toISOString()},digest=hash(payload);
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES(?,?,?,?,?,?)').run(payload.recordedAt,payload.actor,ENTITY,String(payload.subject),payload.kind,JSON.stringify({payload,digest}));
  const c=custody.load(db),after=custody.replayCustody(c.instruments,c.entries,c);
  if(c.identityEvents.at(-1)?.digest!==digest||hash(before)!==hash(after)||db.prepare('PRAGMA foreign_key_check').get())fail('Replay dopo scrittura incoerente.');
  db.exec('COMMIT');return {ok:true,status:'staged',event:payload,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={ENTITY,read,validateBoundaries,displayTicker,preview,commit};
