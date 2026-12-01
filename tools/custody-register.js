'use strict';
// Deliberately offline. Operate only on a staged copy, never on a live archive.
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const reg=require('../lib/custody-register');
function openStaged(file,write){
 const absolute=path.resolve(file),stat=fs.lstatSync(absolute);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)throw Error('Usare una copia SQLite locale indipendente.');
 if(process.env.PORTAFOGLIO_DB&&fs.existsSync(process.env.PORTAFOGLIO_DB)){
  const active=fs.statSync(process.env.PORTAFOGLIO_DB);
  if(active.dev===stat.dev&&active.ino===stat.ino)throw Error('Archivio attivo non consentito.');
 }
 const db=new DatabaseSync(absolute,{readOnly:!write});
 try{
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=1000');
  if(db.prepare('PRAGMA user_version').get().user_version!==3)throw Error('Richiesta copia di prova schema v3.');
  if(db.prepare('PRAGMA quick_check(1)').get().quick_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())throw Error('Integrità della copia non confermata.');
  if(!write)db.exec('PRAGMA query_only=ON');
  return db;
 }catch(e){db.close();throw e;}
}
function manifest(file){
 const stat=fs.statSync(file);if(!stat.isFile()||stat.size>2*1024*1024)throw Error('Manifesto non valido o troppo grande.');
 return JSON.parse(fs.readFileSync(file,'utf8'));
}
function main(args){
 const [action,file,input,approval,...extra]=args;
 if(!['inventory','preview','commit'].includes(action)||!file||extra.length||action==='inventory'&&(input||approval)||action==='preview'&&(!input||approval)||action==='commit'&&(!input||!/^[a-f0-9]{64}$/.test(approval??'')))throw Error('Uso: node tools/custody-register.js inventory COPIA.db | preview COPIA.db piano.json | commit COPIA.db piano.json APPROVAL');
 const db=openStaged(file,action==='commit');
 try{
  if(action==='inventory'){db.exec('BEGIN');const r=reg.inventory(db);db.exec('COMMIT');return r;}
  const m=manifest(input);
  return action==='preview'?reg.preview(db,m):reg.commit(db,m,approval);
 }finally{db.close();}
}
if(require.main===module){
 try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}
 catch(e){console.error(e.status?e.message:'Operazione locale non riuscita. Controllare percorso, versione, integrità, formato e vincoli della copia.');process.exitCode=1;}
}
module.exports={openStaged,main};
