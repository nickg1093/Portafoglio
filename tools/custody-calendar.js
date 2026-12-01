'use strict';
const fs=require('node:fs');
const {openStaged}=require('./custody-register');
const {list,save}=require('../lib/custody-calendar');
function main(args){
 const [action,file,input,to,...extra]=args;
 if(!['list','save'].includes(action)||!file||extra.length||action==='save'&&(!input||to)||action==='list'&&((!input&&to)||(input&&!to)))throw Error('Uso: node tools/custody-calendar.js list COPIA.db [AAAA-MM-GG AAAA-MM-GG] | save COPIA.db ANNUNCIO.json');
 const db=openStaged(file,action==='save');
 try{
  if(action==='list')return list(db,input?{from:input,to}:{});
  const stat=fs.statSync(input);if(!stat.isFile()||stat.size>64*1024)throw Error('Documento non valido.');
  return save(db,JSON.parse(fs.readFileSync(input,'utf8')));
 }finally{db.close();}
}
if(require.main===module){
 try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}catch(e){console.error(e.status?e.message:'Operazione locale non riuscita. Verificare copia, versione, integrità e formato.');process.exitCode=1;}
}
module.exports={main};
