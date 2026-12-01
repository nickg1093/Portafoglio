'use strict';
const {openStaged}=require('./custody-register'),{inspectCustody}=require('../lib/data-quality');
function main(args){if(args.length!==1)throw Error('Uso: node tools/custody-quality.js COPIA.db');const db=openStaged(args[0],false);try{return inspectCustody(db);}finally{db.close();}}
if(require.main===module){try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}catch(e){console.error('Diagnostica non disponibile: verificare copia, versione e integrità.');process.exitCode=1;}}
module.exports={main};
