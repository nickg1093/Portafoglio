'use strict';
// Parallel replay on explicitly mapped custody positions. It does NOT replace
// v2 ledger consumers. Never derive custody from a cash account or institution name.
const {createHash}=require('node:crypto');
const {replay,historicalMovement}=require('./ledger');
const S=10n**18n;
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function dec(v){if(typeof v!=='string'||!/^[-+]?\d+(?:\.\d{1,18})?$/.test(v))throw Error('CUSTODY_DECIMAL');const [a,b='']=v.replace(/^[-+]/,'').split('.');return (BigInt(a)*S+BigInt(b.padEnd(18,'0')))*(v.startsWith('-')?-1n:1n);}
function fmt(n){if(n==null)return null;const a=n<0n?-n:n,f=(a%S).toString().padStart(18,'0').replace(/0+$/,'');return (n<0n?'-':'')+a/S+(f?'.'+f:'');}
const add=(a,b)=>a==null||b==null?null:a+b;
const amount=v=>v==null?null:dec(v);
const totals=['qty','cost','gross','net','referenceNet','proceedsGross','proceedsNet','referenceProceedsNet','invested','realized'];
function replayCustody(instruments,entries,{deposits=[],relationships=[],accountLinks=[]}={}){
 const master=new Map(instruments.map(i=>[i.id,i])),dm=new Map(deposits.map(d=>[d.id,d])),fm=new Map(relationships.map(f=>[f.id,f])),am=new Map(accountLinks.map(a=>[a.account_id,a]));
 if(master.size!==instruments.length||dm.size!==deposits.length||fm.size!==relationships.length||am.size!==accountLinks.length)throw Error('CUSTODY_DUPLICATE_ID');
 const synthetic=[],keys=new Map(),descriptors=new Map(),transformed=[],issues=[],unmapped=new Set(),mapped=new Set();
 const ids=new Set();
 function position(i,d){
  const k=JSON.stringify([i.id,d?.id??null]);
  if(!keys.has(k)){const id=keys.size+1;keys.set(k,id);synthetic.push({...i,id});descriptors.set(id,{instrumentId:i.id,depositId:d?.id??null,intermediaryId:d?.intermediary_id??null,fiscalRelationshipId:d?.fiscal_relationship_id??null});}
  return keys.get(k);
 }
 for(const entry of entries){
  const m=entry.movement;if(!m||m.id==null||ids.has(m.id))throw Error('CUSTODY_MOVEMENT_ID');ids.add(m.id);
  if(m.instrument_id==null){if(entry.mapping)throw Error('CUSTODY_CASH_ONLY_MAPPING');transformed.push(m);continue;}
  const i=master.get(m.instrument_id);if(!i)throw Error('CUSTODY_INSTRUMENT_MISSING');
  let d=null;
  if(entry.mapping){
   const map=entry.mapping;if(map.movement_id!==m.id||map.movement_revision!==entry.revision)throw Error('CUSTODY_STALE_MAPPING');
   d=dm.get(map.deposit_id);if(!d)throw Error('CUSTODY_DEPOSIT_MISSING');
   if(d.fiscal_relationship_id!=null&&fm.get(d.fiscal_relationship_id)?.intermediary_id!==d.intermediary_id)throw Error('CUSTODY_FISCAL_MISMATCH');
   if(d.fiscal_relationship_id==null||fm.get(d.fiscal_relationship_id)?.regime==='unknown')issues.push({code:'FISCAL_RELATIONSHIP_UNKNOWN',movementId:m.id});
   const link=am.get(m.account_id);
   if(link&&link.intermediary_id!==d.intermediary_id)throw Error('CUSTODY_CASH_INTERMEDIARY_MISMATCH');
   if(!link)issues.push({code:'CASH_RELATIONSHIP_UNKNOWN',movementId:m.id});
   mapped.add(i.id);
  }else{unmapped.add(i.id);issues.push({code:'CUSTODY_UNKNOWN',movementId:m.id});}
  // A mapped and an unmapped trade cannot safely share quantities or cost.
  const id=position(i,d);
  transformed.push({...m,instrument_id:id,account_id:d?d.id:m.account_id});
 }
 const mixed=[...mapped].filter(id=>unmapped.has(id));
 if(mixed.length)throw Error('CUSTODY_PARTIAL_INSTRUMENT_MAPPING');
 const calculations=[],cash=new Map();let ix=0,unassigned=0;
 const r=replay(synthetic,transformed,a=>{
  const m=entries[ix++].movement;
  calculations.push({movementId:m.id,...a});
  if(m.account_id==null){unassigned++;return;}
  const c=cash.get(m.account_id)??{gross:0n,net:0n};
  c.gross+=dec(a.gross);c.net=add(c.net,amount(a.net));cash.set(m.account_id,c);
 });
 const positions=r.positions.map(p=>({...p,...descriptors.get(p.id),id:undefined}));
 const aggregated=new Map(instruments.map(i=>[i.id,Object.fromEntries(totals.map(k=>[k,0n]))]));
 for(const p of positions){const a=aggregated.get(p.instrumentId);for(const k of totals)a[k]=add(a[k],amount(p[k]));}
 const aggregate=[...aggregated].map(([id,a])=>({id,...Object.fromEntries(totals.map(k=>[k,fmt(a[k])]))}));
 return {positions,aggregate,accountFlows:[...cash].map(([id,c])=>({id,gross:fmt(c.gross),net:fmt(c.net)})),unassigned,calculations,issues,complete:issues.length===0,certified:false};
}
function load(db){
 if(db.prepare('PRAGMA user_version').get().user_version!==3)throw Error('CUSTODY_SCHEMA_REQUIRED');
 const instruments=db.prepare('SELECT * FROM instruments ORDER BY id LIMIT 101').all().map(r=>({...r,indexed:['BTP Italia','BTP€i'].includes(r.structure)}));
 const rows=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all();
 const read=t=>db.prepare('SELECT * FROM '+t+' LIMIT 2001').all();
 const deposits=read('securities_deposits'),relationships=read('fiscal_relationships'),accountLinks=read('cash_account_relationships'),maps=read('movement_custody');
 if(instruments.length>100||rows.length>2000||[deposits,relationships,accountLinks,maps].some(x=>x.length>2000))throw Error('CUSTODY_LIMIT');
 const byId=new Map(maps.map(m=>[m.movement_id,m]));
 const entries=rows.map(({cached_json,...m})=>{
  if(m.import_batch_id!=null&&typeof cached_json!=='string')throw Error('HISTORICAL_INPUT_MISSING');
  return {movement:m.import_batch_id!=null?historicalMovement(m,JSON.parse(cached_json)):m,revision:m.import_batch_id!=null?hash([m,cached_json]):hash(m),mapping:byId.get(m.id)??null};
 });
 return {instruments,entries,deposits,relationships,accountLinks};
}
function inspect(db){const c=load(db);return replayCustody(c.instruments,c.entries,c);}
module.exports={replayCustody,inspect,load,revision:hash};
