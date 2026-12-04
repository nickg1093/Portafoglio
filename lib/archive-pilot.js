'use strict';
// Hosted pilot is explicitly synthetic, on a separate Render service only.
// Production and legacy archive settings are deliberately incompatible.
const {createTransport}=require('./archive-remote'),{start}=require('./archive-durable');
function config(env){
 if(env.PORTAFOGLIO_HOSTED_PRODUCTION==='1')return require('./production-release').config(env);
 if(env.PORTAFOGLIO_HOSTED_PRODUCTION&&env.PORTAFOGLIO_HOSTED_PRODUCTION!=='0'||['PORTAFOGLIO_ARCHIVE_PRODUCTION_REPO','PORTAFOGLIO_ARCHIVE_PRODUCTION_TOKEN','PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY','PORTAFOGLIO_PRODUCTION_RELEASE_ID'].some(k=>env[k]))throw Error('PRODUCTION_EXPLICIT_MODE_REQUIRED');
 if(env.PORTAFOGLIO_HOSTED_PILOT!=='1')return null;
 const host=env.RENDER_EXTERNAL_HOSTNAME,repo=env.PORTAFOGLIO_ARCHIVE_TEST_REPO,token=env.PORTAFOGLIO_ARCHIVE_TEST_TOKEN,hex=env.PORTAFOGLIO_ARCHIVE_TEST_KEY;
 if(!env.RENDER||env.DEV_INSECURE==='1'||!/^portafoglio-pilot(?:-[a-z0-9]+)?\.onrender\.com$/.test(host??'')||env.RP_ID&&env.RP_ID!==host||env.ORIGIN&&env.ORIGIN!=='https://'+host)throw Error('PILOT_DEDICATED_RENDER_HOST_REQUIRED');
 if(['PORTAFOGLIO_DB','PORTAFOGLIO_V3_STAGE_DB','ONEDRIVE_URL','LOCAL_XLSX','XLSX_PASSWORD','EXCEL_TOKEN','PASSKEYS'].some(k=>env[k]))throw Error('PILOT_LEGACY_CONFIG_FORBIDDEN');
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+-archive-test$/i.test(repo??'')||!token||! /^[a-f0-9]{64}$/i.test(hex??''))throw Error('PILOT_ARCHIVE_CONFIGURATION_REQUIRED');
 let market=null,projection=null;
 if(env.PORTAFOGLIO_PILOT_MARKET_READER==='1'){
  const cacheRepo=env.MARKET_PROJECTION_REPO,cacheToken=env.MARKET_PROJECTION_TOKEN,cacheKey=env.MARKET_PROJECTION_KEY;
  if(env.PORTAFOGLIO_PILOT_MARKET==='1'||env.MARKET_CACHE_TOKEN||env.MARKET_CACHE_KEY||! /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+-cache$/i.test(cacheRepo??'')||[repo.toLowerCase(),'nickg1093/portafoglio'].includes(cacheRepo.toLowerCase())||!cacheToken||cacheToken===token||! /^[a-f0-9]{64}$/i.test(cacheKey??'')||cacheKey.toLowerCase()===hex.toLowerCase())throw Error('PILOT_PROJECTION_CONFIGURATION_REQUIRED');
  const floor=env.MARKET_PROJECTION_CHECKPOINT;
  try{require('./market-projection').checkpoint(floor);}catch{throw Error('PILOT_PROJECTION_CONFIGURATION_REQUIRED');}
  const watermark=require('./market-watermark').fromEnv(env,{repo,token,hex,cacheRepo,cacheToken,cacheKey});
  projection={repo:cacheRepo,token:cacheToken,key:cacheKey,checkpoint:floor,...(watermark?{watermark}:{})};
 }else if(env.PORTAFOGLIO_PILOT_MARKET_READER&&env.PORTAFOGLIO_PILOT_MARKET_READER!=='0')throw Error('PILOT_PROJECTION_CONFIGURATION_REQUIRED');
 if(env.PORTAFOGLIO_PILOT_MARKET==='1'){
  const cacheRepo=env.MARKET_CACHE_REPO,cacheToken=env.MARKET_CACHE_TOKEN,cacheKey=env.MARKET_CACHE_KEY;
  if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cacheRepo??'')||[repo.toLowerCase(),'nickg1093/portafoglio'].includes(cacheRepo.toLowerCase())||!cacheToken||cacheToken===token||! /^[a-f0-9]{64}$/i.test(cacheKey??'')||cacheKey.toLowerCase()===hex.toLowerCase())throw Error('PILOT_MARKET_CONFIGURATION_REQUIRED');
  market={repo:cacheRepo,token:cacheToken,key:cacheKey};
 }else if(env.PORTAFOGLIO_PILOT_MARKET&&env.PORTAFOGLIO_PILOT_MARKET!=='0')throw Error('PILOT_MARKET_CONFIGURATION_REQUIRED');
 return {mode:'pilot',origin:'https://'+host,repo,token,hex,id:'synthetic-smoke-v1',market,projection};
}
async function boot(cfg,{transport=createTransport(cfg),tempRoot}={}){
 const archive=await start({transport,hex:cfg.hex,id:cfg.id,...(tempRoot?{tempRoot}:{})});
 try{
  if(cfg.mode==='production')await archive.read(db=>{
   const manifest=require('./production-release').verify(db,cfg);
   if(cfg.codeRevision!==require('./production-release').revisionChain(db,manifest).revision)throw Error('PRODUCTION_CODE_REVISION_MISMATCH');
   // First enrollment cannot turn an incomplete archive into production.
   // Subsequent startups restore the already authorized archive, including
   // ordinary registrations made after the historical cutoff.
   if(db.prepare('SELECT count(*) n FROM devices').get().n===0&&!require('../tools/preflight-production').inspect(db,manifest.cutoff).technicalPass)throw Error('PRODUCTION_PREFLIGHT');
  },{base:true});
  else if(cfg.mode==='pilot')await archive.read(db=>{if(db.prepare("SELECT 1 FROM audit_log WHERE entity='production_release'").get())throw Error('PILOT_PRODUCTION_ARCHIVE_FORBIDDEN');},{base:true});
  else throw Error('ARCHIVE_MODE_REQUIRED');
  return archive;
 }catch(e){archive.close();throw e;}
}
module.exports={config,boot};
