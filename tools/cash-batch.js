'use strict';
// A separate local-only batch CLI; never register a server route for it.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const cash=require('../lib/custody-cash'),{openStaged}=require('./custody-register');
const root=path.resolve(__dirname,'..'),digest=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function privateFile(p,max){
 const s=fs.lstatSync(p),f=fs.realpathSync(p);
 if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>max||f===root||f.startsWith(root+path.sep))throw Error('PRIVATE_FILE_REQUIRED');
 return f;
}
function main(args){
 if(process.env.RENDER||process.env.GITHUB_ACTIONS)throw Error('LOCAL_ONLY');
 const [action,file,statement,planPath,approval,...extra]=args;
 if(!['preview','commit'].includes(action)||!file||!statement||!planPath||extra.length||action==='preview'&&approval||action==='commit'&&!/^[a-f0-9]{64}$/.test(approval??''))throw Error('ARGUMENTS');
 const a=privateFile(file,32*1024*1024),s=privateFile(statement,8*1024*1024),p=privateFile(planPath,128*1024);
 if(new Set([a,s,p]).size!==3||['-wal','-shm','-journal'].some(x=>fs.existsSync(a+x)))throw Error('INDEPENDENT_CLOSED_COPY_REQUIRED');
 const before=digest(a),plan=JSON.parse(fs.readFileSync(p,'utf8'));
 const python=process.platform==='win32'?'python':'python3';
 const r=spawnSync(python,[path.join(__dirname,'cash_statement.py'),s],{encoding:'utf8',timeout:30000,maxBuffer:2*1024*1024});
 if(r.status!==0)throw Error('STATEMENT_PARSE_FAILED');
 const doc=JSON.parse(r.stdout);
 if(digest(s)!==doc.sha256||digest(a)!==before)throw Error('INPUT_CHANGED');
 const db=openStaged(a,true);
 try{
  const result=action==='preview'?cash.batchPreview(db,plan,doc):cash.batchCommit(db,plan,doc,approval);
  return {status:result.status,ok:result.ok,approval:result.approval,rows:result.inserted.length,productionReady:false,certified:false};
 }finally{db.close();if(action==='preview'&&digest(a)!==before)throw Error('PREVIEW_CHANGED_ARCHIVE');}
}
if(require.main===module){
 try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}catch(e){console.error(e.status?e.message:'Importazione locale non riuscita: '+(/^[A-Z_]{1,80}$/.test(e.message)?e.message:'verificare input e copia'));process.exitCode=1;}
}
module.exports={main};
