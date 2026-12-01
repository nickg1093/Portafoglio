'use strict';
const fs=require('node:fs');
const {openStaged}=require('./custody-register');
const cash=require('../lib/custody-cash'),{summary}=require('../lib/custody-summary'),sim=require('../lib/portfolio-simulation');
function main(args){
 const [action,file,input,approval,...extra]=args;
 if(!['cash','cash-preview','cash-commit','summary','simulation-list','simulate'].includes(action)||!file||extra.length)throw Error('Uso: node tools/custody-finance.js AZIONE COPIA.db [PIANO.json|AAAA-MM-GG] [APPROVAL]');
 const needs=['cash-preview','cash-commit','simulate'].includes(action);
 if(needs&&!input||action==='cash-commit'&&!/^[a-f0-9]{64}$/.test(approval??'')||action!=='cash-commit'&&approval||!needs&&action!=='summary'&&input)throw Error('Argomenti non validi.');
 const db=openStaged(file,['cash-preview','cash-commit'].includes(action));
 try{
  if(action==='cash')return cash.list(db);
  if(action==='summary')return summary(db,input?{asOf:input}:{});
  if(action==='simulation-list')return sim.listCustody(db);
  const stat=fs.statSync(input);if(!stat.isFile()||stat.size>64*1024)throw Error('Piano non valido.');
  const b=JSON.parse(fs.readFileSync(input,'utf8'));
  return action==='cash-preview'?cash.preview(db,b):action==='cash-commit'?cash.commit(db,b,approval):sim.simulateCustody(db,b);
 }finally{db.close();}
}
if(require.main===module){
 try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}catch(e){console.error(e.status?e.message:'Operazione locale non riuscita. Verificare copia, formato, versione e vincoli.');process.exitCode=1;}
}
module.exports={main};
