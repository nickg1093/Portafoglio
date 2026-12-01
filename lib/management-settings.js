'use strict';
// Versioned management preferences. Never overwrite imported parameters,
// historical movements, contractual fields or statutory fiscal rules.
const {createHash}=require('node:crypto');
const {date}=require('./market-store');
const S=10n**18n,KEYS={allocation:'management.v1.allocation',commission:'management.v1.commission'};
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function civil(v){try{return date(v);}catch{fail('Data non valida.');}}
function obj(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Richiesta non valida.');}
function str(v,k,max=500){if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail(k+' obbligatoria o non valida.');return v.trim();}
function dec(v,k,{fraction=false,optional=false}={}){
 if(v==null&&optional)return null;
 if(typeof v!=='string'||!/^\d{1,15}(?:\.\d{1,18})?$/.test(v))fail(k+': numero non valido.');
 const [a,b='']=v.split('.'),n=BigInt(a)*S+BigInt(b.padEnd(18,'0'));if(fraction&&n>S)fail(k+': peso superiore al 100%.');
 const f=b.replace(/0+$/,'');return a.replace(/^0+(?=\d)/,'')+(f?'.'+f:'');
}
function units(v){const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function classes(db){
 const old=db.prepare('SELECT asset_class,name,target_weight FROM allocation_targets ORDER BY asset_class LIMIT 101').all();
 const rows=db.prepare('SELECT DISTINCT asset_class FROM instruments ORDER BY asset_class LIMIT 101').all();
 const map=new Map(old.map(r=>[r.asset_class,{key:r.asset_class,name:r.name,imported:r.target_weight}]));
 for(const r of rows){const k=r.asset_class??'Non classificato';if(!map.has(k))map.set(k,{key:k,name:k,imported:null});}
 if(map.size>100)fail('Limite classi raggiunto.',409);
 return [...map.values()];
}
function versions(db,action){
 const rows=db.prepare('SELECT * FROM parameters WHERE key=? ORDER BY valid_from,id LIMIT 101').all(KEYS[action]);
 if(rows.length>100)fail('Limite versioni raggiunto.',409);
 return rows.map(r=>({...r,policy:JSON.parse(r.value),revision:hash(r)}));
}
function effective(db,action,asOf){
 const all=versions(db,action),matches=all.filter(r=>r.valid_from!=null&&r.valid_from<=asOf&&(r.valid_to==null||r.valid_to>asOf));
 if(matches.length>1)fail('Versioni sovrapposte: impostazioni da riconciliare.',409);
 return matches[0]??null;
}
function allocationPolicy(db,asOf){return effective(db,'allocation',asOf);}
function commissionPolicy(db,asOf){return effective(db,'commission',asOf);}
function validateAllocation(db,b){
 obj(b,['basis','weights','cashWeight']);
 if(!['securities','portfolio'].includes(b.basis)||!Array.isArray(b.weights)||b.weights.length>100)fail('Perimetro o pesi non validi.');
 const known=classes(db),allowed=new Set(known.map(x=>x.key)),seen=new Set();
 const weights=b.weights.map(x=>{obj(x,['key','weight']);if(!allowed.has(x.key)||seen.has(x.key))fail('Classe sconosciuta o duplicata.');seen.add(x.key);return {key:x.key,weight:dec(x.weight,'Peso',{fraction:true})};}).sort((a,b)=>a.key.localeCompare(b.key));
 if(weights.length!==known.length)fail('Indicare il peso esplicito di tutte le classi, anche zero.');
 const cashWeight=b.basis==='portfolio'?dec(b.cashWeight,'Liquidità',{fraction:true}):null;
 if(b.basis==='securities'&&b.cashWeight!=null)fail('Liquidità non pertinente al perimetro soli titoli.');
 if(weights.reduce((n,x)=>n+units(x.weight),cashWeight==null?0n:units(cashWeight))!==S)fail('La somma degli obiettivi deve essere esattamente 100%.');
 return {basis:b.basis,weights,cashWeight};
}
function validateCommission(db,b){
 obj(b,['buy','sell','overrides']);
 if(!Array.isArray(b.overrides)||b.overrides.length>100)fail('Commissioni non valide.');
 const known=new Set(db.prepare('SELECT id FROM instruments LIMIT 101').all().map(r=>r.id)),seen=new Set();
 const amount=(v)=>dec(v,'Commissione EUR',{optional:true});
 const overrides=b.overrides.map(x=>{obj(x,['id','buy','sell']);if(!known.has(x.id)||seen.has(x.id))fail('Strumento sconosciuto o duplicato.');seen.add(x.id);const buy=amount(x.buy),sell=amount(x.sell);if(buy==null&&sell==null)fail('Commissione specifica vuota.');return {id:x.id,buy,sell};}).sort((a,b)=>a.id-b.id);
 return {buy:amount(b.buy),sell:amount(b.sell),overrides};
}
function list(db,{now=new Date().toISOString()}={}){
 const asOf=today(now),instruments=db.prepare('SELECT id,ticker,name,buy_commission,sell_commission FROM instruments ORDER BY ticker LIMIT 101').all();
 if(instruments.length>100)fail('Limite strumenti raggiunto.',409);
 const settings={};
 for(const action of Object.keys(KEYS)){const all=versions(db,action);settings[action]={active:effective(db,action,asOf),latest:all.at(-1)??null,versions:all};}
 const imported=db.prepare("SELECT key,valid_from,valid_to,value,source FROM parameters WHERE key NOT IN (?,?) ORDER BY key,valid_from LIMIT 201").all(KEYS.allocation,KEYS.commission);
 const fiscal=db.prepare('SELECT rule_type,subject,valid_from,valid_to,rate,income_nature,source FROM tax_rules ORDER BY rule_type,subject,valid_from LIMIT 201').all();
 const market=db.prepare('SELECT kind,source,quality,count(*) AS count,min(period) AS first,max(period) AS last,max(fetched_at) AS fetchedAt FROM market_observations GROUP BY kind,source,quality ORDER BY kind,source,quality LIMIT 101').all();
 return {status:'ready',asOf,settings,classes:classes(db),instruments,imported:imported.slice(0,200),fiscal:fiscal.slice(0,200),market:market.slice(0,100),truncated:{imported:imported.length>200,fiscal:fiscal.length>200,market:market.length>100},limits:{fiscalFrom:'2021-01-01',fiscalTo:'2026-12-31',storage:'sqlite_local',marketConfiguration:'server_managed'}};
}
function save(db,b,now=new Date().toISOString(),actor=null){
 obj(b,['action','revision','validFrom','policy','source','reason']);
 if(!Object.hasOwn(KEYS,b.action))fail('Parametro non modificabile.');
 const asOf=today(now),from=civil(b.validFrom);
 if(from<asOf)fail('Decorrenza retroattiva non consentita.');
 if(from>String(Number(asOf.slice(0,4))+2)+'-12-31')fail('Decorrenza troppo lontana.');
 const source=str(b.source,'Fonte o motivazione documentale'),reason=str(b.reason,'Motivazione della revisione');
 db.exec('BEGIN IMMEDIATE');
 try{
  const all=versions(db,b.action),old=all.at(-1)??null;
  if((old?.revision??null)!==(b.revision??null))fail('Impostazioni aggiornate altrove. Ricaricare.',409);
  if(old&&from<old.valid_from)fail('Decorrenza precedente all’ultima versione programmata.',409);
  const policy=b.action==='allocation'?validateAllocation(db,b.policy):validateCommission(db,b.policy);
  let id;
  if(old&&from===old.valid_from){db.prepare('UPDATE parameters SET value=?,source=? WHERE id=?').run(JSON.stringify(policy),source,old.id);id=old.id;}
  else {
   if(all.length>=100)fail('Limite versioni raggiunto.',409);
   if(old)db.prepare('UPDATE parameters SET valid_to=? WHERE id=?').run(from,old.id);
   id=Number(db.prepare('INSERT INTO parameters(key,valid_from,value,source) VALUES(?,?,?,?)').run(KEYS[b.action],from,JSON.stringify(policy),source).lastInsertRowid);
  }
  const after=db.prepare('SELECT * FROM parameters WHERE id=?').get(id);
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?,?)').run(now,actor,'management_setting',b.action,old?'update':'create',old?JSON.stringify(old):null,JSON.stringify({setting:after,reason}));
  db.exec('COMMIT');return {ok:true,storage:'sqlite_local',revision:hash(after)};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={list,save,allocationPolicy,commissionPolicy,classes};
