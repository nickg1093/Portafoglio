'use strict';
// Offline/CI coefficient acquisition; Poppler and Python run outside Render.
const {spawnSync}=require('node:child_process'),path=require('node:path');
const {foiSeed}=require('../lib/market/foi-seed');
const {floorReference,requiredMonths}=require('../lib/market/mef');
const {hicpFirstHistory}=require('../lib/market/indices');
const {reconcileCsd}=require('../lib/market/csd-coefficients');
function extract(series,isin,month){
 const p=spawnSync('python3',[path.join(__dirname,'market-zip-probe.py'),series,isin,month],{encoding:'utf8',timeout:45000,maxBuffer:300000});
 if(p.error||p.status!==0)throw Error('CSD_ARCHIVE_EXTRACTION_FAILED');return JSON.parse(p.stdout);
}
async function run(){
 const now=new Date().toISOString(),month='2026-11';
 const foi=extract('FOI','IT0005532723',month),months=Object.fromEntries(foiSeed().map(r=>[r.period,{base:Number(r.unit.slice(1)),value:r.value,verified:true}]));
 const series={months,base:2025,links:[{from:2015,to:2025,factor:'1.214',verified:true}]};
 const dates=['2023-03-14','2023-09-14','2024-03-14','2024-09-14','2025-03-14','2025-09-14','2026-03-14','2026-09-14'];
 const referenceIndex=floorReference(dates,series);
 const rows=reconcileCsd(foi.text,{isin:'IT0005532723',month,series,referenceDate:dates.at(-1),referenceIndex,now,sourceUrl:foi.sourceUrl});
 console.log(JSON.stringify({series:'FOI',matched:rows.length,referenceIndex,first:rows[0].value,last:rows.at(-1).value}));
 // HICP sample, not a held instrument. Published rebased reference index
 // from CSD archive: validate every numerator and coefficient independently
 // against first definitive Eurostat observations. Do not infer the link.
 const hicp=extract('HICP','IT0004545890',month),[start,end]=requiredMonths(month+'-01');
 const indices=await hicpFirstHistory({geo:'EA',base:2025,start,end,now});
 const hs={base:2025,months:Object.fromEntries(indices.map(r=>[r.period,{base:2025,value:r.value,verified:r.quality==='verified'}])),links:[]};
 const hr=reconcileCsd(hicp.text,{isin:'IT0004545890',month,series:hs,referenceDate:'2009-09-15',referenceIndex:'71.98379',now,sourceUrl:hicp.sourceUrl});
 console.log(JSON.stringify({series:'HICP',matched:hr.length,referenceIndex:'71.98379',first:hr[0].value,last:hr.at(-1).value}));
}
if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={extract};
