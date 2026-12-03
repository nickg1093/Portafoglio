'use strict';
// Offline staged copies only. Never print financial records to stdout in CI.
const fs=require('node:fs'),path=require('node:path'),{openStaged}=require('./custody-register'),engine=require('../lib/import-evidence');
function main(args){
 if(process.env.RENDER||process.env.GITHUB_ACTIONS)throw Error('LOCAL_ONLY');
 const [action,file,input,approval]=args;
 if(!['template','review','preview','commit'].includes(action)||!file||!input||args.length!==(action==='commit'?4:3))throw Error('USAGE');
 const root=path.resolve(__dirname,'..'),dbPath=fs.realpathSync(file),dst=path.resolve(input);
 if(dbPath===root||dbPath.startsWith(root+path.sep)||dst===root||dst.startsWith(root+path.sep))throw Error('PRIVATE_DIRECTORY_REQUIRED');
 const db=openStaged(dbPath,action==='commit');
 try{
  if(action==='template'){
   const t=engine.template(db),{reference,productionReady,...manifest}=t;
   // Template contains only accepted fields; a separate reference file is
   // generated locally to make it possible to match broker statements.
   fs.writeFileSync(dst,JSON.stringify(manifest,null,2),{flag:'wx',mode:0o600});
   fs.writeFileSync(dst+'.reference.json',JSON.stringify(reference,null,2),{flag:'wx',mode:0o600});
   return {status:'template_created',rows:manifest.rows.length,productionReady:false};
  }
  const st=fs.lstatSync(dst);if(!st.isFile()||st.size>2*1024*1024)throw Error('EVIDENCE_MANIFEST');
  const b=JSON.parse(fs.readFileSync(dst,'utf8'));
  if(action==='review')return engine.review(db,b);
  if(action==='commit')return engine.commit(db,b,approval);
  const p=engine.preview(db,b);
  return {status:p.status,approval:p.approval,rows:p.changes.length,unknownTax:p.unknownTax,productionReady:false};
 }finally{db.close();}
}
if(require.main===module)try{console.log(JSON.stringify(main(process.argv.slice(2))));}catch(e){console.error(/^[A-Z_0-9]{3,100}$/.test(e?.message??'')?e.message:'EVIDENCE_FAILED');process.exitCode=1;}
module.exports={main};
