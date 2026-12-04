'use strict';
// Local operator only: authenticate the exact reviewed projection before
// initializing the independent trust store. Never repair missing state
// automatically or choose a newer checkpoint on the operator's behalf.
const crypto=require('node:crypto');
const {open,projectionPath,checkpoint}=require('../lib/market-projection');
const {githubTransport}=require('../lib/market-snapshot');
const {fromEnv}=require('../lib/market-watermark');
const {timestamp}=require('../lib/market-store');
async function bootstrap({projection,watermark,expected,initialize=false,clock=()=>new Date().toISOString()}){
 const c=checkpoint(expected),canonical=c.publishedAt+'|'+c.digest;
 if(expected!==canonical||typeof initialize!=='boolean')throw Error('BOOTSTRAP_CHECKPOINT_REQUIRED');
 const io=projection.transport??githubTransport({...projection,namespace:'projection',readOnly:true});
 await io.verifyPrivate?.();
 const view=io.snapshot?await io.snapshot():io,record=await view.read(projectionPath(projection.key));
 if(!record)throw Error('PROJECTION_MISSING');
 const p=open(record.bytes,projection.key),actual=p.publishedAt+'|'+crypto.createHash('sha256').update(record.bytes).digest('hex');
 if(actual!==expected||p.publishedAt>timestamp(clock()))throw Error('BOOTSTRAP_PROJECTION_MISMATCH');
 if(initialize){await watermark.initialize(expected);if(await watermark.read()!==expected)throw Error('BOOTSTRAP_READBACK');}
 return {status:initialize?'initialized':'preview',publishedAt:p.publishedAt,observations:p.rows.length,checkpoint:actual};
}
async function main(args,env=process.env){
 if(env.RENDER||env.GITHUB_ACTIONS)throw Error('LOCAL_ONLY');
 const [cmd,confirmation,...extra]=args;
 if(!['preview','initialize'].includes(cmd)||extra.length||cmd==='preview'&&confirmation!==undefined||cmd==='initialize'&&confirmation!=='--confirm-reviewed-checkpoint')throw Error('ARGUMENTS');
 const {MARKET_PROJECTION_REPO:repo,MARKET_PROJECTION_TOKEN:token,MARKET_PROJECTION_KEY:key,MARKET_PROJECTION_CHECKPOINT:expected}=env;
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+-cache$/i.test(repo??'')||!token||!/^[a-f0-9]{64}$/i.test(key??''))throw Error('PROJECTION_CONFIGURATION');
 const watermark=fromEnv(env,{cacheRepo:repo,cacheToken:token,cacheKey:key});
 if(!watermark)throw Error('WATERMARK_CONFIGURATION');
 return bootstrap({projection:{repo,token,key},watermark,expected,initialize:cmd==='initialize'});
}
if(require.main===module)main(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(/^[A-Z_0-9]{3,100}$/.test(e?.message??'')?e.message:'WATERMARK_BOOTSTRAP_FAILED');process.exitCode=1;});
module.exports={bootstrap,main};
