'use strict';
// Separate bounded utility for official PDFs, not part of the Render web process.
// Requires existing system pdftotext (Poppler), not a new npm dependency.
const {spawnSync}=require('node:child_process');
const {parseMefText,parseBdiPayments}=require('../lib/market/official-pdf');
async function extract(url){
 const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||u.port||!['www.dt.mef.gov.it','www.bancaditalia.it'].includes(u.hostname)||!u.pathname.endsWith('.pdf'))throw Error('PDF_SOURCE');
 const res=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/pdf','User-Agent':'Portafoglio personal market-data/1.0'}});
 if(!res.ok)throw Error('HTTP_'+res.status);
 const reader=res.body.getReader(),chunks=[];let n=0;try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>2_000_000)throw Error('PDF_LIMIT');chunks.push(Buffer.from(x.value));}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const input=Buffer.concat(chunks);if(input.subarray(0,5).toString()!=='%PDF-')throw Error('PDF_FORMAT');
 const p=spawnSync('pdftotext',['-layout','-enc','UTF-8','-','-'],{input,encoding:'utf8',timeout:15000,maxBuffer:512000,windowsHide:true});
 if(p.error||p.status!==0)throw Error('PDF_TEXT_EXTRACTION_FAILED');return p.stdout;
}
async function run(){
 const [kind,url,isin,month,b]=process.argv.slice(2),now=new Date().toISOString();
 if(kind==='mef'){const rows=parseMefText(await extract(url),{isin,month,base:Number(b),now,sourceUrl:url});console.log(JSON.stringify({kind,rows},null,2));}
 else if(kind==='bdi'){const year=Number(isin);if(!Number.isInteger(year)||year<2000||year>new Date().getUTCFullYear())throw Error('BDI_YEAR');const rows=parseBdiPayments(await extract(url),{year,sourceUrl:url});console.log(JSON.stringify({kind,rows},null,2));}
 else throw Error('USE_mef_URL_ISIN_MONTH_BASE_OR_bdi_URL_YEAR');
}
if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={extract};
