'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{openStaged}=require('./custody-register'),engine=require('../lib/import-correction');
const ROOT=path.resolve(__dirname,'..');
function privateFile(file,max){
 const st=fs.lstatSync(file),p=fs.realpathSync(file);
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||p===ROOT||p.startsWith(ROOT+path.sep)||st.size>max)throw Error('CORRECTION_PRIVATE_FILE_REQUIRED');
 return p;
}
function closed(file){const p=privateFile(file,32*1024*1024);if(['-wal','-shm','-journal'].some(s=>fs.existsSync(p+s)))throw Error('CORRECTION_CLOSED_COPY_REQUIRED');return p;}
function manifest(file,dbPath){
 const p=privateFile(file,2*1024*1024);if(p===dbPath)throw Error('CORRECTION_INDEPENDENT_INPUTS');
 const {evidenceFiles,...input}=JSON.parse(fs.readFileSync(p,'utf8'));
 if(!Array.isArray(input.changes)||!evidenceFiles||typeof evidenceFiles!=='object'||Array.isArray(evidenceFiles))throw Error('CORRECTION_DOCUMENTS_REQUIRED');
 const hashes=[...new Set(input.changes.map(x=>x.documentSha256))].sort();
 if(hashes.some(h=>typeof h!=='string'||!/^[a-f0-9]{64}$/.test(h))||JSON.stringify(Object.keys(evidenceFiles).sort())!==JSON.stringify(hashes))throw Error('CORRECTION_DOCUMENTS_REQUIRED');
 for(const h of hashes){
  if(typeof evidenceFiles[h]!=='string')throw Error('CORRECTION_DOCUMENTS_REQUIRED');
  const evidence=privateFile(path.resolve(path.dirname(p),evidenceFiles[h]),64*1024*1024);
  if(evidence===dbPath||evidence===p||crypto.createHash('sha256').update(fs.readFileSync(evidence)).digest('hex')!==h)throw Error('CORRECTION_DOCUMENT_HASH');
 }
 return input;
}
function main(args){
 if(process.env.RENDER||process.env.GITHUB_ACTIONS)throw Error('LOCAL_ONLY');
 const [action,file,input,approval,after,now]=args;
 if(!['template','preview','commit','verify'].includes(action)||!file||args.length!==({template:2,preview:3,commit:4,verify:6})[action])throw Error('ARGUMENTS');
 const p=closed(file),db=openStaged(p,action==='commit');
 try{
  if(action==='template')return engine.template(db);
  const plan=manifest(input,p);
  if(action==='preview')return engine.preview(db,plan);
  if(action==='commit')return engine.commit(db,plan,approval);
  const q=closed(after);if(q===p)throw Error('CORRECTION_INDEPENDENT_INPUTS');
  const other=openStaged(q,false);try{return engine.verify(db,other,plan,now,approval);}finally{other.close();}
 }finally{db.close();}
}
if(require.main===module)try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}catch(e){console.error(/^[A-Z_0-9]{3,100}$/.test(e?.message??'')?e.message:'CORRECTION_FAILED');process.exitCode=1;}
module.exports={main};
