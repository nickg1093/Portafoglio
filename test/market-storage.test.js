'use strict';
// node:sqlite is used ONLY in the isolated test. Production driver selection
// remains a deployment decision; this does not add npm dependencies.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createStore}=require('../lib/market-store');
const {seal,openShard,syncShard,githubTransport,pathFor,armor,unarmor,blobHash}=require('../lib/market-snapshot');
const db=new DatabaseSync(':memory:');
for(const f of ['001_initial.sql','002_market_data.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
const store=createStore(db),now='2026-11-30T12:00:00.000Z';
const row={kind:'index',series_key:'FOI:2025',period:'2026-10',source:'ISTAT',value:'105.4',unit:'I2025',fetched_at:now,quality:'verified'};
async function run(){
 store.write([row]);store.write([{...row,value:'999',quality:'provisional',fetched_at:'2026-11-30T13:00:00.000Z'}]);assert.equal(store.exact(row.kind,row.series_key,row.period)[0].value,'105.4');
 assert.throws(()=>store.write([{...row,period:'2026-09'},{...row,value:'0'}]),/INVALID_DECIMAL/);assert.equal(store.exact(row.kind,row.series_key,'2026-09').length,0);
 assert.equal(store.reserve('ISTAT',now,15000),true);assert.equal(store.reserve('ISTAT',now,15000),false);
 // A normalized historical document is imported atomically, even beyond the old 250-row batch.

 // Exercise the real operator command on an independent synthetic v3 copy.
 const {spawnSync}=require('node:child_process'),os=require('node:os');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'market-v3-'));
 try{
  const file=path.join(tmp,'synthetic.db'),csvFile=path.join(tmp,'history.csv');
  const staged=new DatabaseSync(file);
  for(const name of ['001_initial.sql','002_market_data.sql','003_custody.sql'])staged.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
  staged.exec("INSERT INTO instruments(id,ticker,name,isin_held,isin_quote,instrument_type,asset_class,quotation,currency,market_url) VALUES(1,'ETF','Synthetic','IE00B4L5Y983','IE00B4L5Y983','ETF','A','Unità','EUR','https://www.borsaitaliana.it/borsa/etf/scheda/IE00B4L5Y983.html')");
  staged.close();
  fs.writeFileSync(csvFile,'ISIN,VENUE,CURRENCY,QUOTATION,PRICE_TYPE,DATE,PRICE\nIE00B4L5Y983,ETFP,EUR,unit,close,2024-01-02,100\n');
  const env={...process.env};delete env.GITHUB_ACTIONS;delete env.RENDER;delete env.PORTAFOGLIO_DB;
  const cli=(args,extra={})=>spawnSync(process.execPath,[path.join(__dirname,'../tools/market-run.js'),...args],{env:{...env,...extra},encoding:'utf8'});
  const args=['import',file,'IE00B4L5Y983',csvFile,'synthetic source','raw','reviewed'];
  const before=fs.readFileSync(file);
  assert.notEqual(cli(args,{PORTAFOGLIO_DB:file}).status,0);
  assert.notEqual(cli(args,{RENDER:'true'}).status,0);
  assert.notEqual(cli(['history',file,'2024-01-02','2024-01-03']).status,0);
  assert.ok(fs.readFileSync(file).equals(before));
  const result=cli(args);assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(result.stdout).count,1);
  const cov=cli(['coverage',file,'2024-01-02','2024-01-02']);assert.equal(cov.status,0,cov.stderr);
  assert.equal(JSON.parse(cov.stdout).report[0].verified,1);
  const verify=new DatabaseSync(file);
  assert.equal(verify.prepare('SELECT count(*) n FROM movements').get().n,0);
  assert.equal(verify.prepare('SELECT count(*) n FROM market_observations').get().n,1);
  verify.exec("INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,after_json) VALUES('2026-01-01T00:00:00Z','synthetic','production_release','test','authorize','{}')");
  verify.close();
  assert.notEqual(cli(args).status,0);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
 const {importAuthorizedHistory,parseAuthorizedHistory}=require('../lib/market-history-import');
 const spec={isin:'IT0005532723',venue:'MOTX',currency:'EUR',quotation:'nominal100'};
 const dates=Array.from({length:300},(_,j)=>new Date(Date.UTC(2024,0,1+j)).toISOString().slice(0,10));
 const history=['ISIN,VENUE,CURRENCY,QUOTATION,PRICE_TYPE,DATE,PRICE',...dates.map(d=>[spec.isin,spec.venue,spec.currency,spec.quotation,'close',d,'101.25'].join(','))].join('\n');
 const opts={now,source:'AUTHORIZED_HISTORY',sourceRef:'synthetic test',adjustment:'raw',confirmed:true};
 assert.throws(()=>parseAuthorizedHistory(history,spec,{...opts,confirmed:'true'}),/HISTORY_CONFIRMATION/);
 assert.equal(parseAuthorizedHistory(history,spec,{...opts,confirmed:false})[0].quality,'provisional');
 db.exec("CREATE TRIGGER reject_late_history BEFORE INSERT ON market_observations WHEN NEW.kind='price' AND NEW.period='"+dates[299]+"' BEGIN SELECT RAISE(ABORT,'late history failure'); END");
 assert.throws(()=>importAuthorizedHistory(store,history,spec,opts),/late history failure/);
 assert.equal(db.prepare("SELECT count(*) n FROM market_observations WHERE kind='price'").get().n,0);
 db.exec('DROP TRIGGER reject_late_history');
 assert.equal(importAuthorizedHistory(store,history,spec,opts),300);
 assert.equal(importAuthorizedHistory(store,history,spec,opts),0);
 db.exec("DELETE FROM market_observations WHERE kind='price'");
 const id={kind:'index',key:'FOI:2025',start:'2026-01',end:'2026-12'},key='11'.repeat(32);
 const bytes=seal(id,store.shard(id.kind,id.key,id.start,id.end),key);assert.equal(openShard(id,bytes,key)[0].value,'105.4');
 const tampered=Buffer.from(bytes);tampered[tampered.length-1]^=1;assert.throws(()=>openShard(id,tampered,key));assert.throws(()=>openShard(id,bytes,'22'.repeat(32)));
 let remote=null,writes=0;const transport={read:async()=>remote,write:async(p,b,sha)=>{assert.equal(sha,remote?.sha);remote={bytes:b,sha:'sha'+(++writes)};return remote.sha;}};
 assert.equal((await syncShard(store,transport,id,key,{publish:true})).published,true);
 assert.equal((await syncShard(store,transport,id,key,{publish:true})).published,false);
 db.exec('DELETE FROM market_observations');assert.equal((await syncShard(store,transport,id,key)).restored,true);assert.equal(store.exact(row.kind,row.series_key,row.period)[0].value,'105.4');
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 const old=armor(Buffer.alloc(64,0xab)),raw=armor(bytes),revision='a'.repeat(40),oldSha=blobHash(old),newSha=blobHash(raw),requests=[];
 const remotePath=pathFor(id,key);
 const github=githubTransport({repo:'owner/cache',token:'synthetic',fetchImpl:async(url,options)=>{
  const u=new URL(url),ref=u.searchParams.get('ref');requests.push([options.method,ref]);
  if(u.pathname.endsWith('/git/ref/heads/main'))return Response.json({ref:'refs/heads/main',object:{type:'commit',sha:revision}});
  if(!u.pathname.includes('/contents/'))return Response.json({private:true,full_name:'owner/cache',default_branch:'main'});
  if(options.method==='PUT'){
   const p=JSON.parse(options.body);assert.equal(p.sha,oldSha);assert.equal(p.branch,'main');
   return Response.json({content:{sha:newSha},commit:{sha:revision}});
  }
  const body=ref===revision?raw:old;
  return Response.json({encoding:'base64',content:body.toString('base64'),sha:blobHash(body),size:body.length});
 }});
 assert.equal((await github.read(remotePath)).sha,oldSha);
 assert.equal(await github.write(remotePath,bytes,oldSha),newSha);
 assert.deepEqual(requests.slice(-2),[['PUT',null],['GET',revision]]);
 assert.equal((await (await github.snapshot()).read(remotePath)).sha,newSha);
 console.log('PASS: SQLite cache, transaction validation, snapshot AES-GCM tamper detection and restore');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.close());

const sample=Buffer.alloc(64,0xa9);assert.ok(unarmor(armor(sample)).equals(sample));assert.ok(unarmor(sample).equals(sample));assert.throws(()=>unarmor(Buffer.from('PORTAFOGLIO-CACHE-AESGCM-V1\ninvalid!\n')),/ARMOR_FORMAT/);
