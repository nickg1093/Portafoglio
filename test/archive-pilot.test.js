'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),express=require('express'),crypto=require('node:crypto'),{config}=require('../lib/archive-pilot'),{createRouter}=require('../lib/custody-api');
const env={RENDER:'true',RENDER_EXTERNAL_HOSTNAME:'portafoglio-pilot.onrender.com',PORTAFOGLIO_HOSTED_PILOT:'1',PORTAFOGLIO_ARCHIVE_TEST_REPO:'owner/portfolio-archive-test',PORTAFOGLIO_ARCHIVE_TEST_TOKEN:'synthetic',PORTAFOGLIO_ARCHIVE_TEST_KEY:crypto.randomBytes(32).toString('hex')};
assert.equal(config({}),null);const cfg=config(env);assert.equal(cfg.origin,'https://portafoglio-pilot.onrender.com');assert.equal(cfg.id,'synthetic-smoke-v1');assert.equal(cfg.market,null);
for(const extra of [{RENDER:''},{DEV_INSECURE:'1'},{RENDER_EXTERNAL_HOSTNAME:'portafoglio.onrender.com'},{ORIGIN:'https://evil.example'},{RP_ID:'evil.example'},{ONEDRIVE_URL:'x'},{PORTAFOGLIO_DB:'x'},{PORTAFOGLIO_ARCHIVE_TEST_REPO:'owner/production'},{PORTAFOGLIO_ARCHIVE_TEST_KEY:'bad'}])assert.throws(()=>config({...env,...extra}),/PILOT_/);
const marketEnv={...env,PORTAFOGLIO_PILOT_MARKET:'1',MARKET_CACHE_REPO:'owner/public-market-cache',MARKET_CACHE_TOKEN:'different-token',MARKET_CACHE_KEY:crypto.randomBytes(32).toString('hex')};
assert.equal(config(marketEnv).market.repo,'owner/public-market-cache');
for(const extra of [{MARKET_CACHE_REPO:env.PORTAFOGLIO_ARCHIVE_TEST_REPO},{MARKET_CACHE_TOKEN:env.PORTAFOGLIO_ARCHIVE_TEST_TOKEN},{MARKET_CACHE_KEY:env.PORTAFOGLIO_ARCHIVE_TEST_KEY},{MARKET_CACHE_REPO:''}])assert.throws(()=>config({...marketEnv,...extra}),/PILOT_MARKET_CONFIGURATION_REQUIRED/);
const readerEnv={...env,PORTAFOGLIO_PILOT_MARKET_READER:'1',MARKET_PROJECTION_REPO:'owner/public-market-cache',MARKET_PROJECTION_TOKEN:'read-only-token',MARKET_PROJECTION_KEY:crypto.randomBytes(32).toString('hex'),MARKET_PROJECTION_CHECKPOINT:'2026-12-01T10:00:00.000Z|'+'b'.repeat(64)};
assert.equal(config(readerEnv).projection.repo,'owner/public-market-cache');assert.equal(config(readerEnv).market,null);
for(const extra of [{MARKET_PROJECTION_CHECKPOINT:''},{MARKET_PROJECTION_CHECKPOINT:'invalid'},{MARKET_PROJECTION_KEY:env.PORTAFOGLIO_ARCHIVE_TEST_KEY},{MARKET_PROJECTION_TOKEN:env.PORTAFOGLIO_ARCHIVE_TEST_TOKEN},{MARKET_CACHE_KEY:'x'},{PORTAFOGLIO_PILOT_MARKET:'1'},{MARKET_PROJECTION_REPO:'owner/production'}])assert.throws(()=>config({...readerEnv,...extra}),/PILOT_PROJECTION_CONFIGURATION_REQUIRED/);
(async()=>{
 const actor='passkey:'+'a'.repeat(64),origin=cfg.origin,host=new URL(origin).host,app=express();app.set('trust proxy',1);
 const durable={state:()=>({status:'ready'}),read:fn=>fn({}),preview:()=>{throw Error('unexpected');},mutate:()=>{throw Error('unexpected');}};
 assert.throws(()=>createRouter({origin,session:()=>null,durable}),/LOCAL_ONLY/);
 assert.throws(()=>createRouter({origin,session:()=>null,hostedPilot:true}),/LOCAL_ONLY/);
 app.use('/api/v3',createRouter({origin,session:req=>req.headers.cookie==='synthetic=1'?{actor}:null,durable,hostedPilot:true,marketStatus:()=>({status:'disabled'})}));
 app.use('/production-api',createRouter({origin,session:req=>req.headers.cookie==='synthetic=1'?{actor}:null,durable,hostedProduction:true,marketStatus:()=>({status:'ok'})}));
 assert.throws(()=>createRouter({origin,session:()=>null,durable,hostedPilot:true,hostedProduction:true}),/LOCAL_ONLY/);
 const server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});
 try{
  const req=(headers={},prefix='/api/v3')=>new Promise((resolve,reject)=>{const r=http.request({hostname:'127.0.0.1',port:server.address().port,path:prefix+'/status',headers:{Host:host,'X-Forwarded-Proto':'https',Cookie:'synthetic=1',...headers}},res=>{let s='';res.on('data',x=>s+=x);res.on('end',()=>resolve({status:res.statusCode,value:JSON.parse(s)}));});r.on('error',reject);r.end();});
  const good=await req();assert.equal(good.status,200);assert.equal(good.value.capabilities.hostedPilot,true);assert.equal(good.value.productionReady,false);assert.equal(good.value.market.status,'disabled');
  const prod=await req({},'/production-api');assert.equal(prod.status,200);assert.equal(prod.value.status,'production');assert.equal(prod.value.capabilities.hostedProduction,true);assert.equal(prod.value.capabilities.hostedPilot,undefined);assert.equal(prod.value.certified,false);
  assert.equal((await req({'X-Forwarded-Proto':'http'},'/production-api')).status,403);
  assert.equal((await req({'X-Forwarded-Proto':'http'})).status,403);assert.equal((await req({Host:'evil.example'})).status,403);assert.equal((await req({Origin:'https://evil.example'})).status,403);assert.equal((await req({'Sec-Fetch-Site':'cross-site'})).status,403);assert.equal((await req({Cookie:''})).status,401);
  console.log('PASS: dedicated synthetic hosted pilot configuration, explicit HTTPS/host/session guards and production disabled');
 }finally{await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
