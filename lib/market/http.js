'use strict';
const HOSTS=new Set(['www.istat.it','www.gazzettaufficiale.it','www.emilia.camcom.it','esploradati.istat.it','ec.europa.eu','data-api.ecb.europa.eu','www.dt.mef.gov.it','www.borsaitaliana.it','grafici.borsaitaliana.it','www.simpletoolsforinvestors.eu','query1.finance.yahoo.com','query2.finance.yahoo.com']);
async function getText(url,{fetchImpl=fetch,accept='text/plain, text/csv, application/json, text/html',limit=2_000_000,timeout=15000,hosts=HOSTS}={}){
 const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||u.port||!hosts.has(u.hostname))throw Error('SOURCE_NOT_ALLOWED');
 const res=await fetchImpl(u,{redirect:'error',headers:{Accept:accept,'User-Agent':'Portafoglio personal market-data/1.0'},signal:AbortSignal.timeout(timeout)});
 if(!res.ok){const e=Error('HTTP_'+res.status);e.status=res.status;const h=res.headers.get('retry-after');if(h){const delay=/^\d+$/.test(h)?Number(h)*1000:Math.max(0,Date.parse(h)-Date.now());if(Number.isFinite(delay))e.retryMs=delay;}await res.body?.cancel().catch(()=>{});throw e;}
 if(Number(res.headers.get('content-length'))>limit)throw Error('PAYLOAD_LIMIT');
 if(!res.body)throw Error('EMPTY_RESPONSE');const reader=res.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let total=0,out='';
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit)throw Error('PAYLOAD_LIMIT');out+=decoder.decode(value,{stream:true});}out+=decoder.decode();return out;}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
// Small bounded RFC4180 parser; reject malformed or duplicate headers.
function csv(text,delimiter=','){if(![',',';'].includes(delimiter))throw Error('CSV_DELIMITER');const rows=[];let row=[],field='',quoted=false,closed=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
 if(c==='"'&&!field&&!closed){quoted=true;continue;}if(c===delimiter||c==='\n'||c==='\r'){row.push(field);field='';closed=false;if(c!==delimiter){if(c==='\r'&&text[i+1]==='\n')i++;if(row.some(Boolean))rows.push(row);row=[];}continue;}if(closed||c==='"')throw Error('CSV_FORMAT');field+=c;}
 if(quoted)throw Error('CSV_FORMAT');if(field||row.length){row.push(field);rows.push(row);}
 const h=rows.shift()?.map(s=>s.replace(/^\uFEFF/,''));if(!h||new Set(h).size!==h.length||h.some(x=>!x))throw Error('CSV_HEADER');return rows.map(r=>{if(r.length!==h.length)throw Error('CSV_COLUMNS');return Object.fromEntries(h.map((k,i)=>[k,r[i]]));});}
function lexicalJSON(text){return JSON.parse(text,(k,v,c)=>{if(typeof v!=='number')return v;if(!c?.source)throw Error('JSON_DECIMAL_NOT_SUPPORTED');return c.source;});}
module.exports={getText,csv,lexicalJSON};
