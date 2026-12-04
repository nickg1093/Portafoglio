'use strict';
// Separate trust domain: no ledger or market rows. The operator must initialize
// the checkpoint explicitly; a missing record never triggers auto-bootstrap.
const crypto=require('node:crypto');
const {checkpoint}=require('./market-projection');
const {githubTransport}=require('./market-snapshot');
const canonical=v=>{const c=checkpoint(v);return c.publishedAt+'|'+c.digest;};
function createWatermark({repo,token,key,transport,fetchImpl}){
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+-watermark$/i.test(repo??'')||typeof token!=='string'||!token.trim()||!/^[a-f0-9]{64}$/i.test(key??''))throw Error('WATERMARK_CONFIGURATION');
 const k=Buffer.from(key,'hex'),mac=v=>crypto.createHmac('sha256',k).update(v).digest();
 const path='watermark/v1/'+mac('PORTAFOGLIO-WATERMARK-PATH-V1').toString('hex')+'.enc';
 const io=transport??githubTransport({repo,token,namespace:'watermark',...(fetchImpl?{fetchImpl}:{})});
 function encode(value){const text=Buffer.from(canonical(value),'ascii');return Buffer.concat([mac(Buffer.concat([Buffer.from('PORTAFOGLIO-WATERMARK-V1\n'),text])),text]);}
 function decode(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length!==121)throw Error('WATERMARK_FORMAT');
  const text=bytes.subarray(32),expected=mac(Buffer.concat([Buffer.from('PORTAFOGLIO-WATERMARK-V1\n'),text]));
  if(!crypto.timingSafeEqual(expected,bytes.subarray(0,32)))throw Error('WATERMARK_AUTHENTICATION');
  const v=text.toString('ascii');if(canonical(v)!==v)throw Error('WATERMARK_FORMAT');return v;
 }
 async function load(){await io.verifyPrivate?.();const r=await io.read(path);return r?{sha:r.sha,value:decode(r.bytes)}:null;}
 async function read(){const r=await load();if(!r)throw Error('WATERMARK_MISSING');return r.value;}
 async function compareAndAdvance(expected,next){
  if(canonical(expected)!==expected||canonical(next)!==next||checkpoint(next).publishedAt<=checkpoint(expected).publishedAt)throw Error('WATERMARK_NON_MONOTONIC');
  const current=await load();if(!current)throw Error('WATERMARK_MISSING');if(current.value!==expected)return false;
  await io.write(path,encode(next),current.sha);return await read()===next;
 }
 async function initialize(value){
  if(await load())throw Error('WATERMARK_ALREADY_INITIALIZED');
  const v=canonical(value);await io.write(path,encode(v),undefined);
  if(await read()!==v)throw Error('WATERMARK_READBACK');
 }
 return {read,compareAndAdvance,initialize};
}
function fromEnv(env,{repo,token,hex,cacheRepo,cacheToken,cacheKey}){
 const values=[env.MARKET_WATERMARK_REPO,env.MARKET_WATERMARK_TOKEN,env.MARKET_WATERMARK_KEY];
 if(values.every(v=>v===undefined||v===''))return undefined;
 const [r,t,k]=values;
 if(!r||!t||!k||[repo,cacheRepo].some(v=>v?.toLowerCase()===r.toLowerCase())||[token,cacheToken].includes(t)||[hex,cacheKey].some(v=>v?.toLowerCase()===k.toLowerCase()))throw Error('WATERMARK_INDEPENDENCE_REQUIRED');
 return createWatermark({repo:r,token:t,key:k});
}
module.exports={createWatermark,fromEnv};
