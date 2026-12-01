'use strict';
const fs=require('node:fs');
const {openStaged}=require('./custody-register');
const {list,save,transfer}=require('../lib/custody-fiscal');
function main(args){
 const [action,file,input,...extra]=args;
 if(!['list','save','transfer'].includes(action)||!file||extra.length||action!=='list'&&!input)throw Error('Uso: node tools/custody-fiscal.js list COPIA.db [AAAA-MM-GG] | save COPIA.db EVIDENZA.json | transfer COPIA.db TRASFERIMENTO.json');
 const db=openStaged(file,action!=='list');
 try{
  if(action==='list')return list(db,input?{asOf:input}:{});
  const stat=fs.statSync(input);if(!stat.isFile()||stat.size>64*1024)throw Error('Documento non valido.');
  return (action==='transfer'?transfer:save)(db,JSON.parse(fs.readFileSync(input,'utf8')));
 }finally{db.close();}
}
if(require.main===module){
 try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}catch(e){console.error(e.status?e.message:'Operazione locale non riuscita. Verificare copia, versione, integrità e formato.');process.exitCode=1;}
}
module.exports={main};
