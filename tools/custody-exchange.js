'use strict';
const fs=require('node:fs');
const {openStaged}=require('./custody-register'),ex=require('../lib/custody-exchange');
async function main(args){
 const [action,file,input,metadata,approval,...extra]=args;
 if(!['info','preview','commit','export','template-xlsx'].includes(action)||!file||extra.length)throw Error('Uso: node tools/custody-exchange.js info COPIA.db | preview COPIA.db FILE.csv/xlsx META.json | commit COPIA.db FILE META.json APPROVAL | export COPIA.db TIPO | template-xlsx COPIA.db DEST.xlsx');
 if((action==='info'&&(input||metadata||approval))||(['export','template-xlsx'].includes(action)&&(!input||metadata||approval))||(['preview','commit'].includes(action)&&(!input||!metadata||action==='preview'&&approval||action==='commit'&&!/^[a-f0-9]{64}$/.test(approval??''))))throw Error('Argomenti non validi.');
 const db=openStaged(file,action==='commit');
 try{
  if(action==='info')return ex.info(db);
  if(action==='export')return ex.exportCsv(db,input);
  if(action==='template-xlsx'){fs.writeFileSync(input,await ex.templateXlsx(),{flag:'wx',mode:0o600});return {ok:true};}
  const stat=fs.statSync(input),mstat=fs.statSync(metadata);if(!stat.isFile()||stat.size>512*1024||!mstat.isFile()||mstat.size>8192)throw Error('File non valido.');
  const format=input.toLowerCase().endsWith('.xlsx')?'xlsx':input.toLowerCase().endsWith('.csv')?'csv':null;
  const decoded=await ex.decode(format,fs.readFileSync(input).toString('base64')),meta=JSON.parse(fs.readFileSync(metadata,'utf8'));
  return action==='preview'?ex.preview(db,decoded,meta):ex.commit(db,decoded,meta,approval);
 }finally{db.close();}
}
if(require.main===module)main(process.argv.slice(2)).then(r=>console.log(typeof r==='string'?r:JSON.stringify(r,null,2))).catch(e=>{console.error(e.status?e.message:'Operazione locale non riuscita. Verificare copia, formato, versione e vincoli.');process.exitCode=1;});
module.exports={main};
