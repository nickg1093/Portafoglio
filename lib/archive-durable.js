'use strict';
// A single-writer durable archive coordinator. All writes happen on a private
// candidate copy; readers see only the last verified remote revision.
// Never activate an empty archive, or retry ambiguous remote writes.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {DatabaseSync}=require('node:sqlite'),{capture,restore,capacity}=require('./archive-snapshot');
const validRevision=r=>typeof r==='string'&&/^[a-f0-9]{40}$/.test(r);
function unavailable(code){const e=Error(code);e.status=503;return e;}
function openDb(file,write,marketFile=null){
 const db=new DatabaseSync(file,{readOnly:!write});
 try{
  db.exec('PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF;PRAGMA busy_timeout=1000');
  if(marketFile){
   // The public observations are read through a connection-local view. No
   // market-cache page is copied into the encrypted financial snapshot.
   const {pathToFileURL}=require('node:url');
   db.prepare('ATTACH DATABASE ? AS market_overlay').run(pathToFileURL(marketFile).href+'?mode=ro');
   db.exec('CREATE TEMP VIEW market_observations AS SELECT * FROM market_overlay.market_observations');
  }
  if(!write)db.exec('PRAGMA query_only=ON');return db;
 }
 catch(e){db.close();throw e;}
}
async function start({transport,hex,id,tempRoot=os.tmpdir()}){
 if(typeof transport?.read!=='function'||typeof transport?.publish!=='function')throw Error('ARCHIVE_TRANSPORT_REQUIRED');
 const dir=fs.mkdtempSync(path.join(fs.realpathSync(tempRoot),'portfolio-durable-'));
 let active=path.join(dir,'archive-0.db'),revision,committed,busy=false,frozen=false,closed=false,seq=0,marketFile=null;
 function remove(file){for(const p of [file,file+'-wal',file+'-shm',file+'-journal'])try{fs.unlinkSync(p);}catch(e){if(e.code!=='ENOENT')throw e;}}
 function state(){return {status:closed?'closed':frozen?'recovery_required':busy?'busy':'ready',revision,...(!closed&&committed?{capacity:capacity(fs.statSync(active).size)}:{})};}
 function acquire(){if(closed||frozen)throw unavailable('ARCHIVE_RECOVERY_REQUIRED');if(busy)throw unavailable('ARCHIVE_BUSY');busy=true;}
 try{
  const initial=await transport.read();
  if(!validRevision(initial?.revision)||!Buffer.isBuffer(initial.bytes))throw Error('ARCHIVE_NOT_INITIALIZED');
  restore(initial.bytes,active,hex,id);revision=initial.revision;committed=initial.bytes;
 }catch(e){fs.rmSync(dir,{recursive:true,force:true});throw e;}
 async function read(run,{base=false}={}){
  acquire();let db;
  try{db=openDb(active,false,base?null:marketFile);return await run(db);}
  finally{try{db?.close();}finally{busy=false;}}
 }
 async function preview(run){
  acquire();let db,candidate;
  try{
   candidate=path.join(dir,'preview-'+(++seq)+'.db');restore(committed,candidate,hex,id);
   db=openDb(candidate,true,marketFile);const result=await run(db);
   if(db.isTransaction!==false)throw Error('ARCHIVE_TRANSACTION_OPEN');
   return result;
  }finally{
   try{db?.close();if(candidate)remove(candidate);}
   catch{frozen=true;}
   finally{busy=false;}
  }
 }
 async function mutate(run){
  acquire();let db,candidate=null,publishing=false;
  try{
   candidate=path.join(dir,'archive-'+(++seq)+'.db');
   restore(committed,candidate,hex,id);
   db=openDb(candidate,true,marketFile);
   const result=await run(db);
   // A handler must finish its own transaction before this point. A failed
   // handler never publishes. No open transaction can be snapshotted as success.
   if(db.isTransaction!==false)throw Error('ARCHIVE_TRANSACTION_OPEN');
   db.close();db=null;
   const encrypted=await capture(candidate,hex,id);
   publishing=true;
   const ack=await transport.publish(encrypted,revision);
   if(!validRevision(ack?.revision)||ack.revision===revision)throw Error('ARCHIVE_REMOTE_UNCERTAIN');
   // Transport verifies readback; additionally verify the authoritative
   // current revision at this boundary, so callers cannot accidentally
   // substitute a transport that merely acknowledges a local write.
   const observed=await transport.read();
   if(observed?.revision!==ack.revision||!Buffer.isBuffer(observed.bytes)||!observed.bytes.equals(encrypted))throw Error('ARCHIVE_REMOTE_UNCERTAIN');
   const old=active;active=candidate;candidate=null;committed=encrypted;revision=ack.revision;
   remove(old);
   return result;
  }catch(e){
   if(publishing){frozen=true;throw unavailable('ARCHIVE_REMOTE_UNCERTAIN');}
   throw e;
  }finally{
   try{db?.close();if(candidate)remove(candidate);}
   catch{frozen=true;}
   finally{busy=false;}
  }
 }
 function attachMarket(file){
  if(busy||closed||frozen)throw unavailable('ARCHIVE_BUSY');
  if(marketFile)throw Error('ARCHIVE_MARKET_ALREADY_ATTACHED');
  const f=fs.realpathSync(file),st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||f!==path.resolve(file)||f===active)throw Error('ARCHIVE_MARKET_FILE_INVALID');
  const db=openDb(active,false,f);try{db.prepare('SELECT kind,series_key,period,source,value,unit,observed_at,fetched_at,quality,metadata_json FROM market_observations LIMIT 1').get();}finally{db.close();}
  marketFile=f;
 }
 function close(){
  if(busy)throw unavailable('ARCHIVE_BUSY');
  if(closed)return;
  closed=true;committed=null;fs.rmSync(dir,{recursive:true,force:true});
 }
 return {read,preview,mutate,state,attachMarket,close};
}
module.exports={start};
