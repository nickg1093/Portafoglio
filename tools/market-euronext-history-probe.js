'use strict';
// Probe the public Euronext Live historical-price form, not its licensed API.
// Do not use auth, cookies, impersonation, or retry on denial.
const listings=[['IT0005532723','MOTX'],['IT0005565400','MOTX'],['IT0005594483','MOTX'],['BE0000351602','MOTX'],['IT0005525552','ETLX']];
async function run(){
 const end=new Date().toISOString().slice(0,10),start=new Date(Date.parse(end+'T00:00:00Z')-15*86400000).toISOString().slice(0,10);
 for(const [isin,mic] of listings){
  const u='https://live.euronext.com/en/ajax/getHistoricalPricePopup/'+isin+'-'+mic;
  try{
   const r=await fetch(u,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','Accept':'text/html, application/json','User-Agent':'Portafoglio personal market-data/1.0'},body:new URLSearchParams({adjusted:'N',startdate:start,enddate:end,nbSession:'10'})});
   if(!r.ok){console.log(JSON.stringify({isin,mic,status:r.status}));if([401,403,429].includes(r.status))break;continue;}
   const reader=r.body.getReader(),decoder=new TextDecoder('utf-8'),chunks=[];let n=0;
   try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.length;if(n>300000)throw Error('LIMIT');chunks.push(decoder.decode(x.value,{stream:true}));}chunks.push(decoder.decode());}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
   const s=chunks.join(''),rows=[...s.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].slice(0,5).map(x=>[...x[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(y=>y[1].replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim()));
   console.log(JSON.stringify({isin,mic,status:r.status,bytes:n,contentType:r.headers.get('content-type'),rows,identity:s.includes(isin),sample:rows.length?undefined:s.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').slice(0,250)}));
  }catch(e){console.log(JSON.stringify({isin,mic,error:e?.message==='LIMIT'?'LIMIT':'SOURCE_ERROR'}));}
  await new Promise(r=>setTimeout(r,1100));
 }
}
run();
