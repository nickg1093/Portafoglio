'use strict';
// A technical preflight, not a financial approval. Always read-only.
// External evidence, a release approval and a real production restore are
// independent prerequisites and cannot be inferred from SQLite consistency.
const {DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),path=require('node:path');
const {context,at}=require('../lib/custody-accounting'),{date}=require('../lib/market-store'),{MAX,capacity}=require('../lib/archive-snapshot');
const crypto=require('node:crypto');
const normalize=v=>typeof v==='string'&&/^-?\d+(?:\.\d+)?$/.test(v)?v.replace(/^(-?)0+(?=\d)/,'$1').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'').replace(/^-0$/,'0'):null;
function inspect(db,cutoff){
 date(cutoff);
 const checks=[];const add=(id,pass,details={})=>checks.push({id,status:pass?'pass':'blocked',...details});
 if(db.prepare('PRAGMA user_version').get().user_version!==3||db.prepare('PRAGMA integrity_check(1)').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())throw Error('ARCHIVE_INTEGRITY');
 const size=db.prepare('PRAGMA page_count').get().page_count*db.prepare('PRAGMA page_size').get().page_size;
 add('archive-size',size<=MAX,{bytes:size,limit:MAX,capacity:capacity(size)});
 const c=context(db),r=at(db,c,cutoff);
 const rows=c.entries.map(e=>e.movement),imported=rows.filter(m=>m.import_batch_id!=null);
 add('historical-import',imported.length>0,{imported:imported.length,total:rows.length});
 const future=rows.filter(m=>m.operation_date>cutoff).map(m=>m.id);
 add('cutoff',!future.length,{movementIds:future});
 const issueCounts={};for(const i of r.issues)issueCounts[i.code]=(issueCounts[i.code]??0)+1;
 add('custody',r.complete&&!r.transit.length,{issues:issueCounts,transit:r.transit.length});
 const unknownDates=rows.filter(m=>m.operation_date<=cutoff&&m.account_id!=null&&!m.settlement_date).map(m=>m.id);
 const futureSettlement=rows.filter(m=>m.operation_date<=cutoff&&m.account_id!=null&&m.settlement_date>cutoff).map(m=>m.id);
 const pending=[...new Set([...r.pendingSettlement,...futureSettlement])];
 add('settlement',!pending.length&&!r.unknownSettlement.length&&!unknownDates.length,{pending,unknown:[...new Set([...r.unknownSettlement,...unknownDates])]});
 const unknownTax=r.calculations.filter(x=>x.net==null).map(x=>x.movementId);
 add('actual-cash-flows',!unknownTax.length,{unknownTax});
 const accounts=r.liquidity.accounts.map(a=>{
  const opening=a.openingBalance!=null&&a.openingDate!=null&&a.openingDate<=cutoff;
  const link=c.accountLinks.find(l=>l.account_id===a.id);
  // A standalone cash account may have no securities tax relationship,
  // but still needs a documented association to its actual intermediary.
  const mapped=!!link&&typeof link.source==='string'&&link.source.trim().length>0;
  const observed=a.observation?.as_of_date===cutoff&&a.observation.import_batch_id===null&&typeof a.observation.source==='string'&&a.observation.source.trim().length>0;
  const value=normalize(a.value),balance=normalize(a.observation?.balance);
  return {id:a.id,status:opening&&mapped&&observed&&value!==null&&balance!==null&&value===balance&&!a.issues.length?'pass':'blocked',
   opening,mapped,observed,calculated:opening&&a.value!=null,issues:a.issues.length};
 });
 add('cash-balance-reconciliation',accounts.length>0&&accounts.every(a=>a.status==='pass')&&r.liquidity.value!=null,{accounts});
 // A documented current loss-pool snapshot is necessary even when the
 // balance is zero. Legacy Excel loss rows cannot authorize a v3 pool.
 // Historical tax bases before that snapshot can remain explicitly unresolved;
 // the independently documented closing pool is the new starting point.
 const fiscalValidity=require('../lib/fiscal').validity(cutoff);
 add('fiscal-validity',!['expired','unsupported'].includes(fiscalValidity.status),{through:fiscalValidity.through});
 const fiscal=require('../lib/custody-fiscal').project(db,cutoff);
 const fiscalScopes=fiscal.certificates.map(x=>({relationshipId:x.relationshipId,regime:x.regime,status:x.status,
  cutoffDocumented:x.certificate?.asOf===cutoff&&typeof x.certificate.source==='string'&&x.certificate.source.trim().length>0,
  calculated:Array.isArray(x.losses)}));
 const fiscalPass=fiscalScopes.length>0&&fiscalScopes.every(x=>x.regime==='amministrato'&&x.cutoffDocumented&&x.calculated&&x.status==='calculated');
 add('fiscal-loss-cutoff',fiscalPass,{relationships:fiscalScopes,legacyLossRows:fiscal.legacyCounts.importedLosses,
  unresolvedHistoricalEvents:fiscal.rows.filter(x=>x.evidenceStatus!=='documented'&&x.status!=='calculated').length});
 add('fresh-device-enrollment',db.prepare('SELECT count(*) n FROM devices').get().n===0);
 const technicalPass=checks.every(x=>x.status==='pass');
 // This archive may deliberately contain no market cache. Distinguish the
 // local inventory from external evidence and never claim full coverage.
 const positionRows=r.positions.filter(p=>typeof p.qty==='string'&&!/^0+(?:\.0+)?$/.test(p.qty));
 const activeIds=[...new Set(positionRows.map(p=>p.instrumentId))];
 const marketInventory=db.prepare("SELECT count(*) n FROM market_observations WHERE kind='price'").get().n;
 // Reuse the strict dashboard resolver: do not certify a reference price,
 // a conflicting close, or a bond with missing contractual inputs.
 const marketDay=require('../lib/market-calendar').milanSession;
 let session=null;
 try{let day=cutoff;for(let i=0;i<10;i++){if(marketDay(day)){session=day;break;}day=new Date(Date.parse(day+'T00:00:00Z')-86400000).toISOString().slice(0,10);}}catch{}
 const valuation=session?require('../lib/portfolio-summary').valuePositions(db,c.instruments,positionRows,session,new Date().toISOString(),{strict:true}):[];
 const marketPositions=positionRows.map((row,i)=>{
  const v=valuation[i];
  return {instrumentId:row.instrumentId,depositId:row.depositId??null,status:v?.status??'missing',priceStatus:v?.priceStatus??'missing',priceDate:v?.priceDate??null,reason:v?.reason??(session?null:'CALENDAR_UNCONFIRMED')};
 });
 const externalDiagnostics={positions:{openDeposits:positionRows.length,openInstruments:activeIds.length,unassigned:positionRows.filter(p=>p.depositId==null).length,independentStatementRequired:true},market:{localPriceObservations:marketInventory,session,positions:marketPositions,verifiedPositions:marketPositions.filter(p=>p.status==='verified').length,localValuationsComplete:session!==null&&marketPositions.every(p=>p.status==='verified'),projectionVerified:false,externalCoverageReviewRequired:true},returns:{externalReviewRequired:true,preFlowValuationsRequiredForExactTwr:true}};
 return {status:technicalPass?'external_review_required':'blocked',schema:3,cutoff,technicalPass,checks,externalDiagnostics,certified:false,productionReady:false,
 externalEvidenceRequired:['workbook and historical import parity','external position and cost statements','custody/account and tax regime documentation','actual taxes and carry-forward loss statements','returns and market coverage','independent backup/key recovery and rollback','production infrastructure/security and final user approval']};
}
function run(file,cutoff){
 if(process.env.RENDER||process.env.GITHUB_ACTIONS)throw Error('LOCAL_ONLY');
 const p=fs.realpathSync(file),st=fs.statSync(p),root=path.resolve(__dirname,'..');
 if(!st.isFile()||st.nlink!==1||p===root||p.startsWith(root+path.sep))throw Error('PRIVATE_COPY_REQUIRED');
 const active=process.env.PORTAFOGLIO_DB;
 if(active&&fs.existsSync(active)){const a=fs.statSync(active);if(a.dev===st.dev&&a.ino===st.ino)throw Error('LIVE_ARCHIVE_FORBIDDEN');}
 for(const suffix of ['-wal','-shm','-journal'])if(fs.existsSync(p+suffix))throw Error('CLOSED_CHECKPOINTED_COPY_REQUIRED');
 if(st.size>MAX)throw Error('ARCHIVE_FILE_LIMIT');
 const digest=()=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
 const before=digest(),db=new DatabaseSync(p,{readOnly:true});
 try{
  db.exec('PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF;PRAGMA query_only=ON;BEGIN');
  const r=inspect(db,cutoff);
  if(digest()!==before||['-wal','-shm','-journal'].some(s=>fs.existsSync(p+s)))throw Error('ARCHIVE_CHANGED');
  return {...r,candidateSha256:before};
 }finally{db.close();}
}
if(require.main===module){
 try{
  if(process.argv.length!==4)throw Error('ARGUMENTS');
  const r=run(process.argv[2],process.argv[3]);
  // IDs and aggregate states only, no monetary amounts or account names.
  console.log(JSON.stringify(r,null,2));if(!r.technicalPass)process.exitCode=1;
 }catch(e){console.error(/^[A-Z_]{1,80}$/.test(e?.message??'')?e.message:'PRODUCTION_PREFLIGHT_FAILED');process.exitCode=1;}
}
module.exports={inspect,run};
