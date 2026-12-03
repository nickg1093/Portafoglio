'use strict';
// Local converter of a previously captured daily dAPI response. No socket,
// credentials, trading, remote publication or access to a portfolio database.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {date,positive}=require('../lib/market-store'),{publicListings}=require('../lib/market-public-listings');
const ROOT=path.resolve(__dirname,'..'),MAX=2000000;
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
function request(isin,ticker,start,end,today){
 const specs=publicListings().filter(s=>s.isin===isin);
 if(specs.length!==1||typeof ticker!=='string'||!/^[A-Za-z0-9._:-]{1,60}$/.test(ticker))throw Error('DIRECTA_IDENTITY_REQUIRED');
 date(start);date(end);date(today);
 if(start>end||end>=today||start<'2021-01-01')throw Error('DIRECTA_RANGE');
 return {spec:specs[0],ticker,start,end,preparationCommand:'VOLUMEAFTERHOURS CNT',expectedPreparationResponse:'VOLUME_AFTERHOURS CNT',command:'CANDLERANGE '+ticker+' '+start.replaceAll('-','')+'000000 '+end.replaceAll('-','')+'235959 86400'};
}
function convert(text,plan){
 if(typeof text!=='string'||Buffer.byteLength(text)>MAX)throw Error('DIRECTA_PAYLOAD_LIMIT');
 const rows=[],seen=new Set();let phase=0,volumeAcknowledged=false;
 for(const line of text.split(/\r?\n/)){
  if(!line)continue;
  if(line.startsWith('VOLUME_AFTERHOURS ')){
   if(phase!==0||volumeAcknowledged||line!==plan.expectedPreparationResponse)throw Error('DIRECTA_VOLUME_MODE');
   volumeAcknowledged=true;continue;
  }
  if(line==='BEGIN CANDLES'||line==='BEGIN CANDLES '+plan.ticker){if(phase!==0)throw Error('DIRECTA_FRAME');if(!volumeAcknowledged)throw Error('DIRECTA_VOLUME_MODE_REQUIRED');phase=1;continue;}
  if(line==='END CANDLES'||line==='END CANDLES '+plan.ticker){if(phase!==1)throw Error('DIRECTA_FRAME');phase=2;continue;}
  if(phase!==1)throw Error('DIRECTA_FRAME');
  const f=line.split(';');
  if(f.length!==9||f[0]!=='CANDLE'||f[1]!==plan.ticker)throw Error('DIRECTA_RECORD');
  if(!/^\d{8}$/.test(f[2])||!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(f[3]))throw Error('DIRECTA_DATE_TIME');
  const day=date(f[2].slice(0,4)+'-'+f[2].slice(4,6)+'-'+f[2].slice(6));
  if(day<plan.start||day>plan.end||seen.has(day))throw Error('DIRECTA_DATE_OR_DUPLICATE');
  seen.add(day);
  const [close,low,high,open]=f.slice(4,8).map(positive);
  // A positive end-of-candle price and positive volume do not prove an
  // official unadjusted close. Reject no-trade days rather than fill gaps.
  if(!/^\d{1,20}$/.test(f[8])||BigInt(f[8])===0n)throw Error('DIRECTA_VOLUME');
  if(Number(low)>Number(high)||Number(close)<Number(low)||Number(close)>Number(high)||Number(open)<Number(low)||Number(open)>Number(high))throw Error('DIRECTA_OHLC');
  rows.push({day,close});if(rows.length>10000)throw Error('DIRECTA_ROW_LIMIT');
 }
 if(phase!==2||!rows.length)throw Error('DIRECTA_INCOMPLETE_OR_EMPTY');
 rows.sort((a,b)=>a.day.localeCompare(b.day));
 const s=plan.spec;
 const csv='ISIN,VENUE,CURRENCY,QUOTATION,PRICE_TYPE,DATE,PRICE\n'+rows.map(r=>[s.isin,s.venue,s.currency,s.quotation,'provisionalClose',r.day,r.close].join(',')).join('\n')+'\n';
 return {csv,summary:{status:'provisional_only',source:'Directa dAPI',sourceRef:'https://directa-it.github.io/documentation/',isin:s.isin,venue:s.venue,currency:s.currency,quotation:s.quotation,ticker:plan.ticker,requestedStart:plan.start,requestedEnd:plan.end,first:rows[0].day,last:rows.at(-1).day,count:rows.length,rawSha256:hash(text),csvSha256:hash(csv),identityVerified:false,volumeMode:'CNT',sessionConfirmed:false,adjustment:'unconfirmed',confirmed:false,rightsVerified:false,remotePublished:false}};
}
function privateInput(file){
 const st=fs.lstatSync(file),p=fs.realpathSync(file);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||p===ROOT||p.startsWith(ROOT+path.sep)||st.size>MAX)throw Error('PRIVATE_INPUT_REQUIRED');
 const b=fs.readFileSync(p);if(b.length>MAX)throw Error('DIRECTA_PAYLOAD_LIMIT');
 return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b);
}
function main(args){
 if(process.env.RENDER||process.env.GITHUB_ACTIONS)throw Error('LOCAL_ONLY');
 const [cmd,isin,ticker,start,end,input,dest,...extra]=args;
 if(!['command','convert'].includes(cmd)||extra.length||args.length!==(cmd==='command'?5:7))throw Error('ARGUMENTS');
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const plan=request(isin,ticker,start,end,today);
 if(cmd==='command')return {preparationCommand:plan.preparationCommand,expectedPreparationResponse:plan.expectedPreparationResponse,command:plan.command,localHistoricalPort:10003,identityVerified:false};
 const result=convert(privateInput(input),plan);
 const out=path.join(fs.realpathSync(path.dirname(path.resolve(dest))),path.basename(dest));
 if(out===ROOT||out.startsWith(ROOT+path.sep)||path.extname(out)!=='.csv'||!out.endsWith('.unconfirmed.csv')||fs.existsSync(out)||fs.existsSync(out+'.json'))throw Error('PRIVATE_UNCONFIRMED_OUTPUT_REQUIRED');
 let csvCreated=false,metaCreated=false;
 try{
  fs.writeFileSync(out,result.csv,{flag:'wx',mode:0o600});csvCreated=true;
  fs.writeFileSync(out+'.json',JSON.stringify(result.summary,null,2),{flag:'wx',mode:0o600});metaCreated=true;
 }catch(e){if(csvCreated)fs.unlinkSync(out);if(metaCreated)fs.unlinkSync(out+'.json');throw e;}
 return result.summary;
}
if(require.main===module)try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}catch(e){console.error(/^[A-Z_0-9]+$/.test(e?.message??'')?e.message:'DIRECTA_HISTORY_FAILED');process.exitCode=1;}
module.exports={request,convert};
