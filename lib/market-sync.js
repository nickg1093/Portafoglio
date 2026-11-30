'use strict';
const {gaps,date}=require('./market-store');
const DAY=86400000;
function days(start,end,isTradingDay){date(start);date(end);if(typeof isTradingDay!=='function')throw Error('CALENDAR_REQUIRED');const a=Date.parse(start+'T00:00:00Z'),b=Date.parse(end+'T00:00:00Z');if(b<a||b-a>3660*DAY)throw Error('HISTORY_WINDOW_LIMIT');const out=[];for(let t=a;t<=b;t+=DAY){const d=new Date(t).toISOString().slice(0,10);if(isTradingDay(d))out.push(d);}return out;}
function months(start,end){date(start+'-01');date(end+'-01');if(start>end)throw Error('HISTORY_WINDOW');const out=[];let d=new Date(start+'-01T00:00:00Z');while(d.toISOString().slice(0,7)<=end){if(out.length>=1200)throw Error('HISTORY_WINDOW_LIMIT');out.push(d.toISOString().slice(0,7));d.setUTCMonth(d.getUTCMonth()+1);}return out;}
const sourceDelay=s=>s==='ISTAT'?15000:1000;
function createSync(store,{clock=()=>new Date().toISOString(),rss=()=>process.memoryUsage().rss,maxRSS=350*1024*1024,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 let busy=false;
 async function run(tasks){
  if(busy)return {status:'busy',results:[]};busy=true;const results=[];
  try{const ordered=[...tasks].sort((a,b)=>(store.state(a.key)?.last_attempt??'').localeCompare(store.state(b.key)?.last_attempt??''));for(const t of ordered){if(rss()>maxRSS){results.push({key:t.key,status:'memory_limit'});break;}
    let now=clock();const old=store.state(t.key);
    if(old?.retry_after&&old.retry_after>now){results.push({key:t.key,status:'backoff'});continue;}
    if(old?.last_success&&t.ttlMs&&Date.parse(now)-Date.parse(old.last_success)<t.ttlMs){results.push({key:t.key,status:'fresh'});continue;}
    if(!store.reserve(t.source,now,sourceDelay(t.source))){
      const at=store.sourceAllowedAt?.(t.source);const delay=at?Date.parse(at)-Date.parse(now):Infinity;
      if(delay>0&&delay<=sourceDelay(t.source)){await wait(delay+25);now=clock();}
      if(delay>sourceDelay(t.source)||!store.reserve(t.source,now,sourceDelay(t.source))){results.push({key:t.key,status:'source_wait'});continue;}
    }
    try{
     let wanted=t.expected;
     if(wanted){if(!Array.isArray(wanted)||!wanted.length){results.push({key:t.key,status:'no_periods'});continue;}
      // For provisional providers remember successful attempts via TTL, but do
      // not mark provisional observations as verified coverage.
      const verified=store.covered(t.kind,t.series_key,wanted[0],wanted.at(-1));
      const covered=new Set([...verified,...(t.coverageSource&&store.acquired?store.acquired(t.kind,t.series_key,wanted[0],wanted.at(-1),t.coverageSource):[])]);
      if(new Set(wanted).size!==wanted.length||wanted.some((p,i)=>i>0&&p<=wanted[i-1]))throw Error('EXPECTED_PERIOD_ORDER');
      const recheck=new Set(t.recheck??[]);const batches=gaps(wanted,new Set(wanted.filter(p=>covered.has(p)&&!recheck.has(p))),t.batchSize??90);
      // Advance over incomplete/provisional batches; revisit them only after a full pass.
      const batch=batches.find(b=>!old?.cursor||b.at(-1)>old.cursor)||batches[0];
      if(!batch){results.push({key:t.key,status:t.coverageSource&&wanted.some(p=>!verified.has(p))?'acquired_unverified':'complete'});continue;}
      wanted=batch;
     }
     const rows=await t.fetch({start:wanted?.[0],end:wanted?.at(-1),now});
     if(!Array.isArray(rows)||!rows.length)throw Error('SOURCE_EMPTY');
     if(wanted&&rows.some(r=>r.kind!==t.kind||r.series_key!==t.series_key||!wanted.includes(r.period)))throw Error('UNEXPECTED_SERIES_OR_PERIOD');
     const n=store.write(rows);
     const missing=wanted?wanted.filter(p=>!rows.some(r=>r.period===p&&r.quality==='verified')):[];
     // Cursor is diagnostic only. A partially covered batch never claims complete.
     store.setState({key:t.key,at:now,success:now,failures:0,cursor:wanted?.at(-1),error:missing.length?'PARTIAL_COVERAGE':null});
     results.push({key:t.key,status:missing.length?'partial':'updated',count:n,missing:missing.length});
    }catch(e){const failures=(old?.failures??0)+1,code=/^(?:HTTP_\d{3}|[A-Z_]{3,80})$/.test(e.message)?e.message:'SOURCE_ERROR';
     const base=[401,403].includes(e.status)?24*3600000:e.status===429?60000:30000;
     const delay=Math.max(Math.min(48*3600000,base*2**Math.min(failures-1,8)),Number.isFinite(e.retryMs)?e.retryMs:0);
     if([401,403,429].includes(e.status))store.block(t.source,new Date(Date.parse(now)+delay).toISOString());
     store.setState({key:t.key,at:now,success:old?.last_success??null,retry:new Date(Date.parse(now)+delay).toISOString(),failures,error:code,cursor:old?.cursor??null});
     results.push({key:t.key,status:'unavailable',error:code});
    }
  }return {status:'ok',results};}finally{busy=false;}
 }
 return {run};
}
module.exports={days,months,createSync};
