'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{capture}=require('../lib/archive-snapshot'),{config,boot}=require('../lib/archive-pilot'),release=require('../lib/production-release');
const key=()=>crypto.randomBytes(32).toString('hex');
const env={RENDER:'true',RENDER_EXTERNAL_HOSTNAME:'portafoglio-production.onrender.com',PORTAFOGLIO_HOSTED_PRODUCTION:'1',PORTAFOGLIO_ARCHIVE_PRODUCTION_REPO:'owner/portfolio-archive-production',PORTAFOGLIO_ARCHIVE_PRODUCTION_TOKEN:'prod-token',PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY:key(),PORTAFOGLIO_PRODUCTION_RELEASE_ID:'a'.repeat(64),MARKET_PROJECTION_REPO:'owner/portfolio-cache',MARKET_PROJECTION_TOKEN:'reader-token',MARKET_PROJECTION_KEY:key()};
assert.equal(config(env).mode,'production');
for(const extra of [{RENDER:''},{RENDER_EXTERNAL_HOSTNAME:'portafoglio-pilot.onrender.com'},{PORTAFOGLIO_HOSTED_PILOT:'1'},{PORTAFOGLIO_ARCHIVE_TEST_KEY:'bad'},{PORTAFOGLIO_HOSTED_PRODUCTION:'0'},{ONEDRIVE_URL:'x'},{PORTAFOGLIO_ARCHIVE_PRODUCTION_REPO:'owner/portfolio-archive-test'},{MARKET_PROJECTION_TOKEN:'prod-token'},{MARKET_PROJECTION_KEY:env.PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY},{PORTAFOGLIO_PRODUCTION_RELEASE_ID:''}])assert.throws(()=>config({...env,...extra}),/PRODUCTION_/);
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'production-gate-test-')),src=path.join(dir,'archive.db');
 let db,session;
 try{
  db=new DatabaseSync(src);
  for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
  const now='2026-12-01T10:00:00Z',cfg=config(env),m={version:1,repo:cfg.repo,origin:cfg.origin,cutoff:'2026-11-30',candidateSha256:'b'.repeat(64),workbookSha256:'c'.repeat(64),codeRevision:'d'.repeat(40),reviewedAt:now,evidence:Object.fromEntries(release.EVIDENCE.map(k=>[k,'e'.repeat(64)]))};
  db.prepare('INSERT INTO import_batches VALUES(1,?,?)').run(m.workbookSha256,now);db.close();db=null;
  const revision='1'.repeat(40);let bytes=await capture(src,cfg.hex,cfg.id),writes=0;
  const transport={async read(){return {bytes,revision};},async publish(){writes++;throw Error('unexpected write');}};
  await assert.rejects(boot(cfg,{transport,tempRoot:dir}),/PRODUCTION_RELEASE_REQUIRED/);
  db=new DatabaseSync(src);const id=release.record(db,m);db.close();db=null;
  bytes=await capture(src,cfg.hex,cfg.id);
  await assert.rejects(boot(cfg,{transport,tempRoot:dir}),/PRODUCTION_RELEASE_MISMATCH/);
  session=await boot({...cfg,release:id},{transport,tempRoot:dir});
  assert.equal(session.state().status,'ready');assert.equal(writes,0);session.close();session=null;
  await assert.rejects(boot({...cfg,mode:'pilot',id:cfg.id},{transport,tempRoot:dir}),/PILOT_PRODUCTION_ARCHIVE_FORBIDDEN/);
  console.log('PASS: production configuration isolation, required review record, exact release binding and no startup writes');
 }finally{db?.close();session?.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
