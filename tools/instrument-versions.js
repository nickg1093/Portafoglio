'use strict';
const fs=require('node:fs'),{openStaged}=require('./custody-register'),versions=require('../lib/instrument-versions');
function main(args){
 const [action,file,input,extra,cutoff,...rest]=args;
 if(!['list','preview','commit','preview-activation','activate'].includes(action)||!file||!input||rest.length||['preview','preview-activation'].includes(action)&&(extra||cutoff)||['commit','activate'].includes(action)&&(!/^[a-f0-9]{64}$/.test(extra??'')||cutoff))throw Error('Uso: node tools/instrument-versions.js list COPIA.db ID [DATA_ISO] [AUDIT_ID] | preview COPIA.db PIANO.json | commit COPIA.db PIANO.json APPROVAL');
 const db=openStaged(file,['commit','activate'].includes(action));
 try{
  if(action==='list'){if(!/^\d+$/.test(input)||cutoff&&!/^\d+$/.test(cutoff))throw Error('Identificativo non valido.');return versions.list(db,Number(input),{...(extra?{asOf:extra}:{}),...(cutoff?{recordedThrough:Number(cutoff)}:{})});}
  const stat=fs.statSync(input);if(!stat.isFile()||stat.size>128*1024)throw Error('Piano non valido.');
  const plan=JSON.parse(fs.readFileSync(input,'utf8'));
  return action==='preview'?versions.preview(db,plan):action==='preview-activation'?versions.previewActivation(db,plan):action==='activate'?versions.activate(db,plan,extra):versions.commit(db,plan,extra);
 }finally{db.close();}
}
if(require.main===module){try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}catch(e){console.error(e.status?e.message:'Operazione locale non riuscita. Verificare argomenti, versione e integrità della copia.');process.exitCode=1;}}
module.exports={main};
