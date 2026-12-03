'use strict';
// Accepts a synchronous SQLite connection (prepare/run/get/all, exec).
// The driver is deliberately supplied by the caller; no new runtime dependency.
const KINDS=new Set(['price','fx','index','rebase','coefficient']);
const KEY=/^[A-Za-z0-9_.:%|/-]{1,180}$/;
function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('INVALID_DATE');const t=new Date(v+'T00:00:00Z');if(isNaN(t)||t.toISOString().slice(0,10)!==v)throw Error('INVALID_DATE');return v;}
function timestamp(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v)||!Number.isFinite(Date.parse(v)))throw Error('INVALID_TIMESTAMP');date(v.slice(0,10));return new Date(v).toISOString();}
function positive(v){if(typeof v!=='string'||v.length>65||!/^\d+(?:\.\d{1,24})?$/.test(v)||!/[1-9]/.test(v))throw Error('INVALID_DECIMAL');const [a,b='']=v.split('.');const f=b.replace(/0+$/,'');return a.replace(/^0+(?=\d)/,'')+(f?'.'+f:'');}
function normalize(r){if(!KINDS.has(r.kind)||![r.series_key,r.source,r.unit].every(x=>typeof x==='string'&&KEY.test(x)))throw Error('INVALID_SERIES');if(r.kind==='index'){date(r.period+'-01');}else date(r.period);const quality=r.quality;if(!['verified','provisional'].includes(quality))throw Error('INVALID_QUALITY');const fetched_at=timestamp(r.fetched_at),observed_at=r.observed_at==null?null:timestamp(r.observed_at);if(observed_at&&observed_at>fetched_at)throw Error('FUTURE_OBSERVATION');const metadata_json=JSON.stringify(r.metadata??{});if(metadata_json.length>4096)throw Error('METADATA_LIMIT');return {kind:r.kind,series_key:r.series_key,period:r.period,source:r.source,value:positive(r.value),unit:r.unit,observed_at,fetched_at,quality,metadata_json};}
function createStore(db){
 const put=()=>db.prepare("INSERT INTO market_observations VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(kind,series_key,period,source) DO UPDATE SET value=excluded.value,unit=excluded.unit,observed_at=excluded.observed_at,fetched_at=excluded.fetched_at,quality=excluded.quality,metadata_json=excluded.metadata_json WHERE excluded.fetched_at>=market_observations.fetched_at AND (market_observations.quality!='verified' OR excluded.quality='verified') AND (market_observations.observed_at IS NULL OR (excluded.observed_at IS NOT NULL AND excluded.observed_at>=market_observations.observed_at)) AND (excluded.value<>market_observations.value OR excluded.unit<>market_observations.unit OR excluded.observed_at IS NOT market_observations.observed_at OR excluded.quality<>market_observations.quality OR excluded.metadata_json<>market_observations.metadata_json)");
 const read=db.prepare('SELECT * FROM market_observations WHERE kind=? AND series_key=? AND period=? ORDER BY source');
 const latest=db.prepare('SELECT * FROM market_observations WHERE kind=? AND series_key=? AND period<=? ORDER BY period DESC,fetched_at DESC LIMIT 50');
 const range=db.prepare('SELECT DISTINCT period FROM market_observations WHERE kind=? AND series_key=? AND period BETWEEN ? AND ? AND quality=? ORDER BY period');
 // Protect manually imported history inside the same write transaction.
 // Ordinary current quotes, index vintages and authenticated projection
 // refresh retain their own update rules.
 function rawClose(r){
  const m=JSON.parse(r.metadata_json);
  return ['close','officialClose'].includes(m?.priceType)&&m?.splitAdjustment==='raw';
 }
 function writeAtomic(rows,max,history=false){
  if(!Array.isArray(rows)||rows.length>max)throw Error('BATCH_LIMIT');
  const clean=rows.map(normalize),statement=put();let changed=0;
  db.exec('BEGIN IMMEDIATE');
  try{
   for(const r of clean){
    if(history){
     if(r.kind!=='price')throw Error('HISTORY_PRICE_REQUIRED');
     for(const old of read.all(r.kind,r.series_key,r.period)){
      if(old.quality!=='verified')continue;
      if(r.quality==='verified'&&rawClose(r)&&(rawClose(old)||old.source===r.source)){
       if(!rawClose(old)||old.unit!==r.unit||positive(old.value)!==r.value)throw Error('HISTORY_VERIFIED_CONFLICT');
      }
      // Never silently overwrite or downgrade an existing verified record
      // at the exact same storage key, even if the new file is provisional.
      if(old.source===r.source&&(r.quality!=='verified'||!rawClose(r)||!rawClose(old)||old.unit!==r.unit||positive(old.value)!==r.value))throw Error('HISTORY_VERIFIED_CONFLICT');
     }
    }
    changed+=Number(statement.run(...Object.values(r)).changes);
   }
   db.exec('COMMIT');
  }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
  return changed;
 }
 return {
  write:rows=>writeAtomic(rows,500),
  // Only for the authenticated, bounded market projection; never for untrusted HTTP requests.
  writeProjection:rows=>writeAtomic(rows,10000),
  // Validated local historical file: all rows from one document or none.
  writeAuthorizedHistory:rows=>writeAtomic(rows,10000,true),
  exact(kind,key,period){return read.all(kind,key,period);},
  covered(kind,key,start,end){return new Set(range.all(kind,key,start,end,'verified').map(r=>r.period));},
  acquired(kind,key,start,end,source){return new Set(db.prepare('SELECT DISTINCT period FROM market_observations WHERE kind=? AND series_key=? AND period BETWEEN ? AND ? AND source=? ORDER BY period').all(kind,key,start,end,source).map(r=>r.period));},
  latest(kind,key,asOf){return latest.all(kind,key,asOf);},
  state(key){return db.prepare('SELECT * FROM market_sync_state WHERE task_key=?').get(key)||null;},
  setState(r){db.prepare('INSERT INTO market_sync_state VALUES (?,?,?,?,?,?,?) ON CONFLICT(task_key) DO UPDATE SET last_attempt=excluded.last_attempt,last_success=excluded.last_success,retry_after=excluded.retry_after,failures=excluded.failures,error_code=excluded.error_code,cursor=excluded.cursor').run(r.key,r.at,r.success??null,r.retry??null,r.failures??0,r.error??null,r.cursor??null);},
  sourceAllowedAt(source){return db.prepare('SELECT next_allowed_at FROM market_source_status WHERE source=?').get(source)?.next_allowed_at??null;},
  reserve(source,now,delay){const at=timestamp(now),next=new Date(Date.parse(at)+delay).toISOString();const x=db.prepare('INSERT INTO market_source_status VALUES (?,?) ON CONFLICT(source) DO UPDATE SET next_allowed_at=excluded.next_allowed_at WHERE market_source_status.next_allowed_at<=?').run(source,next,at);return Number(x.changes)===1;},
  block(source,until){const t=timestamp(until);db.prepare('INSERT INTO market_source_status VALUES (?,?) ON CONFLICT(source) DO UPDATE SET next_allowed_at=excluded.next_allowed_at WHERE excluded.next_allowed_at>market_source_status.next_allowed_at').run(source,t);},
  shard(kind,key,start,end){return db.prepare('SELECT * FROM market_observations WHERE kind=? AND series_key=? AND period BETWEEN ? AND ? ORDER BY period,source LIMIT 501').all(kind,key,start,end);}
 };
}
// Freshness derives from observation, never from time of HTTP fetch. For daily
// series callers supply the last expected published period/calendar date.
function select(rows,{expectedPeriod,now,ttlMs=null,priority=[]}){
 const at=Date.parse(timestamp(now));
 const usable=rows.filter(r=>r.period<=expectedPeriod&&(!r.observed_at||Date.parse(r.observed_at)<=at)&&Date.parse(r.fetched_at)<=at);
 const rank=r=>{const p=priority.indexOf(r.source);return p<0?priority.length:p;};
 usable.sort((a,b)=>b.period.localeCompare(a.period)||Number(b.quality==='verified')-Number(a.quality==='verified')||rank(a)-rank(b)||b.fetched_at.localeCompare(a.fetched_at));
 if(!usable.length)return {value:null,status:'missing',verified:false,stale:false};
 const best=usable[0],stale=best.period!==expectedPeriod||(ttlMs!==null&&(!best.observed_at||at-Date.parse(best.observed_at)>ttlMs));
 // Only compare like-for-like units and timestamp, not different price types.
 const conflict=usable.some(r=>r!==best&&r.period===best.period&&r.unit===best.unit&&r.observed_at===best.observed_at&&r.quality==='verified'&&best.quality==='verified'&&r.value!==best.value);
 return {...best,verified:best.quality==='verified'&&!conflict,stale,status:conflict?'conflict':stale?'stale':best.quality};
}
function gaps(expected,covered,max=90){if(!Number.isInteger(max)||max<1||max>500)throw Error('BATCH_LIMIT');const result=[];let current=[];for(const p of expected){if(covered.has(p)){if(current.length)result.push(current);current=[];}else{current.push(p);if(current.length===max){result.push(current);current=[];}}}if(current.length)result.push(current);return result;}
module.exports={createStore,normalize,select,gaps,positive,date,timestamp};
