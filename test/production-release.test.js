'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{capture}=require('../lib/archive-snapshot'),{config,boot}=require('../lib/archive-pilot'),release=require('../lib/production-release'),evidence=require('../lib/import-evidence'),{initialize}=require('../tools/initialize-production-archive'),{prepare,hash}=require('../tools/prepare-production-release');
const key=()=>crypto.randomBytes(32).toString('hex');
const env={RENDER:'true',RENDER_GIT_COMMIT:'d'.repeat(40),RENDER_EXTERNAL_HOSTNAME:'portafoglio-production.onrender.com',PORTAFOGLIO_HOSTED_PRODUCTION:'1',PORTAFOGLIO_ARCHIVE_PRODUCTION_REPO:'owner/portfolio-archive-production',PORTAFOGLIO_ARCHIVE_PRODUCTION_TOKEN:'prod-token',PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY:key(),PORTAFOGLIO_PRODUCTION_RELEASE_ID:'a'.repeat(64),MARKET_PROJECTION_REPO:'owner/portfolio-cache',MARKET_PROJECTION_TOKEN:'reader-token',MARKET_PROJECTION_KEY:key(),MARKET_PROJECTION_CHECKPOINT:'2026-12-01T10:00:00.000Z|'+'b'.repeat(64)};
assert.equal(config(env).mode,'production');
for(const extra of [{MARKET_PROJECTION_CHECKPOINT:''},{MARKET_PROJECTION_CHECKPOINT:'invalid'},{RENDER_GIT_COMMIT:''},{RENDER_GIT_COMMIT:'main'},{RENDER:''},{RENDER_EXTERNAL_HOSTNAME:'portafoglio-pilot.onrender.com'},{PORTAFOGLIO_HOSTED_PILOT:'1'},{PORTAFOGLIO_ARCHIVE_TEST_KEY:'bad'},{PORTAFOGLIO_HOSTED_PRODUCTION:'0'},{ONEDRIVE_URL:'x'},{PORTAFOGLIO_ARCHIVE_PRODUCTION_REPO:'owner/portfolio-archive-test'},{MARKET_PROJECTION_TOKEN:'prod-token'},{MARKET_PROJECTION_KEY:env.PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY},{PORTAFOGLIO_PRODUCTION_RELEASE_ID:''}])assert.throws(()=>config({...env,...extra}),/PRODUCTION_/);
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'production-gate-test-')),src=path.join(dir,'archive.db');
 let db,session;
 try{
  db=new DatabaseSync(src);
  for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
  const now='2026-12-01T10:00:00Z',cfg=config(env),m={version:1,repo:cfg.repo,origin:cfg.origin,cutoff:'2026-11-30',candidateSha256:'b'.repeat(64),workbookSha256:'c'.repeat(64),codeRevision:'d'.repeat(40),reviewedAt:now,evidence:Object.fromEntries(release.EVIDENCE.map(k=>[k,'e'.repeat(64)]))};
  db.prepare('INSERT INTO import_batches VALUES(1,?,?)').run(m.workbookSha256,now);db.close();db=null;
  let revision='1'.repeat(40),bytes=await capture(src,cfg.hex,cfg.id),writes=0;
  const transport={async read(){return {bytes,revision};},async publish(){writes++;throw Error('unexpected write');}};
  await assert.rejects(boot(cfg,{transport,tempRoot:dir}),/PRODUCTION_RELEASE_REQUIRED/);
  db=new DatabaseSync(src);db.exec('PRAGMA foreign_keys=ON');
  assert.throws(()=>release.record(db,m),/PRODUCTION_PREFLIGHT/);
  const workbook=path.join(dir,'synthetic-source.xlsx');fs.writeFileSync(workbook,'synthetic fixture only');
  m.workbookSha256=hash(workbook);db.prepare('UPDATE import_batches SET sha256=?').run(m.workbookSha256);
  db.exec("INSERT INTO instruments(id,ticker,name,instrument_type,quotation,currency) VALUES(1,'SYN','Synthetic','ETF','Unità','EUR'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'Cash','EUR','2000','2025-12-31'); INSERT INTO financial_intermediaries VALUES(1,'Broker',NULL,'Doc'); INSERT INTO fiscal_relationships VALUES(1,1,'Tax','amministrato','Doc'); INSERT INTO securities_deposits VALUES(1,1,1,'Custody','Doc'); INSERT INTO cash_account_relationships VALUES(1,1,1,'Doc'); INSERT INTO account_balances(account_id,as_of_date,balance,source) VALUES(1,'2026-11-30','998','Synthetic closing statement')");
  const cache=JSON.stringify({Q:'2',R:'0',AK:'1',AM:'1',AB:'0'});
  db.prepare("INSERT INTO import_rows VALUES(1,'Movimenti',6,'{}',?)").run(cache);
  db.exec("INSERT INTO movements(id,operation_date,sequence_no,instrument_id,operation,quantity,price,import_batch_id,source_row) VALUES(1,'2026-01-05',1,1,'Acquisto','10','100',1,6)");
  const t=evidence.template(db),plan={revision:t.revision,actor:'Synthetic',reason:'Synthetic statements',rows:t.rows.map(r=>({...r,accountId:1,depositId:1,settlementDate:'2026-01-07',actualTax:'0',source:'Synthetic statement'}))};
  const p=evidence.preview(db,plan,now);evidence.commit(db,plan,p.approval,now);
  const fiscal=require('../lib/custody-fiscal'),f=fiscal.list(db,{now}).certificates[0];
  assert.throws(()=>release.record(db,m),/PRODUCTION_PREFLIGHT/);
  fiscal.save(db,{action:'scope',id:f.relationshipId,relationshipFingerprint:f.relationshipFingerprint,snapshotFingerprint:f.snapshotFingerprint,revision:null,asOf:m.cutoff,losses:[],source:'Synthetic broker loss balance zero',reason:'Cutover',actor:'Synthetic',confirm:true},now);
  // A standalone cash account with no movements cannot bypass the
  // documentary mapping or pass on the strength of a closing observation
  // when its opening balance is dated after the candidate cutoff.
  const preflight=require('../tools/preflight-production');
  const accountCheck=()=>preflight.inspect(db,m.cutoff).checks.find(x=>x.id==='cash-balance-reconciliation');
  assert.equal(accountCheck().status,'pass');
  const diagnostic=preflight.inspect(db,m.cutoff).externalDiagnostics;
  assert.equal(diagnostic.positions.openInstruments,1);assert.equal(diagnostic.positions.openDeposits,1);
  assert.equal(diagnostic.market.localPriceObservations,0);assert.equal(diagnostic.market.projectionVerified,false);
  assert.equal(diagnostic.returns.externalReviewRequired,true);
  assert.equal(diagnostic.market.session,m.cutoff);
  assert.equal(diagnostic.market.positions.length,1);
  assert.equal(diagnostic.market.positions[0].status,'missing');
  assert.equal(diagnostic.market.localValuationsComplete,false);
  db.exec("UPDATE instruments SET isin_held='IE00B4L5Y983',market_url='https://www.borsaitaliana.it/borsa/etf/scheda/IE00B4L5Y983-ETFP.html' WHERE id=1");
  const marketStore=require('../lib/market-store').createStore(db),quote={kind:'price',series_key:'IE00B4L5Y983:ETFP:EUR:unit',period:m.cutoff,source:'AUTHORIZED_HISTORY',value:'100',unit:'unit',quality:'verified',fetched_at:now,metadata:{priceType:'close',splitAdjustment:'raw'}};
  marketStore.write([quote]);
  assert.equal(preflight.inspect(db,m.cutoff).externalDiagnostics.market.localValuationsComplete,true);
  marketStore.write([{...quote,source:'BROKER_EXPORT',value:'101'}]);
  const conflict=preflight.inspect(db,m.cutoff).externalDiagnostics.market;
  assert.equal(conflict.localValuationsComplete,false);assert.equal(conflict.positions[0].reason,'PRICE_CONFLICT');
  db.exec("DELETE FROM market_observations; UPDATE instruments SET isin_held=NULL,market_url=NULL WHERE id=1");
  db.exec("INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(2,'Standalone synthetic','EUR','25','2026-11-30'); INSERT INTO account_balances(account_id,as_of_date,balance,source) VALUES(2,'2026-11-30','25','Synthetic independent closing statement')");
  let cashCheck=accountCheck();
  assert.equal(cashCheck.status,'blocked');
  assert.equal(cashCheck.accounts.find(a=>a.id===2).mapped,false);
  db.exec("INSERT INTO cash_account_relationships VALUES(2,1,NULL,'Synthetic standalone account document')");
  assert.equal(accountCheck().status,'pass');
  db.exec("UPDATE accounts SET opening_date='2026-12-01' WHERE id=2");
  cashCheck=accountCheck();
  assert.equal(cashCheck.status,'blocked');
  assert.equal(cashCheck.accounts.find(a=>a.id===2).opening,false);
  assert.equal(cashCheck.accounts.find(a=>a.id===2).calculated,false);
  db.exec("UPDATE accounts SET opening_date='2026-11-30' WHERE id=2");
  assert.equal(accountCheck().status,'pass');
  db.exec("DELETE FROM account_balances WHERE account_id=2; DELETE FROM cash_account_relationships WHERE account_id=2; DELETE FROM accounts WHERE id=2");
  assert.equal(accountCheck().status,'pass');
  db.close();db=null;
  m.candidateSha256=hash(src);
  // Only the synthetic test temporarily removes the runner marker to exercise
  // the exact local command implementation; no remote transport is used.
  const ci=process.env.GITHUB_ACTIONS;delete process.env.GITHUB_ACTIONS;
  const destination=path.join(dir,'release.enc');let pkg;
  try{pkg=await prepare({source:src,workbook,manifest:m,hex:cfg.hex,destination});}
  finally{if(ci!==undefined)process.env.GITHUB_ACTIONS=ci;}
  assert.equal(pkg.restoreVerified,true);assert.equal(pkg.published,false);assert.equal(hash(src),m.candidateSha256);
  const id=pkg.releaseId;bytes=fs.readFileSync(destination);
  let remoteBytes=null,remoteRevision='2'.repeat(40),remoteWrites=0;
  const remote={async read(){return {revision:remoteRevision,bytes:remoteBytes};},async publish(b,expected){assert.equal(expected,remoteRevision);remoteBytes=b;remoteWrites++;remoteRevision=(remoteWrites+2).toString(16).padStart(40,'0');return {revision:remoteRevision};}};
  const args={transport:remote,bytes,hex:cfg.hex,repo:cfg.repo,origin:cfg.origin,releaseId:id,expectedHash:pkg.archiveSha256};
  await assert.rejects(initialize({...args,expectedHash:'f'.repeat(64)}),/PACKAGE_MISMATCH/);assert.equal(remoteWrites,0);
  assert.equal((await initialize(args)).restoreVerified,true);assert.equal(remoteWrites,1);
  await assert.rejects(initialize(args),/NOT_EMPTY/);assert.equal(remoteWrites,1);
  const {recover}=require('../tools/recover-production-archive'),recovered=path.join(dir,'recovered.db');
  const recovery={transport:{...remote,readRevision:async revision=>({revision,bytes:remoteBytes})},repo:cfg.repo,origin:cfg.origin,releaseId:id,hex:cfg.hex,revision:remoteRevision,destination:recovered};
  await assert.rejects(recover({...recovery,releaseId:'f'.repeat(64)}),/MISMATCH/);assert.equal(fs.existsSync(recovered),false);
  assert.equal((await recover(recovery)).remoteChanged,false);assert.equal(remoteWrites,1);
  await assert.rejects(recover(recovery),/DESTINATION_EXISTS/);assert.equal(remoteWrites,1);
  await assert.rejects(boot(cfg,{transport,tempRoot:dir}),/PRODUCTION_RELEASE_MISMATCH/);
  await assert.rejects(boot({...cfg,release:id,codeRevision:'f'.repeat(40)},{transport,tempRoot:dir}),/PRODUCTION_CODE_REVISION_MISMATCH/);
  session=await boot({...cfg,release:id},{transport,tempRoot:dir});
  assert.equal(session.state().status,'ready');assert.equal(writes,0);session.close();session=null;
  // Test update chain on an isolated candidate, not on the active remote.
  const updateCopy=path.join(dir,'update.db');
  require('../lib/archive-snapshot').restore(bytes,updateCopy,cfg.hex,cfg.id);
  db=new DatabaseSync(updateCopy);db.exec('PRAGMA foreign_keys=ON');
  const scope={repo:cfg.repo,origin:cfg.origin,release:id},update={version:1,releaseId:id,previousId:id,fromRevision:m.codeRevision,toRevision:'f'.repeat(40),reviewedAt:'2026-12-02T10:00:00Z',evidenceSha256:'a'.repeat(64)};
  assert.throws(()=>release.recordUpdate(db,scope,{...update,previousId:'0'.repeat(64)}),/UPDATE_STALE/);
  const nextCode=release.recordUpdate(db,scope,update);
  assert.equal(nextCode.revision,update.toRevision);assert.equal(nextCode.count,1);
  assert.throws(()=>release.recordUpdate(db,scope,update),/UPDATE_STALE/);
  assert.throws(()=>release.recordUpdate(db,scope,{...update,previousId:nextCode.id,fromRevision:update.toRevision,toRevision:m.codeRevision,reviewedAt:'2026-12-03T10:00:00Z'}),/UPDATE_CHAIN/);
  assert.equal(release.revisionChain(db,release.verify(db,scope)).count,1);
  db.close();db=null;
  const updatedBytes=await capture(updateCopy,cfg.hex,cfg.id),updatedTransport={...transport,read:async()=>({revision,bytes:updatedBytes})};
  await assert.rejects(boot({...cfg,release:id},{transport:updatedTransport,tempRoot:dir}),/CODE_REVISION_MISMATCH/);
  session=await boot({...cfg,release:id,codeRevision:update.toRevision},{transport:updatedTransport,tempRoot:dir});session.close();session=null;
  // Recovery is authorized only offline, against the exact current revision.
  const {createStore}=require('../lib/archive-devices'),{armRecovery}=require('../tools/arm-production-device-recovery'),rec=require('../lib/device-recovery');
  session=await boot({...cfg,release:id},{transport:remote,tempRoot:dir});
  const device={id:'old_synthetic',name:'Old',publicKey:crypto.randomBytes(64),counter:0,transports:['internal']};
  await createStore(session).enrollFirst(device);session.close();session=null;
  const code=key(),time=Date.now(),recoveryArgs={transport:remote,repo:cfg.repo,origin:cfg.origin,releaseId:id,hex:cfg.hex,expectedRevision:remoteRevision,code,now:time};
  // Mock transport uses an incrementing head in the test.
  await assert.rejects(armRecovery({...recoveryArgs,expectedRevision:'f'.repeat(40)}),/STALE_REVISION/);
  const oldHead=remoteRevision,armed=await armRecovery(recoveryArgs);assert.notEqual(armed.revision,oldHead);assert.equal(armed.revokedDevices,1);
  session=await boot({...cfg,release:id},{transport:remote,tempRoot:dir});
  const store=createStore(session,{recoveryEnabled:true,clock:()=>time+1000});
  assert.equal((await store.list()).length,0);assert.equal(await store.mayBootstrap(),false);
  const grant=await store.recoveryAuthorization();
  assert.equal(rec.authorize(grant,'a'.repeat(64),time+1000),false);
  assert.equal(rec.authorize(grant,code,time+rec.MAX_TTL),false);
  const authorization=rec.authorize(grant,code,time+1000);assert.ok(authorization);assert.deepEqual(rec.authorize(grant,code.toUpperCase(),time+1000),authorization);
  const next={...device,id:'new_synthetic',name:'New'};
  await assert.rejects(store.enrollFirst(next),/BOOTSTRAP_CLOSED/);
  await assert.rejects(createStore(session).enrollRecovery(next,authorization),/RECOVERY_DISABLED/);
  await store.enrollRecovery(next,authorization);assert.equal((await store.list())[0].id,next.id);
  assert.equal(await store.recoveryAuthorization(),null);
  await assert.rejects(store.enrollRecovery({...next,id:'another'},authorization),/RECOVERY_AUTHORIZATION_INVALID/);
  assert.equal(await session.read(db=>db.prepare('SELECT quantity FROM movements WHERE id=1').get().quantity),'10');
  session.close();session=null;
  await assert.rejects(boot({...cfg,mode:'pilot',id:cfg.id},{transport,tempRoot:dir}),/PILOT_PRODUCTION_ARCHIVE_FORBIDDEN/);
  console.log('PASS: production configuration isolation, required review record, exact release binding and no startup writes');
 }finally{db?.close();session?.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
