'use strict';
// Local staging transport only. No fallback to active SQLite or Excel.
const fs=require('node:fs'),path=require('node:path'),express=require('express');
const {DatabaseSync}=require('node:sqlite');
const reg=require('./custody-register'),accounting=require('./custody-accounting'),cash=require('./custody-cash'),summary=require('./custody-summary'),sim=require('./portfolio-simulation'),fiscal=require('./custody-fiscal'),calendar=require('./custody-calendar'),history=require('./portfolio-history'),exchange=require('./custody-exchange'),quality=require('./data-quality'),catalogue=require('./instrument-catalogue'),settings=require('./management-settings');
const securityTransfers=require('./custody-security-transfer'),corporate=require('./custody-corporate'),mergers=require('./custody-merger-preview'),spinoffs=require('./custody-spinoff-preview'),capital=require('./custody-capital-preview'),rights=require('./custody-rights-preview'),fractions=require('./custody-fraction-preview'),boots=require('./custody-merger-cash-preview'),versions=require('./instrument-versions'),identityRecords=require('./custody-identity'),transferLifecycle=require('./custody-transfer-lifecycle');
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function object(b,keys){if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!keys.includes(k)))fail('Richiesta non valida.');return b;}
function stagedPath(filename,activeFilename){
 const f=path.resolve(filename),s=fs.lstatSync(f);
 if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||fs.realpathSync(f)!==f)throw Error('V3_STAGE_INDEPENDENT_FILE_REQUIRED');
 if(activeFilename){
  const active=path.resolve(activeFilename);
  if(active===f)throw Error('V3_STAGE_ACTIVE_FILE');
  if(fs.existsSync(active)){const a=fs.statSync(active);if(a.dev===s.dev&&a.ino===s.ino)throw Error('V3_STAGE_ACTIVE_FILE');}
 }
 for(const ext of ['-wal','-shm','-journal'])if(fs.existsSync(f+ext)){const a=fs.lstatSync(f+ext);if(!a.isFile()||a.isSymbolicLink()||a.nlink!==1)throw Error('V3_STAGE_UNSAFE_SIDECAR');}
 return {f,dev:s.dev,ino:s.ino};
}
function openStage(identity,activeFilename,write){
 const s=stagedPath(identity.f,activeFilename);
 if(s.dev!==identity.dev||s.ino!==identity.ino)throw Error('V3_STAGE_REPLACED');
 const db=new DatabaseSync(s.f,{readOnly:!write});
 try{
  db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=1000;PRAGMA trusted_schema=OFF');
  if(db.prepare('PRAGMA user_version').get().user_version!==3)throw Error('V3_STAGE_SCHEMA_REQUIRED');
  if(!write)db.exec('PRAGMA query_only=ON');
  return db;
 }catch(e){db.close();throw e;}
}
function read(db,fn){db.exec('BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
function query(req,keys){
 const q=object(req.query,keys);
 if(Object.values(q).some(v=>typeof v!=='string'||v.length>100))fail('Parametri non validi.');
 return Object.fromEntries(Object.entries(q));
}
function actorPlan(b,actor){
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.hasOwn(b,'actor'))fail('L’operatore è determinato dalla sessione.');
 return {...b,actor};
}
const kinds=new Set(['template','template-xlsx','movements','positions','fiscal','custody','settings']);
function createRouter({filename,activeFilename,durable=null,hostedPilot=false,hostedProduction=false,marketStatus=null,origin,session,clock=()=>new Date().toISOString()}){
 const hosted=hostedPilot||hostedProduction;
 if(hostedPilot&&hostedProduction||typeof session!=='function'||(hosted?(!durable||!/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(origin)):process.env.RENDER||!/^http:\/\/localhost:\d{1,5}$/.test(origin)))throw Error('V3_STAGE_LOCAL_ONLY');
 const host=new URL(origin).host;
 if(durable&&(filename||activeFilename||!['read','preview','mutate','state'].every(k=>typeof durable[k]==='function')||durable.state().status!=='ready'))throw Error('V3_DURABLE_STAGE_REQUIRED');
 const identity=durable?null:stagedPath(filename,activeFilename);
 if(!durable){const initial=openStage(identity,activeFilename,false);
  try{if(initial.prepare('PRAGMA quick_check(1)').get().quick_check!=='ok'||initial.prepare('PRAGMA foreign_key_check').get())throw Error('V3_STAGE_INTEGRITY');}finally{initial.close();}
 }
 const router=express.Router({caseSensitive:true,strict:true});
 let busy=false,windowStart=Date.now(),hits=0;
 function current(req){const s=session(req);return s&&/^passkey:[a-f0-9]{64}$/.test(s.actor??'')?s:null;}
 router.use((req,res,next)=>{
  res.set({'Cache-Control':'no-store, max-age=0','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});
  if(req.headers.host!==host||(hosted?!req.secure:!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress))||req.get('sec-fetch-site')==='cross-site'||req.headers.origin&&req.headers.origin!==origin)return res.status(403).json({errore:'Origine non consentita.'});
  const s=current(req);if(!s)return res.status(401).json({errore:'Sessione passkey non valida.'});
  if(!['GET','POST','HEAD'].includes(req.method))return res.status(405).json({errore:'Metodo non consentito.'});
  if(req.method==='POST'&&(req.headers.origin!==origin||!req.is('application/json')))return res.status(403).json({errore:'Origine o contenuto non consentiti.'});
  if(Date.now()-windowStart>=60000){windowStart=Date.now();hits=0;}
  if(++hits>120)return res.status(429).json({errore:'Troppe richieste: riprovare tra un minuto.'});
  req.stageActor=s.actor;next();
 });
 const json=express.json({limit:'750kb',inflate:false,strict:true});
 // Each engine owns its transaction, except explicitly wrapped read helpers.
 // Decode before opening the database, and recheck authentication after await.
 function route(method,url,{write=false,scratch=false,prepare=null,run,download=false}){
  const handler=async(req,res)=>{
   if(busy||process.memoryUsage.rss()>350*1024*1024)return res.status(503).json({errore:'Archivio di prova temporaneamente non disponibile.'});
   busy=true;let db;
   try{
    const input=prepare?await prepare(req):null;
    const s=current(req);if(!s||s.actor!==req.stageActor)return res.status(401).json({errore:'Sessione passkey scaduta.'});
    const execute=connection=>run(connection,req,input,s.actor,clock());
    let out;
    if(durable)out=await durable[write?'mutate':scratch?'preview':'read'](execute);
    else{db=openStage(identity,activeFilename,write||scratch);out=await execute(db);}
    if(!write&&!current(req))return res.status(401).json({errore:'Sessione passkey scaduta.'});
    if(download){const k=req.params.kind;return res.set('Content-Disposition','attachment; filename="portafoglio-v3-'+(k==='template-xlsx'?'modello.xlsx':k+'.csv')+'"').type(k==='template-xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv; charset=utf-8').send(out);}
    res.json(out);
   }catch(e){const safe=[400,404,409].includes(e.status),recovery=durable&&durable.state().status==='recovery_required';res.status(safe?e.status:503).json({errore:safe?e.message:recovery?'Esito remoto non confermato. Archivio sospeso: verificare il ripristino prima di ripetere l’operazione.':'Operazione v3 non disponibile. Verificare la copia di prova.'});}
   finally{db?.close();busy=false;}
  };
  if(method==='post')router.post(url,json,handler);else router.get(url,handler);
 }
 const get=(url,run)=>route('get',url,{run});
 get('/status',(db,req,_,actor,now)=>{query(req,[]);const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));return {fiscalValidity:require('./fiscal').validity(day),status:hostedProduction?'production':'staging',schema:3,certified:false,productionReady:hostedProduction,capabilities:{read:true,write:true,localOnly:!hosted,...(durable?{durable:true}:{ }),...(hostedPilot?{hostedPilot:true}:{}),...(hostedProduction?{hostedProduction:true}:{})},...(durable?.state().capacity?{archiveCapacity:durable.state().capacity}:{}),...(hosted&&marketStatus?{market:marketStatus()}:{})};});
 get('/custody',(db,req)=>{query(req,[]);return read(db,()=>reg.inventory(db));});
 get('/instruments',(db,req,_,actor,now)=>{query(req,[]);return read(db,()=>catalogue.listCustody(db,{now}));});
 get('/movements',(db,req,_,actor,now)=>accounting.list(db,{...query(req,['asOf']),now}));
 get('/liquidity',(db,req,_,actor,now)=>{query(req,[]);return cash.list(db,{now});});
 get('/summary',(db,req,_,actor,now)=>summary.summary(db,{...query(req,['asOf']),now}));
 get('/simulation',(db,req,_,actor,now)=>{query(req,[]);return sim.listCustody(db,{now});});
 get('/fiscal',(db,req,_,actor,now)=>fiscal.list(db,{...query(req,['asOf']),now}));
 get('/calendar',(db,req,_,actor,now)=>calendar.list(db,{...query(req,['from','to']),now}));
 get('/portfolio-history',(db,req,_,actor,now)=>history.reportCustody(db,{...query(req,['from','to','scope','frequency','reference']),now}));
 get('/settings',(db,req,_,actor,now)=>{query(req,[]);return read(db,()=>settings.list(db,{now}));});
 get('/exchange',(db,req)=>{query(req,[]);return read(db,()=>exchange.info(db));});
 get('/events',(db,req)=>{query(req,[]);return read(db,()=>eventsOverview(db));});
 // Diagnostic only: this route opens a read-only staging connection and never issues an approval.
 get('/event-impact',(db,req)=>{const q=query(req,['revision','movementId']);if(!/^[a-f0-9]{64}$/.test(q.revision??'')||!/^\d+$/.test(q.movementId??''))fail('Parametri non validi.');return require('./custody-event-impact').preview(db,{revision:q.revision,movementId:Number(q.movementId)});});
 get('/event-counterfactual',(db,req,_,actor,now)=>{const q=query(req,['revision','movementId']);if(!/^[a-f0-9]{64}$/.test(q.revision??'')||!/^\d+$/.test(q.movementId??''))fail('Parametri non validi.');return require('./custody-event-impact').simulate(db,{revision:q.revision,movementId:Number(q.movementId)},now);});
 get('/versions',(db,req,_,actor,now)=>{const q=query(req,['instrumentId','asOf','recordedThrough']);if(!/^\d+$/.test(q.instrumentId??'')||q.recordedThrough!=null&&!/^\d+$/.test(q.recordedThrough))fail('Identificativo non valido.');return versions.list(db,Number(q.instrumentId),{...(q.asOf?{asOf:q.asOf}:{}),...(q.recordedThrough!=null?{recordedThrough:Number(q.recordedThrough)}:{}),...(!q.asOf?{asOf:new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now))}:{})});});
 route('post','/transfer-divergence/preview',{run:(db,req,_,actor,now)=>{query(req,[]);const b=object(req.body,['plan']);return transferLifecycle.reviewDivergence(db,actorPlan(b.plan,actor),now);}});
 get('/quality',(db,req,_,actor,now)=>{query(req,[]);return quality.inspectCustody(db,{now});});
 route('get','/exchange/export/:kind',{download:true,run:(db,req,_,actor,now)=>{query(req,[]);const k=req.params.kind;if(!kinds.has(k))fail('Esportazione non supportata.',404);return k==='template-xlsx'?exchange.templateXlsx():exchange.exportCsv(db,k,{now});}});
 // Every preview/commit pair binds the server-derived actor to its approval.
 for(const [name,engine,previewWrite] of [['custody',reg,false],['movements',accounting,false],['liquidity',cash,true],['security-transfers',securityTransfers,false],['transfer-lifecycle',transferLifecycle,false],['corporate',corporate,false],['mergers',mergers,false],['spinoffs',spinoffs,false],['capital-returns',capital,false],['rights',rights,false],['fractions',fractions,false],['merger-cash',boots,false],['identity-records',identityRecords,false],['versions',versions,false],['version-activation',{preview:versions.previewActivation,commit:versions.activate},false]]){
  route('post','/'+name+'/preview',{scratch:previewWrite,run:(db,req,_,actor,now)=>{query(req,[]);const b=object(req.body,['plan']);return engine.preview(db,actorPlan(b.plan,actor),now);}});
  route('post','/'+name+'/commit',{write:true,run:(db,req,_,actor,now)=>{query(req,[]);const b=object(req.body,['plan','approval','confirm']);if(b.confirm!==true||! /^[a-f0-9]{64}$/.test(b.approval??''))fail('Conferma esplicita obbligatoria.');return engine.commit(db,actorPlan(b.plan,actor),b.approval,now);}});
 }
 route('post','/simulation',{run:(db,req,_,actor,now)=>{query(req,[]);return sim.simulateCustody(db,req.body,{now});}});
 for(const [url,fn] of [['/fiscal',fiscal.save],['/fiscal/transfer',fiscal.transfer],['/calendar',calendar.save]]){
  route('post',url,{write:true,run:(db,req,_,actor,now)=>{query(req,[]);return fn(db,actorPlan(req.body,actor),now);}});
 }
 for(const [url,fn] of [['/instruments',catalogue.save],['/settings',settings.save]]){
  route('post',url,{write:true,run:(db,req,_,actor,now)=>{query(req,[]);const b=object(req.body,['plan','confirm']);if(b.confirm!==true)fail('Conferma esplicita obbligatoria.');return fn(db,b.plan,now,actor);}});
 }
 for(const action of ['preview','commit']){
  route('post','/exchange/'+action,{write:action==='commit',prepare:async req=>{
   query(req,[]);const b=object(req.body,['format','data','reason',...(action==='commit'?['approval','confirm']:[])]);
   if(action==='commit'&&(b.confirm!==true||!/^[a-f0-9]{64}$/.test(b.approval??'')))fail('Conferma esplicita obbligatoria.');
   return exchange.decode(b.format,b.data);
  },run:(db,req,file,actor,now)=>{
   const meta={actor,reason:req.body.reason};return action==='preview'?exchange.preview(db,file,meta,now):exchange.commit(db,file,meta,req.body.approval,now);
  }});
 }
 router.use((req,res)=>res.status(404).json({errore:'Funzione v3 non disponibile.'}));
 router.use((err,req,res,next)=>{if(res.headersSent)return next(err);res.status(err.status===413?413:err.status===415?415:400).json({errore:'Corpo richiesta non valido o troppo grande.'});});
 return router;
}
// Caller owns a read transaction; a single replay serves the event overview.
function eventsOverview(db){
 const c=accounting.context(db),r=require('./custody-ledger').replayCustody(c.instruments,c.entries,c);
 return {status:'staging',schema:3,revision:c.revision,transfers:c.entries.filter(e=>e.transfer?.out.id===e.movement.id).map(e=>e.transfer),events:c.entries.filter(e=>e.corporate?.legs[0].id===e.movement.id).map(e=>e.corporate),mergers:c.entries.filter(e=>e.merger?.legs[0].outId===e.movement.id&&!e.merger.eventKind).map(e=>e.merger),identityRecords:c.identityEvents,identitySuccessions:c.entries.filter(e=>e.merger?.legs[0].outId===e.movement.id&&e.merger.eventKind==='identity_successor').map(e=>e.merger),spinoffs:c.entries.filter(e=>e.spinoff?.legs[0].outId===e.movement.id).map(e=>e.spinoff),capitalReturns:c.entries.filter(e=>e.capital?.legs[0].id===e.movement.id).map(e=>e.capital),rightsEvents:c.rightsEvents,fractions:c.entries.filter(e=>e.fraction?.legs[0].id===e.movement.id).map(e=>e.fraction),cashMergers:c.entries.filter(e=>e.boot?.legs[0].outId===e.movement.id).map(e=>e.boot),instruments:c.instruments.map(i=>({id:i.id,ticker:i.ticker,name:i.name,quotation:i.quotation,structure:i.structure,currency:i.currency,instrumentType:i.instrument_type,maturityDate:i.maturity_date})),versions:versions.diagnostics(db),positions:r.positions,transit:r.transit,certified:false,productionReady:false};
}
module.exports={createRouter,stagedPath,openStage,eventsOverview};
