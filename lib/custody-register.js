'use strict';
// Offline v3 staging editor. All changes are explicit, preflighted and audited.
// No production API, no edits to the underlying movements or source cells.
const {createHash}=require('node:crypto');
const custody=require('./custody-ledger');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const specs={
 intermediary:{table:'financial_intermediaries',key:'id',fields:['id','name','reference','source'],immutable:[]},
 relationship:{table:'fiscal_relationships',key:'id',fields:['id','intermediary_id','name','regime','source'],immutable:['intermediary_id','regime']},
 deposit:{table:'securities_deposits',key:'id',fields:['id','intermediary_id','fiscal_relationship_id','name','source'],immutable:['intermediary_id','fiscal_relationship_id']},
 account:{table:'cash_account_relationships',key:'account_id',fields:['account_id','intermediary_id','fiscal_relationship_id','source'],immutable:['intermediary_id','fiscal_relationship_id']},
 mapping:{table:'movement_custody',key:'movement_id',fields:['movement_id','deposit_id','movement_revision','source','recorded_at'],immutable:[]}
};
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function object(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Campi non riconosciuti.');}
function id(v,optional=false){if(v==null&&optional)return null;if(!Number.isSafeInteger(v)||v<1)fail('Identificativo non valido.');return v;}
function string(v,k,max=500,optional=false){if(v==null&&optional)return null;if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(k+' non valido.');return v.trim();}
function read(db){
 const c=custody.load(db),data={},loaded={relationship:c.relationships,deposit:c.deposits,account:c.accountLinks,mapping:c.maps};
 for(const [kind,s] of Object.entries(specs)){
  const rows=loaded[kind]?[...loaded[kind]].sort((a,b)=>a[s.key]-b[s.key]):db.prepare('SELECT * FROM '+s.table+' ORDER BY '+s.key+' LIMIT 2001').all();
  if(rows.length>2000)fail('Limite anagrafica raggiunto.',409);
  data[kind]=rows;
 }
 const accounts=db.prepare('SELECT * FROM accounts ORDER BY id LIMIT 101').all();
 if(accounts.length>100)fail('Limite conti raggiunto.',409);
 return {...c,data,accounts,revision:hash([c.instruments,c.entries,accounts,data,...(c.identityEvents.length?[c.identityEvents.map(x=>x.digest)]:[])])};
}
function inventory(db){
 const c=read(db);
 return {status:'staging',schema:3,revision:c.revision,productionReady:false,intermediaries:c.data.intermediary,relationships:c.data.relationship, deposits:c.data.deposit,accountLinks:c.data.account,accounts:c.accounts.map(a=>({id:a.id,name:a.name,currency:a.currency,legacyIntermediary:a.intermediary})),instruments:c.instruments.map(i=>({id:i.id,ticker:i.ticker,name:i.name})),movements:c.entries.filter(e=>e.movement.instrument_id!=null).map(e=>{const m=e.movement;return {id:m.id,revision:e.revision,instrumentId:m.instrument_id,accountId:m.account_id,date:m.operation_date,sequence:m.sequence_no,operation:m.operation,quantity:m.quantity,depositId:e.mapping?.deposit_id??null,mappingSource:e.mapping?.source??null,mappingRecordedAt:e.mapping?.recorded_at??null,transferId:e.transfer?.out.id??null,corporateId:e.corporate?.legs[0].id??null,mergerId:e.merger?.legs[0].outId??null,spinoffId:e.spinoff?.legs[0].outId??null,capitalId:e.capital?.legs[0].id??null,rightsId:e.rights?.eventId??null,fractionId:e.fraction?.legs[0].id??null,bootId:e.boot?.legs[0].outId??null,mappingStale:!!e.mapping&&e.mapping.movement_revision!==e.revision};})};
}
function plan(db,manifest,now=new Date().toISOString()){
 object(manifest,['revision','actor','reason','changes']);
 const actor=string(manifest.actor,'Operatore',160),reason=string(manifest.reason,'Motivazione');
 if(!Array.isArray(manifest.changes)||!manifest.changes.length||manifest.changes.length>2000)fail('Indicare da 1 a 2000 modifiche.');
 const c=read(db);
 if(manifest.revision!==c.revision)fail('Archivio cambiato: rigenerare inventario e piano.',409);
 const maps=Object.fromEntries(Object.entries(specs).map(([k,s])=>[k,new Map(c.data[k].map(r=>[r[s.key],r]))]));
 const entryMap=new Map(c.entries.map(e=>[e.movement.id,e])),accounts=new Set(c.accounts.map(a=>a.id)),seen=new Set(),diff=[];
 const timestamp=new Date(now).toISOString();
 for(const x of manifest.changes){
  object(x,['kind','action','record']);
  if(!Object.hasOwn(specs,x.kind)||!['upsert','revoke'].includes(x.action)||x.action==='revoke'&&x.kind!=='mapping')fail('Operazione non supportata.');
  const s=specs[x.kind],r=x.record;
  object(r,x.action==='revoke'?[s.key,'source','movement_revision']:s.fields.filter(k=>k!=='recorded_at'));
  const k=id(r[s.key]),tag=x.kind+':'+k;
  if(seen.has(tag))fail('Modifica duplicata nel lotto.');seen.add(tag);
  const old=maps[x.kind].get(k)??null;let after=null;
  if(x.kind==='mapping'){
   const entry=entryMap.get(k);
   if(!entry||entry.movement.instrument_id==null)fail('Movimento titoli non trovato.');
   if(entry.boot)fail('Associazioni dei concambi con conguaglio protette.',409);
   if(entry.fraction)fail('Associazioni delle liquidazioni di frazioni protette.',409);
   if(entry.rights)fail('Associazioni dei diritti protette.',409);
   if(entry.capital)fail('Associazioni dei rimborsi di capitale protette.',409);
   if(entry.spinoff)fail('Associazioni delle scissioni protette.',409);
   if(entry.merger)fail('Associazioni dei concambi protette.',409);
   if(entry.corporate)fail('Associazioni degli eventi societari protette.',409);
   if(entry.transfer)fail('Associazioni dei trasferimenti titoli protette: riconciliazione congiunta obbligatoria.',409);
   if(r.movement_revision!==entry.revision)fail('Revisione del movimento non aggiornata.',409);
   const source=string(r.source,'Fonte documentale');
   if(x.action==='revoke'){if(!old)fail('Associazione da revocare non trovata.');}
   else after={movement_id:k,deposit_id:id(r.deposit_id),movement_revision:entry.revision,source,recorded_at:timestamp};
   if(x.action==='revoke')diff.push({kind:x.kind,key:k,before:old,after:null,source});
  }else if(x.kind==='intermediary'){
   after={id:k,name:string(r.name,'Nome',160),reference:string(r.reference,'Riferimento',160,true),source:string(r.source,'Fonte documentale')};
  }else if(x.kind==='relationship'){
   if(!['amministrato','dichiarativo','gestito','unknown'].includes(r.regime))fail('Regime non valido.');
   after={id:k,intermediary_id:id(r.intermediary_id),name:string(r.name,'Nome',160),regime:r.regime,source:string(r.source,'Fonte documentale')};
  }else if(x.kind==='deposit'){
   after={id:k,intermediary_id:id(r.intermediary_id),fiscal_relationship_id:id(r.fiscal_relationship_id,true),name:string(r.name,'Nome',160),source:string(r.source,'Fonte documentale')};
  }else{
   if(!accounts.has(k))fail('Conto monetario inesistente.');
   after={account_id:k,intermediary_id:id(r.intermediary_id),fiscal_relationship_id:id(r.fiscal_relationship_id,true),source:string(r.source,'Fonte documentale')};
  }
  if(old&&after&&s.immutable.some(k=>old[k]!==after[k]))fail('Identità o relazione storica immutabile: creare un nuovo record o attendere la migrazione documentata.',409);
  if(after){maps[x.kind].set(k,after);diff.push({kind:x.kind,key:k,before:old,after,source:after.source});}
  else maps[x.kind].delete(k);
 }
 for(const m of Object.values(maps))if(m.size>2000)fail('Limite anagrafica raggiunto.',409);
 for(const kind of ['intermediary','relationship','deposit']){
  const names=new Set(),existingNames=new Map(c.data[kind].map(r=>[JSON.stringify([r.intermediary_id??null,r.name.normalize('NFKC').toLocaleLowerCase('it-IT')]),r.id]));
  for(const r of maps[kind].values()){
   const key=JSON.stringify([r.intermediary_id??null,r.name.normalize('NFKC').toLocaleLowerCase('it-IT')]);
   if(names.has(key))fail('Denominazione duplicata nello stesso perimetro.');names.add(key);
   if(existingNames.has(key)&&existingNames.get(key)!==r.id)fail('Denominazione già assegnata: correggere prima il record precedente.',409);
  }
 }
 for(const kind of ['relationship','deposit','account'])for(const r of maps[kind].values()){
  if(!maps.intermediary.has(r.intermediary_id))fail('Intermediario inesistente.');
  if(r.fiscal_relationship_id!=null&&maps.relationship.get(r.fiscal_relationship_id)?.intermediary_id!==r.intermediary_id)fail('Rapporto fiscale di altro intermediario o inesistente.');
 }
 let replay;
 try{replay=custody.replayCustody(c.instruments,c.entries.map(e=>({...e,mapping:maps.mapping.get(e.movement.id)??null})),{...c,deposits:[...maps.deposit.values()],relationships:[...maps.relationship.values()],accountLinks:[...maps.account.values()]});}
 catch(e){const codes={CUSTODY_PARTIAL_INSTRUMENT_MAPPING:'Associare l’intero storico dello strumento nello stesso lotto, oppure revocarlo interamente.',CUSTODY_STALE_MAPPING:'Associazione storica da riconfermare.',CUSTODY_CASH_INTERMEDIARY_MISMATCH:'Conto monetario e deposito di intermediari differenti.',CUSTODY_DEPOSIT_MISSING:'Deposito inesistente.',CUSTODY_FISCAL_MISMATCH:'Rapporto fiscale incoerente.'};fail(codes[e.message]??(/Quantità superiore alla posizione/.test(e.message)?'Vendita oltre disponibilità del deposito.':'Replay della custodia non valido.'),409);}
 // Time of recording is not part of the approval digest; commit uses its own clock.
 const fingerprint=hash([c.revision,actor,reason,diff.map(d=>({...d,after:d.after&&d.kind==='mapping'?{...d.after,recorded_at:null}:d.after}))]);
 return {status:'ready',revision:c.revision,approval:fingerprint,actor,reason,diff,positions:replay.positions,aggregate:replay.aggregate,accountFlows:replay.accountFlows,issues:replay.issues,complete:replay.complete,certified:false,productionReady:false};
}
function preview(db,manifest,now){db.exec('BEGIN');try{const p=plan(db,manifest,now);db.exec('COMMIT');return p;}catch(e){db.exec('ROLLBACK');throw e;}}
function commit(db,manifest,approval,now=new Date().toISOString()){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)fail('Vincoli SQLite non attivi.',409);
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,manifest,now);
  if(typeof approval!=='string'||approval!==p.approval)fail('Conferma non corrispondente all’anteprima.',409);
  const order=Object.keys(specs);
  for(const d of [...p.diff].sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind))){
   const s=specs[d.kind];
   if(d.after==null)db.prepare('DELETE FROM '+s.table+' WHERE '+s.key+'=?').run(d.key);
   else if(d.before)db.prepare('UPDATE '+s.table+' SET '+s.fields.filter(k=>k!==s.key).map(k=>k+'=?').join(',')+' WHERE '+s.key+'=?').run(...s.fields.filter(k=>k!==s.key).map(k=>d.after[k]),d.key);
   else db.prepare('INSERT INTO '+s.table+'('+s.fields.join(',')+') VALUES('+s.fields.map(()=>'?').join(',')+')').run(...s.fields.map(k=>d.after[k]));
   db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?,?)').run(now,p.actor,'custody_'+d.kind,String(d.key),d.after==null?'revoke':d.before?'correct':'create',d.before?JSON.stringify(d.before):null,JSON.stringify({record:d.after,source:d.source,reason:p.reason,approval}));
  }
  if(db.prepare('PRAGMA foreign_key_check').get())fail('Relazioni SQLite incoerenti.',409);
  const result=custody.inspect(db);
  if(hash(result.positions)!==hash(p.positions)||hash(result.accountFlows)!==hash(p.accountFlows)||hash(result.issues)!==hash(p.issues))fail('Replay dopo scrittura non coerente.',409);
  db.exec('COMMIT');return {ok:true,status:'staged',changes:p.diff.length,complete:result.complete,certified:false,productionReady:false};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={inventory,preview,commit,context:read};
