'use strict';
const {openStaged}=require('./custody-register'),{reportCustody}=require('../lib/portfolio-history');
function main(args){const [file,from,to,scope='securities',frequency='monthly',reference,...extra]=args;if(!file||!from||!to||extra.length)throw Error('Uso: node tools/custody-history.js COPIA.db DA A [PERIMETRO FREQUENZA RIFERIMENTO]');const db=openStaged(file,false);try{return reportCustody(db,{from,to,scope,frequency,reference:reference??null});}finally{db.close();}}
if(require.main===module){try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}catch(e){console.error(e.status?e.message:'Storico non disponibile: verificare copia, periodo e dati.');process.exitCode=1;}}
module.exports={main};
