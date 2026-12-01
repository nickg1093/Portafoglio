'use strict';
// Hosted pilot is explicitly synthetic, on a separate Render service only.
// Production and legacy archive settings are deliberately incompatible.
const {createTransport}=require('./archive-remote'),{start}=require('./archive-durable');
function config(env){
 if(env.PORTAFOGLIO_HOSTED_PILOT!=='1')return null;
 const host=env.RENDER_EXTERNAL_HOSTNAME,repo=env.PORTAFOGLIO_ARCHIVE_TEST_REPO,token=env.PORTAFOGLIO_ARCHIVE_TEST_TOKEN,hex=env.PORTAFOGLIO_ARCHIVE_TEST_KEY;
 if(!env.RENDER||env.DEV_INSECURE==='1'||!/^portafoglio-pilot(?:-[a-z0-9]+)?\.onrender\.com$/.test(host??'')||env.RP_ID&&env.RP_ID!==host||env.ORIGIN&&env.ORIGIN!=='https://'+host)throw Error('PILOT_DEDICATED_RENDER_HOST_REQUIRED');
 if(['PORTAFOGLIO_DB','PORTAFOGLIO_V3_STAGE_DB','ONEDRIVE_URL','LOCAL_XLSX','XLSX_PASSWORD','EXCEL_TOKEN','PASSKEYS'].some(k=>env[k]))throw Error('PILOT_LEGACY_CONFIG_FORBIDDEN');
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+-archive-test$/i.test(repo??'')||!token||! /^[a-f0-9]{64}$/i.test(hex??''))throw Error('PILOT_ARCHIVE_CONFIGURATION_REQUIRED');
 return {origin:'https://'+host,repo,token,hex,id:'synthetic-smoke-v1'};
}
async function boot(cfg,{transport=createTransport(cfg),tempRoot}={}){
 return start({transport,hex:cfg.hex,id:cfg.id,...(tempRoot?{tempRoot}:{})});
}
module.exports={config,boot};
