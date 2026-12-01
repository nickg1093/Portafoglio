'use strict';
// Local staged copy only. No HTTP endpoint or production activation.
const fs=require('node:fs');
const {openStaged}=require('./custody-register');
const {list,preview,commit}=require('../lib/custody-accounting');
function main(args){
 const [action,file,input,approval,...extra]=args;
 if(!['list','preview','commit'].includes(action)||!file||extra.length||action==='list'&&approval||action==='preview'&&(!input||approval)||action==='commit'&&(!input||!/^[a-f0-9]{64}$/.test(approval??'')))throw Error('Uso: node tools/custody-accounting.js list COPIA.db [AAAA-MM-GG] | preview COPIA.db operazione.json | commit COPIA.db operazione.json APPROVAL');
 const db=openStaged(file,action==='commit');
 try{
  if(action==='list')return list(db,input?{asOf:input}:{});
  const stat=fs.statSync(input);if(!stat.isFile()||stat.size>64*1024)throw Error('Piano non valido.');
  const request=JSON.parse(fs.readFileSync(input,'utf8'));
  return action==='preview'?preview(db,request):commit(db,request,approval);
 }finally{db.close();}
}
if(require.main===module){
 try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}
 catch(e){console.error(e.status?e.message:'Operazione locale non riuscita. Verificare copia, formato, versione e vincoli.');process.exitCode=1;}
}
module.exports={main};
