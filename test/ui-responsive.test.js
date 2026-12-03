'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
const browser=process.env.CHROME_BIN||['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(f=>fs.existsSync(f));
if(!browser)throw Error('CHROME_BIN_REQUIRED');
const data={kpi:{patrimonio:125000.12,varGiorno:100,incassoNetto:124000,guadagnoTot:5000,pl:3000,plp:.04,tasseTot:1000,tasseRisparmiate:10,premi:0,zainetto:100,bollo:250,speseAnno:22,ter:50},
 classi:{A:{nome:'A — Azionario',valore:85000,peso:.68,target:.7},O:{nome:'O — Obbligazionario',valore:40000,peso:.32,target:.3}},
 posizioni:[{tk:'TEST',nome:'Strumento sintetico con denominazione lunga per verificare la leggibilità',peso:.68,mkt:85000.12,pl:3000,plp:.04,cls:'A',fonte:'Test'}],
 incassi:[{data:'2027-01-15',evento:'Cedola',tk:'TEST',lordo:100,netto:87.5}],movimenti:[],report:[],chiusi:[],zainetto:[],strumenti:[{tk:'TEST',nome:'Strumento sintetico',posseduto:true}],tipi:['Azione'],nomi:{TEST:'Strumento sintetico'},aggiornato:'2026-11-30T12:00:00Z',origine:'Fixture di test'};
const summary={status:'ready',asOf:'2026-11-30',total:'125430.50',totalStatus:'provisional',securities:{value:'110000',partial:'110000',covered:1,total:1,status:'verified',cost:'100000'},liquidity:{value:'15430.50',status:'provisional',accounts:[{name:'Conto sintetico',currency:'EUR',value:'15430.50',date:'2026-11-30',status:'provisional'}]},positions:[{id:1,ticker:'TEST',name:'Strumento sintetico con denominazione lunga',value:'110000',cost:'100000',unrealized:'10000',proceedsGross:'100',proceedsNet:'75',status:'verified',priceDate:'2026-11-30',priceAt:'2026-11-30T18:35:00Z',priceStatus:'verified',source:'AUTHORIZED_HISTORY'}],allocation:[{key:'A',name:'Azionario',weight:'1',value:'110000'}],performance:{period:{start:'2025-01-01',end:'2026-11-30'},groups:{portfolio:{net:{xirr:{value:null,status:'unavailable'},twr:{value:null,status:'unavailable'}}},securities:{gross:{xirr:{value:'0.0425',status:'provisional'},twr:{value:null,status:'unavailable'}}}}},tax:{year:'2026',actual:'75',estimated:'75',ftt:'0',stamp:null,availableLosses:null,pending:1,reconcile:0},history:[],warnings:['Liquidità non riconciliata']};
const catalogue={status:'ready',asOf:'2026-11-30',classes:[{value:'A',label:'Azionario'}],types:['ETF','Titolo di Stato'],structures:['Fisso','Step-up'],items:[{id:1,fields:{ticker:'TEST',name:'Titolo sintetico',isin_held:'IE00B4L5Y983',instrument_type:'ETF',asset_class:'A',quotation:'Unità',currency:'EUR'},plans:[],locked:true,revision:'rev1',position:{quantity:'2',cost:'100',value:'110',status:'verified',price:'55',priceDate:'2026-11-30'}},{id:2,fields:{ticker:'BOND',name:'Titolo obbligazionario sintetico',isin_held:'IT0005532723',instrument_type:'Titolo di Stato',asset_class:'O',quotation:'% nominale',currency:'EUR',structure:'Fisso',coupon_rate:'0.03',coupons_per_year:2,accrual_start:'2023-03-14',maturity_date:'2028-03-14'},plans:[],locked:false,revision:'rev2',position:null}]};
let rejectSave=false;
const {DatabaseSync}=require('node:sqlite'),register=require('../lib/movement-register');
const movementDb=new DatabaseSync(':memory:');
for(const f of ['001_initial.sql','002_market_data.sql'])movementDb.exec(fs.readFileSync(path.join(root,'db/migrations',f),'utf8'));
movementDb.exec("INSERT INTO instruments(id,ticker,name,instrument_type,quotation,currency) VALUES(1,'TEST','Titolo sintetico','ETF','Unità','EUR')");
register.save(movementDb,{fields:{operation_date:'2026-01-05',instrument_id:1,operation:'Acquisto',quantity:'10',price:'100',commission_eur:'0',tobin_eur:'0',actual_tax_eur:'0'}},'2026-12-01T10:00:00Z');
const cash=require('../lib/liquidity');
const cashNow='2026-12-01T10:00:00Z';
cash.save(movementDb,{action:'account',name:'Conto A',openingBalance:'1000',openingDate:'2026-04-01'},cashNow);
cash.save(movementDb,{action:'account',name:'Conto B',openingBalance:'100',openingDate:'2026-04-01'},cashNow);
const calendar=require('../lib/financial-calendar');
const calNow='2026-12-01T10:00:00Z';
movementDb.exec("INSERT INTO calendar_events(instrument_id,payment_date,event_type,source,notes) VALUES(1,'2027-01-15','Dividendo','Excel forecast','Previsione sintetica')");
const simulation=require('../lib/portfolio-simulation');
const fiscal=require('../lib/fiscal-register');
const historical=require('../lib/portfolio-history');
const settings=require('../lib/management-settings');
const exchange=require('../lib/portfolio-exchange');
const quality=require('../lib/data-quality');
const files={'/':'private/app.html','/accesso':'public/login.html','/app.css':'private/app.css','/app.js':'private/app.js','/login.css':'public/login.css','/ui-tokens.css':'public/ui-tokens.css','/ui-icons.svg':'public/ui-icons.svg','/theme-init.js':'public/theme-init.js','/ui-feedback.js':'public/ui-feedback.js','/ui-controls.js':'public/ui-controls.js'};
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml'};
const stageDb=new DatabaseSync(':memory:');
for(const f of ['001_initial.sql','002_market_data.sql','003_custody.sql'])stageDb.exec(fs.readFileSync(path.join(root,'db/migrations',f),'utf8'));
stageDb.exec("INSERT INTO instruments(id,ticker,name,instrument_type,quotation,currency) VALUES(1,'V3TEST','Strumento sintetico v3','ETF','Unità','EUR'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'Conto A','EUR','1000','2025-12-31'); INSERT INTO movements(id,operation_date,sequence_no,settlement_date,instrument_id,account_id,operation,quantity,price,commission_eur,tobin_eur,actual_tax_eur) VALUES(1,'2026-01-05',1,'2026-01-07',1,1,'Acquisto','2','100','0','0','0'),(2,'2026-01-06',1,'2026-01-08',1,1,'Acquisto','1','100','0','0','0')");
const stageReg=require('../lib/custody-register'),stageSummary=require('../lib/custody-summary'),stageQuality=require('../lib/data-quality');
const stageNow='2026-12-01T10:00:00Z';let failStage=false,stageWrites=0,legacyCallsInStage=0;
let loseMovementReply=false,movementCommitRequests=0,lostMovementCommit=null;
let holdCashReply=false,releaseCashReply=null,cashCommitRequests=0,stageStatusReads=0;
Object.assign(files,{'/v3':'private/v3.html','/v3.js':'private/v3.js','/v3.css':'private/v3.css','/v3-operations.js':'private/v3-operations.js','/v3-analysis.js':'private/v3-analysis.js','/v3-settings.js':'private/v3-settings.js','/v3-events.js':'private/v3-events.js'});
let fail=false,pilotUI=false;const ownerActor='passkey:'+'a'.repeat(64),otherActor='passkey:'+'b'.repeat(64);let pilotDevices=[{name:'Telefono sintetico',actor:ownerActor},{name:'Computer sintetico',actor:otherActor}];
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1').pathname;
 res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
 if(req.headers.referer?.includes('/v3')&&url.startsWith('/api/')&&!url.startsWith('/api/v3/'))legacyCallsInStage++;
 if(url.startsWith('/api/v3/')){
  res.setHeader('Content-Type','application/json');const endpoint=url.slice(7);
  const respond=fn=>{try{const result=fn();
   if(endpoint==='/movements/commit'&&loseMovementReply&&result?.ok===true){
    // Commit already succeeded; simulate a lost acknowledgement.
    loseMovementReply=false;res.destroy();return;
   }
   if(endpoint==='/liquidity/commit'&&holdCashReply&&result?.ok===true){
    holdCashReply=false;
    releaseCashReply=()=>{releaseCashReply=null;res.end(JSON.stringify(result));};
    return;
   }
   res.end(JSON.stringify(result));
  }catch(e){res.statusCode=e.status??503;res.end(JSON.stringify({errore:e.message}));}};
  if(failStage){res.statusCode=503;return res.end('{"errore":"Archivio v3 non disponibile"}');}
  if(endpoint==='/status'){stageStatusReads++;return respond(()=>({schema:3,status:'staging',productionReady:false,...(pilotUI?{capabilities:{hostedPilot:true},market:{status:'ok',at:stageNow},archiveCapacity:{status:'near_limit',bytes:28*1048576,limit:32*1048576,remaining:4*1048576},fiscalValidity:{status:'expiring',through:'2026-12-31'}}:{})}));}
  if(pilotUI&&endpoint==='/devices')return respond(()=>({devices:pilotDevices,current:ownerActor}));
  if(pilotUI&&endpoint==='/devices/invite'&&req.method==='POST')return respond(()=>({code:'SYNTH123',expiresMinutes:10}));
  if(pilotUI&&endpoint==='/devices/revoke'&&req.method==='POST'){let raw='';req.on('data',x=>raw+=x);req.on('end',()=>respond(()=>{const b=JSON.parse(raw);assert.equal(b.actor,otherActor);assert.equal(b.confirm,true);pilotDevices=pilotDevices.filter(d=>d.actor!==otherActor);return {ok:true};}));return;}
  if(endpoint==='/custody')return respond(()=>stageReg.inventory(stageDb));
  if(endpoint==='/summary')return respond(()=>stageSummary.summary(stageDb,{now:stageNow}));
  if(endpoint==='/quality')return respond(()=>stageQuality.inspectCustody(stageDb,{now:stageNow}));
  const account=require('../lib/custody-accounting'),cashV3=require('../lib/custody-cash'),cat=require('../lib/instrument-catalogue'),simV3=require('../lib/portfolio-simulation');
  const stageVersions=require('../lib/instrument-versions'),stageSecurity=require('../lib/custody-security-transfer'),stageCorporate=require('../lib/custody-corporate'),stageMerger=require('../lib/custody-merger-preview'),stageSpin=require('../lib/custody-spinoff-preview'),stageCapital=require('../lib/custody-capital-preview'),stageRights=require('../lib/custody-rights-preview'),stageFraction=require('../lib/custody-fraction-preview'),stageBoot=require('../lib/custody-merger-cash-preview'),stageIdentity=require('../lib/custody-identity'),stageTransferLifecycle=require('../lib/custody-transfer-lifecycle');
  if(req.method==='GET'&&endpoint==='/events')return respond(()=>{stageDb.exec('BEGIN');try{const r=require('../lib/custody-api').eventsOverview(stageDb);stageDb.exec('COMMIT');return r;}catch(e){stageDb.exec('ROLLBACK');throw e;}});
  if(req.method==='GET'&&endpoint==='/event-impact')return respond(()=>{const q=Object.fromEntries(new URL(req.url,'http://127.0.0.1').searchParams);return require('../lib/custody-event-impact').preview(stageDb,{revision:q.revision,movementId:Number(q.movementId)});});
  if(req.method==='GET'&&endpoint==='/event-counterfactual')return respond(()=>{const q=Object.fromEntries(new URL(req.url,'http://127.0.0.1').searchParams);return require('../lib/custody-event-impact').simulate(stageDb,{revision:q.revision,movementId:Number(q.movementId)},stageNow);});
  if(req.method==='GET'&&endpoint==='/versions')return respond(()=>{const q=Object.fromEntries(new URL(req.url,'http://127.0.0.1').searchParams);return stageVersions.list(stageDb,Number(q.instrumentId),{asOf:q.asOf??'2026-12-01',...(q.recordedThrough!=null?{recordedThrough:Number(q.recordedThrough)}:{})});});
  if(req.method==='POST'&&/^\/(security-transfers|corporate|mergers|spinoffs|capital-returns|rights|fractions|merger-cash|identity-records|transfer-lifecycle|transfer-divergence|versions|version-activation)\/(preview|commit)$/.test(endpoint)){
   let raw='';req.on('data',c=>raw+=c);req.on('end',()=>respond(()=>{const b=JSON.parse(raw),plan={...b.plan,actor:'passkey:'+'a'.repeat(64)},engine=endpoint.startsWith('/security-transfers')?stageSecurity:endpoint.startsWith('/corporate')?stageCorporate:endpoint.startsWith('/mergers')?stageMerger:endpoint.startsWith('/spinoffs')?stageSpin:endpoint.startsWith('/capital-returns')?stageCapital:endpoint.startsWith('/rights')?stageRights:endpoint.startsWith('/fractions')?stageFraction:endpoint.startsWith('/merger-cash')?stageBoot:endpoint.startsWith('/identity-records')?stageIdentity:endpoint.startsWith('/transfer-lifecycle')?stageTransferLifecycle:endpoint.startsWith('/transfer-divergence')?{preview:stageTransferLifecycle.reviewDivergence}:endpoint.startsWith('/version-activation')?{preview:stageVersions.previewActivation,commit:stageVersions.activate}:stageVersions;if(endpoint.endsWith('preview'))return engine.preview(stageDb,plan,stageNow);if(b.confirm!==true)throw Error('Conferma obbligatoria');return engine.commit(stageDb,plan,b.approval,stageNow);}));return;
  }
  const stageSettings=require('../lib/management-settings'),stageExchange=require('../lib/custody-exchange');
  if(req.method==='GET'&&endpoint==='/settings')return respond(()=>stageSettings.list(stageDb,{now:stageNow}));
  if(req.method==='GET'&&endpoint==='/exchange')return respond(()=>stageExchange.info(stageDb));
  if(req.method==='POST'&&['/settings','/exchange/preview','/exchange/commit'].includes(endpoint)){
   let raw='';req.on('data',c=>raw+=c);req.on('end',async()=>{try{const b=JSON.parse(raw),actor='passkey:'+'a'.repeat(64);if(endpoint==='/settings'){if(b.confirm!==true)throw Error('Conferma obbligatoria');return res.end(JSON.stringify(stageSettings.save(stageDb,b.plan,stageNow,actor)));}
    const file=await stageExchange.decode(b.format,b.data),meta={actor,reason:b.reason};if(endpoint.endsWith('commit')&&b.confirm!==true)throw Error('Conferma obbligatoria');
    res.end(JSON.stringify(endpoint.endsWith('preview')?stageExchange.preview(stageDb,file,meta,stageNow):stageExchange.commit(stageDb,file,meta,b.approval,stageNow)));
   }catch(e){res.statusCode=e.status??503;res.end(JSON.stringify({errore:e.message}));}});return;
  }
  const stageFiscal=require('../lib/custody-fiscal'),stageCalendar=require('../lib/custody-calendar'),stageHistory=require('../lib/portfolio-history');
  if(req.method==='GET'&&['/fiscal','/calendar','/portfolio-history'].includes(endpoint)){
   const q=Object.fromEntries(new URL(req.url,'http://127.0.0.1').searchParams);
   return respond(()=>endpoint==='/fiscal'?stageFiscal.list(stageDb,{now:stageNow,...q}):endpoint==='/calendar'?stageCalendar.list(stageDb,{now:stageNow,...q}):stageHistory.reportCustody(stageDb,{now:stageNow,...q}));
  }
  if(req.method==='POST'&&['/fiscal','/fiscal/transfer','/calendar'].includes(endpoint)){
   let raw='';req.on('data',c=>raw+=c);req.on('end',()=>respond(()=>{const b={...JSON.parse(raw),actor:'passkey:'+'a'.repeat(64)};return endpoint==='/fiscal'?stageFiscal.save(stageDb,b,stageNow):endpoint==='/fiscal/transfer'?stageFiscal.transfer(stageDb,b,stageNow):stageCalendar.save(stageDb,b,stageNow);}));return;
  }
  if(req.method==='GET'){
   if(endpoint==='/instruments')return respond(()=>cat.listCustody(stageDb,{now:stageNow}));
   if(endpoint==='/movements')return respond(()=>account.list(stageDb,{now:stageNow}));
   if(endpoint==='/liquidity')return respond(()=>cashV3.list(stageDb,{now:stageNow}));
   if(endpoint==='/simulation')return respond(()=>simV3.listCustody(stageDb,{now:stageNow}));
  }
  if(req.method==='POST'&&['/instruments','/simulation','/movements/preview','/movements/commit','/liquidity/preview','/liquidity/commit'].includes(endpoint)){
   let raw='';req.on('data',c=>raw+=c);req.on('end',()=>respond(()=>{const b=JSON.parse(raw),actor='passkey:'+'a'.repeat(64);
    if(endpoint==='/instruments'){if(b.confirm!==true)throw Error('Conferma obbligatoria');return cat.save(stageDb,b.plan,stageNow,actor);}
    if(endpoint==='/simulation')return simV3.simulateCustody(stageDb,b,{now:stageNow});
    const engine=endpoint.startsWith('/movements')?account:cashV3,plan={...b.plan,actor};
    if(endpoint.endsWith('preview'))return engine.preview(stageDb,plan,stageNow);
    if(b.confirm!==true)throw Error('Conferma obbligatoria');
    if(endpoint==='/movements/commit'){movementCommitRequests++;if(loseMovementReply)lostMovementCommit={plan,approval:b.approval};}
    if(endpoint==='/liquidity/commit')cashCommitRequests++;
    return engine.commit(stageDb,plan,b.approval,stageNow);
   }));return;
  }
  if(['/custody/preview','/custody/commit'].includes(endpoint)){
   let raw='';req.on('data',c=>raw+=c);req.on('end',()=>respond(()=>{const b=JSON.parse(raw),plan={...b.plan,actor:'passkey:'+'a'.repeat(64)};if(endpoint.endsWith('preview'))return stageReg.preview(stageDb,plan,stageNow);if(b.confirm!==true)throw Error('Conferma obbligatoria');const r=stageReg.commit(stageDb,plan,b.approval,stageNow);stageWrites++;return r;}));return;
  }
  res.statusCode=404;return res.end('{"errore":"Rotta non disponibile"}');
 }
 if(url==='/api/quality'){res.setHeader('Content-Type','application/json');if(fail){res.statusCode=503;return res.end('{"errore":"Diagnostica non disponibile"}');}return res.end(JSON.stringify(quality.inspect(movementDb,{now:calNow})));}
 if(url==='/api/exchange'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(exchange.info(movementDb)));}
 if(url==='/api/exchange/preview'||url==='/api/exchange/commit'){res.setHeader('Content-Type','application/json');let raw='';req.on('data',c=>raw+=c);req.on('end',async()=>{try{const b=JSON.parse(raw),file=await exchange.decode(b.format,b.data);if(url.endsWith('/commit')&&b.confirm!==true)throw Error('Conferma obbligatoria');res.end(JSON.stringify(url.endsWith('/preview')?exchange.plan(movementDb,file,calNow):exchange.commit(movementDb,file,b.revision,calNow)));}catch(e){res.statusCode=e.status??503;res.end(JSON.stringify({errore:e.message}));}});return;}
 if(url==='/api/settings'){res.setHeader('Content-Type','application/json');if(req.method==='POST'){let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{try{res.end(JSON.stringify(settings.save(movementDb,JSON.parse(raw),calNow)));}catch(e){res.statusCode=e.status??503;res.end(JSON.stringify({errore:e.message}));}});return;}return res.end(JSON.stringify(settings.list(movementDb,{now:calNow})));}
 if(url==='/api/portfolio-history'){res.setHeader('Content-Type','application/json');const q=new URL(req.url,'http://127.0.0.1').searchParams;try{return res.end(JSON.stringify(historical.report(movementDb,{now:calNow,from:q.get('from'),to:q.get('to'),scope:q.get('scope')??'securities',frequency:q.get('frequency')??'monthly',reference:q.get('reference')})));}catch(e){res.statusCode=e.status??503;return res.end(JSON.stringify({errore:e.message}));}}
 if(url==='/api/fiscal'){res.setHeader('Content-Type','application/json');if(req.method==='POST'){let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{try{res.end(JSON.stringify(fiscal.save(movementDb,JSON.parse(raw),calNow)));}catch(e){res.statusCode=e.status??503;res.end(JSON.stringify({errore:e.message}));}});return;}return res.end(JSON.stringify(fiscal.dashboard(movementDb,{now:calNow})));}
 if(url==='/api/simulation'){res.setHeader('Content-Type','application/json');if(req.method==='POST'){let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{try{res.end(JSON.stringify(simulation.simulate(movementDb,JSON.parse(raw),{now:calNow})));}catch(e){res.statusCode=e.status??503;res.end(JSON.stringify({errore:e.message}));}});return;}return res.end(JSON.stringify(simulation.list(movementDb,{now:calNow})));}
 if(url==='/api/calendar'){res.setHeader('Content-Type','application/json');if(req.method==='POST'){let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{try{res.end(JSON.stringify(calendar.save(movementDb,JSON.parse(raw),calNow)));}catch(e){res.statusCode=e.status??503;res.end(JSON.stringify({errore:e.message}));}});return;}const q=new URL(req.url,'http://127.0.0.1').searchParams;try{return res.end(JSON.stringify(calendar.list(movementDb,{now:calNow,from:q.get('from'),to:q.get('to')})));}catch(e){res.statusCode=e.status??503;return res.end(JSON.stringify({errore:e.message}));}}
 if(url==='/api/liquidity'){res.setHeader('Content-Type','application/json');if(req.method==='POST'){let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{try{res.end(JSON.stringify(cash.save(movementDb,JSON.parse(raw),cashNow)));}catch(e){res.statusCode=e.status??503;res.end(JSON.stringify({errore:e.message}));}});return;}return res.end(JSON.stringify(cash.list(movementDb,{now:cashNow})));}
 if(url==='/api/movements'){res.setHeader('Content-Type','application/json');if(req.method==='POST'){let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{try{res.end(JSON.stringify(register.save(movementDb,JSON.parse(raw),'2026-12-01T10:00:00Z')));}catch(e){res.statusCode=e.status??503;res.end(JSON.stringify({errore:e.message}));}});return;}return res.end(JSON.stringify(register.list(movementDb)));}
 if(url==='/api/instruments'){res.setHeader('Content-Type','application/json');if(req.method==='POST'){let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{const b=JSON.parse(raw);setTimeout(()=>{if(rejectSave){res.statusCode=409;res.end(JSON.stringify({errore:'Anagrafica aggiornata altrove.'}));return;}if(b.id===1&&b.fields.name&&Object.keys(b.fields).length===1){catalogue.items[0].fields.name=b.fields.name;res.end(JSON.stringify({ok:true,id:1,storage:'sqlite_local'}));}else{res.statusCode=400;res.end(JSON.stringify({errore:'Richiesta non valida.'}));}},350);});return;}return res.end(JSON.stringify(catalogue));}
 if(url==='/api/summary'){res.setHeader('Content-Type','application/json');return setTimeout(()=>{if(fail){res.statusCode=503;res.end('{"errore":"Test indisponibile"}');}else res.end(JSON.stringify(summary));},700);}
 if(url==='/api/data'||url==='/api/devices'){res.setHeader('Content-Type','application/json');return setTimeout(()=>{if(fail&&url==='/api/data'){res.statusCode=503;res.end('{"errore":"Test indisponibile"}');}else res.end(JSON.stringify(url==='/api/data'?data:{dispositivi:[]}));},url==='/api/data'?700:0);}
 if(url==='/login.js'||url==='/webauthn.js'){res.setHeader('Content-Type','application/javascript');return res.end('');}
 if(!files[url]){res.statusCode=404;return res.end();}
 res.setHeader('Content-Type',mime[path.extname(files[url])]);res.end(fs.readFileSync(path.join(root,files[url])));
});
async function until(fn,ms=12000){const end=Date.now()+ms;while(Date.now()<end){const v=await fn();if(v)return v;await wait(100);}throw Error('TIMEOUT');}
async function run(){
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port,profile=fs.mkdtempSync(path.join(os.tmpdir(),'portfolio-ui-'));
 let chrome,chromeLog='';
 function launch(){chromeLog='';const p=spawn(browser,['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});p.stderr.on('data',b=>{chromeLog=(chromeLog+b.toString()).slice(-4000);});return p;}
 let ws,serial=0;const pending=new Map(),errors=[];
 try{
  let port;
  for(let attempt=0;attempt<2&&!port;attempt++){
   chrome=launch();
   try{port=await until(()=>{if(chrome.exitCode!=null)throw Error('CHROME_EXIT_'+chrome.exitCode);try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]}catch{return null}},30000);}
   catch(e){console.error('Chrome startup attempt '+(attempt+1)+': '+e.message+'\n'+chromeLog);chrome.kill('SIGKILL');await wait(700);fs.rmSync(path.join(profile,'DevToolsActivePort'),{force:true});if(attempt===1)throw e;}
  }
  const tab=await until(async()=>{try{return (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page')}catch{return null}});
  ws=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(p)m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
  const ev=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;};
  await send('Runtime.enable');await send('Page.enable');
  for(const [w,h] of [[320,640],[390,844],[768,1024],[1024,768],[1440,900]]){
   await send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false});
   await send('Page.navigate',{url:base+'/'});await until(()=>ev('!!document.querySelector(".hero")'));
   for(const theme of ['light','dark']){
    await ev('document.documentElement.dataset.theme='+JSON.stringify(theme));
    for(const route of ['','#/movimenti','#/liquidita','#/calendario','#/simula','#/fisco','#/strumenti','#/storico','#/impostazioni','#/scambio','#/qualita']){
     await ev('location.hash='+JSON.stringify(route));await until(()=>ev('document.getElementById("app").dataset.view==='+JSON.stringify(route?route.slice(2):'home')+'&&!document.querySelector("#app .skeleton")'+(route==='#/strumenti'?'&&!!document.querySelector("#catalogue-search")':route==='#/liquidita'?'&&!!document.querySelector("#cash-filter")':route==='#/movimenti'?'&&!!document.querySelector("#movement-filters")':route==='#/calendario'?'&&!!document.querySelector("#calendar-filters")':route==='#/simula'?'&&!!document.querySelector("#simulation-form")':route==='#/fisco'?'&&!!document.querySelector("#fiscal-filters")':route==='#/storico'?'&&!!document.querySelector("#history-filters")':route==='#/impostazioni'?'&&!!document.querySelector("#settings-allocation-form")':route==='#/scambio'?'&&!!document.querySelector("#exchange-file-form")':route==='#/qualita'?'&&!!document.querySelector("#quality-filters")':'')));
     const m=await ev('({overflow:document.documentElement.scrollWidth>innerWidth+1,visible:[...document.querySelectorAll(".tabs")].filter(x=>getComputedStyle(x).display!=="none").length,theme:document.documentElement.dataset.theme})');
     assert.equal(m.overflow,false,w+' '+theme+' '+route);assert.equal(m.visible,1);assert.equal(m.theme,theme);
    }
   }
   console.log('PASS: '+w+'x'+h+' eleven views, light/dark, no horizontal overflow');
  }
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await ev('location.hash="#/"');await until(()=>ev('document.getElementById("app").dataset.view==="home"&&!!document.querySelector(".summary-rates")&&!matchMedia("(min-width:600px)").matches&&getComputedStyle(document.querySelector(".nav-more")).display!=="none"'));
  await ev('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await ev('document.querySelector(".nav-more summary").click()');await until(()=>ev('document.querySelector(".nav-more").open'));
  await ev('document.querySelector(".more-menu [data-tab=fisco]").click()');await until(()=>ev('document.getElementById("app").dataset.view==="fisco"'));
  assert.equal(await ev('document.querySelector(".nav-more").open'),false);
  await ev('location.hash="#/"');await until(()=>ev('!!document.querySelector(".hero")'));
  assert.equal(await ev('dt("2026-11-30")==="30/11/2026" && tm("2026-11-30T18:35:00Z")==="19:35" && tm("2026-07-01T18:35:00Z")==="20:35" && summaryDecimal("125430.50")==="125.430,50 €"'),true);
  await ev('document.querySelector("[data-act=summaryscope]").nextElementSibling.click()');
  assert.equal(await ev('document.querySelector(".control-popup").open'),true);
  await ev('[...document.querySelectorAll(".control-option")].find(b=>b.textContent==="Investimenti").click()');
  assert.equal(await ev('document.querySelector("[data-act=summaryscope]").value'),"securities");
  await ev('const wrap=document.createElement("div");wrap.id="picker-test";wrap.innerHTML=\'<input data-picker="date" value="2026-11-30"><input data-picker="time" value="18:35">\';document.getElementById("app").append(wrap);PortfolioControls.mount(wrap)');
  assert.equal(await ev('document.querySelector("#picker-test input").value'),"30/11/2026");
  await ev('document.querySelector("#picker-test .control-icon").click()');assert.equal(await ev('document.querySelector(".control-popup").open'),true);
  await ev('document.querySelector(".control-popup [aria-label=\\\"15/11/2026\\\"]").click()');
  assert.equal(await ev('document.querySelector("#picker-test input").value'),"15/11/2026");
  await ev('document.querySelectorAll("#picker-test .control-icon")[1].click()');
  await ev('[...document.querySelectorAll(".control-times")][0].children[23].click();[...document.querySelectorAll(".control-times")][1].children[59].click();document.querySelector(".control-apply").click()');
  assert.equal(await ev('document.querySelectorAll("#picker-test input")[1].value'),"23:59");
  assert.equal(await ev('PortfolioControls.isoDate("31/02/2026")'),"");
  await ev('document.getElementById("picker-test").remove()');
  console.log('PASS: custom dropdown, Italian calendar and 24-hour selector');
  await ev('document.querySelector("[data-act=summarymode][data-k=gross]").click()');
  assert.equal(await ev('document.querySelector(".summary-rates").textContent.includes("4,25%")'),true);
  await ev('document.querySelector(".summary-position summary").click()');assert.equal(await ev('document.querySelector(".summary-position").open'),true);
  await ev('document.querySelector("[data-act=reload]").click()');
  assert.equal(await ev('document.querySelector("[data-act=reload]").disabled && !document.getElementById("ui-progress").hidden'),true);
  await until(()=>ev('!document.getElementById("ui-notice").hidden && document.getElementById("ui-notice").textContent.includes("Sintesi aggiornata")'));
  fail=true;await ev('document.querySelector("[data-act=reload]").click()');
  await until(()=>ev('!document.getElementById("ui-error").hidden && !!document.querySelector(".hero")'));
  assert.equal(await ev('document.getElementById("ui-progress").hidden && !document.querySelector("[data-act=reload]").disabled'),true);
  console.log('PASS: mobile menu, busy spinner, confirmed success, error retains existing data and re-enables button');
  fail=false;
  await ev('location.hash="#/strumenti"');await until(()=>ev('!!document.querySelector("#catalogue-search")'));
  await ev('document.querySelector("#catalogue-search").value="bond";document.querySelector("#catalogue-search").dispatchEvent(new Event("input",{bubbles:true}))');
  assert.equal(await ev('document.querySelectorAll(".catalogue-row").length'),1);
  await ev('document.querySelector(".catalogue-row").click()');await until(()=>ev('document.querySelector("h1.page")?.textContent==="BOND"'));
  assert.equal(await ev('document.getElementById("app").textContent.includes("14/03/2028")'),true);
  await ev('location.hash="#/strumenti/2/modifica"');await until(()=>ev('!!document.querySelector("#catalogue-form")'));
  await ev('document.querySelector("#catalogue-form details summary").click()');
  assert.equal(await ev('document.querySelector("[name=maturity_date]").value'),"14/03/2028");
  assert.equal(await ev('document.querySelector("[name=maturity_date]").type'),"text");
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  await ev('location.hash="#/strumenti/1/modifica"');await until(()=>ev('document.querySelector("#catalogue-form")?.elements.namedItem("ticker")==null&&!!document.querySelector("#catalogue-form")'));
  assert.equal(await ev('document.querySelector("#catalogue-form").elements.namedItem("name").value'),"Titolo sintetico");
   assert.equal(await ev('(()=>{const form=document.querySelector("#catalogue-form");form.elements.namedItem("name").value="Nome corretto";const submit=form.querySelector("[type=submit]");form.requestSubmit();return submit.disabled})()'),true);
  await until(()=>ev('location.hash==="#/strumenti/1"&&document.getElementById("app").textContent.includes("Nome corretto")'));
  assert.equal(await ev('document.getElementById("ui-notice").textContent.includes("salvata nel database locale")'),true);
  rejectSave=true;await ev('location.hash="#/strumenti/1/modifica"');await until(()=>ev('!!document.querySelector("#catalogue-form")'));
  await ev('document.querySelector("#catalogue-form").elements.namedItem("name").value="Non salvato";document.querySelector("#catalogue-form").requestSubmit()');
  await until(()=>ev('document.getElementById("ui-error").textContent.includes("aggiornata altrove")'));
  assert.equal(await ev('document.querySelector("#catalogue-form").elements.namedItem("name").value'),"Non salvato");
  console.log('PASS: catalogue search, detail, custom date field, local-save confirmation and conflict preserves input');
  await ev('location.hash="#/movimenti"');await until(()=>ev('!!document.querySelector("#movement-filters")'));
  await ev('location.hash="#/movimenti/nuovo"');await until(()=>ev('!!document.querySelector("#movement-form")'));
  await ev('(()=>{const f=document.querySelector("#movement-form");f.elements.operation.value="Vendita";f.elements.operation.dispatchEvent(new Event("change",{bubbles:true}));f.elements.instrument_id.value="1";f.elements.instrument_id.dispatchEvent(new Event("change",{bubbles:true}));f.elements.operation_date.value="05/03/2026";f.elements.quantity.value="11";f.elements.price.value="110,50";f.elements.commission_eur.value="0";f.elements.tobin_eur.value="0";f.requestSubmit()})()');
  await until(()=>ev('document.getElementById("ui-error").textContent.includes("Quantità superiore")'));
  assert.equal(await ev('document.querySelector("#movement-form").elements.quantity.value'),"11");
  await ev('(()=>{const f=document.querySelector("#movement-form");f.elements.quantity.value="2";f.requestSubmit()})()');
  await until(()=>ev('location.hash==="#/movimenti/2"&&document.querySelector("h1.page")?.textContent==="Vendita"'));
  assert.equal(await ev('document.getElementById("app").textContent.includes("05/03/2026")'),true);
  assert.equal(register.list(movementDb).items.length,2);
  await ev('location.hash="#/movimenti/2/modifica"');await until(()=>ev('!!document.querySelector("#movement-form")'));
  await ev('(()=>{const f=document.querySelector("#movement-form");f.elements.quantity.value="3";f.elements.reason.value="Rettifica test";f.requestSubmit()})()');
  await until(()=>ev('location.hash==="#/movimenti/2"&&document.querySelector("h1.page")?.textContent==="Vendita"'));
  assert.equal(register.list(movementDb).items[0].fields.quantity,"3");
  await ev('location.hash="#/movimenti"');await until(()=>ev('!!document.querySelector("#movement-filters")'));
  await ev('(()=>{const f=document.querySelector("#movement-filters");f.elements.operation.value="Vendita";f.requestSubmit()})()');
  assert.equal(await ev('document.querySelectorAll(".movement-row").length'),1);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: movement form, oversell rollback, Italian decimals/dates, save, correction and filters');
  await ev('location.hash="#/liquidita"');await until(()=>ev('!!document.querySelector("#cash-filter")'));
  assert.equal(await ev('document.querySelector(".hero .total").textContent.includes("1.100,00")'),true);
  await ev('location.hash="#/liquidita/conto/nuovo"');await until(()=>ev('!!document.querySelector("#cash-account-form")'));
  await ev('(()=>{const f=document.querySelector("#cash-account-form");f.elements.name.value="Conto C";f.elements.openingBalance.value="50,25";f.elements.openingDate.value="01/04/2026";f.requestSubmit()})()');
  await until(()=>ev('location.hash==="#/liquidita"&&document.querySelector(".hero .total")?.textContent.includes("1.150,25")'));
  await ev('location.hash="#/liquidita/movimento/nuovo"');await until(()=>ev('!!document.querySelector("#cash-event-form")'));
  await ev('document.querySelector("#cash-event-form [name=operation]").nextElementSibling.click()');
  await ev('[...document.querySelectorAll(".control-option")].find(b=>b.textContent==="Trasferimento interno").click()');
  assert.equal(await ev('!document.querySelector("[name=destinationId]").disabled && document.querySelector("[name=tax]").disabled'),true);
  await ev('(()=>{const f=document.querySelector("#cash-event-form");f.elements.accountId.value="1";f.elements.destinationId.value="1";f.elements.date.value="05/05/2026";f.elements.amount.value="100,50";f.requestSubmit()})()');
  await until(()=>ev('document.getElementById("ui-error").textContent.includes("identico")'));
  assert.equal(await ev('document.querySelector("#cash-event-form").elements.amount.value'),"100,50");
  await ev('(()=>{const f=document.querySelector("#cash-event-form");f.elements.destinationId.value="2";f.requestSubmit()})()');
  await until(()=>ev('location.hash==="#/liquidita"&&!!document.querySelector(".cash-event")'));
  assert.equal(cash.list(movementDb,{now:cashNow}).liquidity.value,'1150.25');
  const evId=cash.list(movementDb,{now:cashNow}).events.find(e=>e.operation==='Trasferimento interno').id;
  await ev('location.hash='+JSON.stringify('#/liquidita/movimento/'+evId));await until(()=>ev('!!document.querySelector("#cash-event-form")'));
  assert.equal(await ev('document.querySelector("#cash-event-form").elements.date.value'),"05/05/2026");
  assert.equal(await ev('document.querySelector("#cash-event-form").elements.date.type'),"text");
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  await ev('(()=>{const f=document.querySelector("#cash-event-form");f.elements.amount.value="75";f.elements.reason.value="Rettifica test";f.requestSubmit()})()');
  await until(()=>ev('location.hash==="#/liquidita"&&!!document.querySelector(".cash-event")'));
  assert.equal(cash.list(movementDb,{now:cashNow}).liquidity.value,'1150.25');
  assert.equal(cash.list(movementDb,{now:cashNow}).liquidity.accounts[0].value,'925');
  await ev('document.querySelector(".nav-more summary").click();document.querySelector(".more-menu [data-tab=liquidita]").click()');
  assert.equal(await ev('document.querySelector(".nav-more").open'),false);
  console.log('PASS: cash accounts, custom controls, invalid transfer retains inputs, atomic transfer and correction, mobile navigation');
  await ev('location.hash="#/calendario"');await until(()=>ev('!!document.querySelector("#calendar-filters")'));
  assert.equal(await ev('document.querySelectorAll(".cal-forecast").length'),1);
  const calBefore=JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all());
  await ev('location.hash="#/calendario/nuovo"');await until(()=>ev('!!document.querySelector("#calendar-event-form")'));
  assert.equal(await ev('document.querySelector("#calendar-event-form [name=date]").type'),"text");
  await ev('(()=>{const f=document.querySelector("#calendar-event-form");f.elements.instrumentId.value="1";f.elements.date.value="15/01/2027";f.elements.notes.value="Evento duplicato";f.requestSubmit()})()');
  await until(()=>ev('document.getElementById("ui-error").textContent.includes("già presente")'));
  assert.equal(await ev('document.querySelector("#calendar-event-form").elements.notes.value'),"Evento duplicato");
  await ev('(()=>{const f=document.querySelector("#calendar-event-form");f.elements.date.value="15/03/2027";f.elements.notes.value="Annuncio test";f.requestSubmit()})()');
  await until(()=>ev('location.hash==="#/calendario"&&document.querySelectorAll(".cal-forecast").length===2'));
  assert.equal(JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all()),calBefore);
  const calId=calendar.list(movementDb,{now:calNow}).forecasts.find(e=>e.manualId).manualId;
  await ev('location.hash='+JSON.stringify('#/calendario/'+calId));await until(()=>ev('!!document.querySelector("#calendar-event-form")'));
  assert.equal(await ev('document.querySelector("#calendar-event-form").elements.date.value'),"15/03/2027");
  await ev('(()=>{const f=document.querySelector("#calendar-event-form");f.elements.date.value="16/03/2027";f.elements.reason.value="Data aggiornata";f.requestSubmit()})()');
  await until(()=>ev('location.hash==="#/calendario"&&document.getElementById("app").textContent.includes("16/03/2027")'));
  await ev('(()=>{const f=document.querySelector("#calendar-filters");f.elements.from.value="01/03/2027";f.elements.to.value="31/03/2027";f.requestSubmit()})()');
  await until(()=>ev('document.querySelectorAll(".cal-forecast").length===1&&document.getElementById("app").textContent.includes("16/03/2027")'));
  assert.equal(JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all()),calBefore);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: calendar filters, Italian date, duplicate rejection, manual forecast and revision, no movement mutation');
  const simBefore=JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all());
  await ev('location.hash="#/simula/vendita/1"');await until(()=>ev('!!document.querySelector("#simulation-form")'));
  await ev('(()=>{const f=document.querySelector("#simulation-form");f.elements.quantity.value="100";f.elements.price.value="110,50";f.elements.commission.value="1";f.elements.tobin.value="0";f.requestSubmit()})()');
  await until(()=>ev('document.getElementById("ui-error").textContent.includes("Quantità superiore")'));
  assert.equal(await ev('document.querySelector("#simulation-form").elements.quantity.value'),"100");
  await ev('(()=>{const f=document.querySelector("#simulation-form");f.elements.quantity.value="1";f.elements.fiscalMode.value="amount";f.elements.fiscalMode.dispatchEvent(new Event("change",{bubbles:true}));f.elements.tax.value="0";f.elements.source.value="Ipotesi di test";f.requestSubmit()})()');
  await until(()=>ev('!!document.querySelector("[data-act=simulation-draft]")'));
  assert.equal(await ev('document.getElementById("simulation-output").textContent.includes("109,50")'),true);
  assert.equal(JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all()),simBefore);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  await ev('document.querySelector("[data-act=simulation-draft]").click()');
  await until(()=>ev('!!document.querySelector("#movement-form [name=confirmSimulation]")'));
  assert.equal(await ev('document.querySelector("#movement-form").elements.quantity.value'),"1");
  assert.equal(await ev('document.querySelector("#movement-form").elements.price.value'),"110,5");
  assert.equal(await ev('document.querySelector("#movement-form").elements.operation_date.value'),"");
  assert.equal(await ev('document.querySelector("#movement-form").elements.actual_tax_eur.value'),"");
  assert.equal(await ev('document.querySelector("#movement-form").elements.confirmSimulation.checked'),false);
  assert.equal(JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all()),simBefore);
  console.log('PASS: simulation oversell validation, decimal inputs, read-only scenario and explicit movement draft without taxes or dates');
  const fiscalBefore=JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all());
  await ev('location.hash="#/fisco/rapporto/1"');await until(()=>ev('!!document.querySelector("#fiscal-scope-form")'));
  await ev('(()=>{const f=document.querySelector("#fiscal-scope-form");f.elements.asOf.value="31/12/2025";f.elements.source.value="Certificazione sintetica";f.elements.year0.value="2020";f.elements.remaining0.value="25,50";f.elements.confirm.checked=true;f.requestSubmit()})()');
  await until(()=>ev('document.getElementById("ui-error").textContent.includes("Anno minusvalenze")'));
  assert.equal(await ev('document.querySelector("#fiscal-scope-form").elements.remaining0.value'),"25,50");
  await ev('(()=>{const f=document.querySelector("#fiscal-scope-form");f.elements.year0.value="2022";f.requestSubmit()})()');
  await until(()=>ev('location.hash==="#/fisco"&&!!document.querySelector("#fiscal-filters")'));
  assert.equal(fiscal.dashboard(movementDb,{now:calNow}).certificates[0].certificate.losses[0].remaining,'25.5');
  const saleId=register.list(movementDb).items.find(x=>x.fields.operation==='Vendita').id;
  await ev('location.hash='+JSON.stringify('#/fisco/evidenza/'+saleId));await until(()=>ev('!!document.querySelector("#fiscal-evidence-form")'));
  await ev('(()=>{const f=document.querySelector("#fiscal-evidence-form");f.elements.date.value="05/03/2026";f.elements.sequence.value="1";f.elements.capital.value="30";f.elements.whiteListShare.value="0";f.elements.source.value="Documento sintetico";f.elements.confirm.checked=true;f.requestSubmit()})()');
  await until(()=>ev('location.hash==="#/fisco"&&!!document.querySelector("#fiscal-filters")'));
  assert.equal(fiscal.dashboard(movementDb,{now:calNow}).rows.find(r=>r.movementId===saleId).estimated,'7.8');
  assert.equal(JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all()),fiscalBefore);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: fiscal filters, certificate, validation retains input, documentary basis, no movement mutation');
  const beforeHistory=JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all());
  await ev('location.hash="#/storico"');await until(()=>ev('!!document.querySelector("#history-filters")'));
  assert.equal(await ev('document.querySelector("#history-filters [name=from]").type'),"text");
  await ev('(()=>{const f=document.querySelector("#history-filters");f.elements.from.value="25/11/2026";f.elements.to.value="30/11/2026";f.elements.frequency.value="daily";f.requestSubmit()})()');
  await until(()=>ev('document.getElementById("app").textContent.includes("25/11/2026")&&document.querySelector("#history-filters").elements.from.value==="25/11/2026"'));
  await ev('document.querySelector("[data-act=history-mode][data-k=gross]").click()');
  assert.equal(await ev('document.querySelector("[data-act=history-mode][data-k=gross]").getAttribute("aria-pressed")'),"true");
  assert.equal(JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all()),beforeHistory);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: history Italian dates, per-period filters, gross/net switch and no movement mutation');
  const beforeSettings=JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all());
  await ev('location.hash="#/impostazioni"');await until(()=>ev('!!document.querySelector("#settings-allocation-form")'));
  await ev('(()=>{const f=document.querySelector("#settings-allocation-form");f.elements.weight0.value="90";f.elements.source.value="Politica test";f.elements.reason.value="Test";f.elements.confirm.checked=true;f.requestSubmit()})()');
  await until(()=>ev('document.getElementById("ui-error").textContent.includes("100%")'));
  assert.equal(await ev('document.querySelector("#settings-allocation-form").elements.weight0.value'),"90");
  await ev('(()=>{const f=document.querySelector("#settings-allocation-form");f.elements.weight0.value="100";f.requestSubmit()})()');
  await until(()=>ev('document.querySelector("#settings-allocation-form")?.elements.reason.value===""'));
  assert.equal(settings.list(movementDb,{now:calNow}).settings.allocation.active.policy.weights[0].weight,'1');
  await ev('(()=>{const f=document.querySelector("#settings-commission-form");f.elements.buy.value="1,50";f.elements.sell0.value="0";f.elements.source.value="Tariffa test";f.elements.reason.value="Test";f.elements.confirm.checked=true;f.requestSubmit()})()');
  await until(()=>ev('document.querySelector("#settings-commission-form")?.elements.reason.value===""'));
  assert.equal(settings.list(movementDb,{now:calNow}).settings.commission.active.policy.buy,'1.5');
  assert.equal(settings.list(movementDb,{now:calNow}).settings.commission.active.policy.overrides[0].sell,'0');
  await ev('(()=>{const f=document.querySelector("#device-settings-form");f.elements.theme.value="dark";f.elements.refresh.value="0";f.elements.mode.value="gross";f.elements.frequency.value="weekly";f.requestSubmit()})()');
  await until(()=>ev('document.documentElement.dataset.theme==="dark"&&JSON.parse(localStorage.getItem("portafoglio.display.v1")).refresh==="0"'));
  assert.equal(JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all()),beforeSettings);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: settings exact target validation, retained input, versioned commission, local display preferences, no movement mutation');
  const beforeImport=JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all());
  await ev('location.hash="#/scambio"');await until(()=>ev('!!document.querySelector("#exchange-file-form")'));
  const csv=(qty)=>exchange.columns.join(';')+'\n'+['01/12/2026','99','01/12/2026','TEST','','Acquisto',qty,'100,50','','','1','0','','0','','',''].join(';')+'\n';
  const selectFile=async content=>ev('(()=>{const dt=new DataTransfer();dt.items.add(new File(['+JSON.stringify(content)+'],"test.csv",{type:"text/csv"}));const el=document.getElementById("exchange-file");el.files=dt.files;el.dispatchEvent(new Event("change",{bubbles:true}));document.getElementById("exchange-file-form").requestSubmit()})()');
  await selectFile('invalid');
  await until(()=>ev('document.getElementById("ui-error").textContent.includes("Intestazioni")'));
  assert.equal(await ev('!!document.getElementById("exchange-confirm-form")'),false);
  await selectFile(csv('1'));await until(()=>ev('!!document.getElementById("exchange-confirm-form")'));
  assert.equal(JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all()),beforeImport);
  assert.equal(await ev('document.getElementById("exchange-confirm-form").elements.confirm.checked'),false);
  await ev('(()=>{const f=document.getElementById("exchange-confirm-form");f.elements.confirm.checked=true;f.requestSubmit()})()');
  await until(()=>ev('document.getElementById("app").textContent.includes("1 righe")&&!document.getElementById("exchange-confirm-form")'));
  assert.equal(movementDb.prepare("SELECT count(*) n FROM movements WHERE operation_date='2026-12-01' AND sequence_no=99").get().n,1);
  await selectFile(csv('1'));await until(()=>ev('document.getElementById("exchange-preview").textContent.includes("File già importato")'));
  assert.equal(await ev('!!document.getElementById("exchange-confirm-form")'),false);
  assert.equal(movementDb.prepare("SELECT count(*) n FROM movements WHERE operation_date='2026-12-01' AND sequence_no=99").get().n,1);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: import preview read-only, file validation, explicit confirmation, duplicate batch blocked, mobile layout');
  const beforeQuality=JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all());
  await ev('location.hash="#/qualita"');await until(()=>ev('!!document.querySelector("#quality-filters")'));
  assert.equal(await ev('document.getElementById("app").textContent.includes("Non è una certificazione")'),true);
  assert.equal(await ev('document.getElementById("app").textContent.includes("Persistenza remota, backup e ripristino")'),true);
  await ev('document.querySelector("[data-act=quality-severity][data-k=blocking]").click()');
  assert.equal(await ev('document.querySelector("[data-act=quality-severity][data-k=blocking]").getAttribute("aria-pressed")'),"true");
  assert.equal(await ev('Array.from(document.querySelectorAll(".quality-issue")).every(x=>x.querySelector(".quality-blocking"))'),true);
  await ev('(()=>{const f=document.querySelector("#quality-filters");f.elements.severity.value="";f.elements.area.value="accounting";f.requestSubmit()})()');
  assert.equal(await ev('Array.from(document.querySelectorAll(".quality-issue")).every(x=>x.textContent.includes("Contabilità"))'),true);
  assert.equal(await ev('!!document.querySelector(".quality-issue a[href^=\\"#/movimenti\\"]")'),true);
  assert.equal(JSON.stringify(movementDb.prepare('SELECT * FROM movements ORDER BY id').all()),beforeQuality);
  fail=true;await ev('document.querySelector("[data-act=reload]").click()');
  await until(()=>ev('document.getElementById("app").textContent.includes("Controllo non disponibile")&&!document.querySelector("#quality-filters")'));
  fail=false;await ev('document.querySelector("[data-act=reload]").click()');await until(()=>ev('!!document.querySelector("#quality-filters")'));
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: quality dashboard filters, navigation links, limits separated, read-only and failure not shown as current');
  // V3 shell: real staged engines, separate fixture database.
  for(const [w,h] of [[320,640],[390,844],[768,1024],[1024,768],[1440,900]]){
   await send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false});
   await send('Page.navigate',{url:base+'/v3'});await until(()=>ev('!!document.querySelector(".stage-value")'));
   for(const theme of ['light','dark']){
    await ev('document.documentElement.dataset.theme='+JSON.stringify(theme));
    for(const [hash,heading] of [['#/','Sintesi patrimoniale'],['#/custodia','Custodia e rapporti fiscali'],['#/qualita','Qualità dati'],['#/strumenti','Strumenti'],['#/movimenti','Movimenti'],['#/liquidita','Liquidità'],['#/simula','Simulazioni'],['#/fisco','Fiscalità'],['#/calendario','Calendario finanziario'],['#/storico','Storico e rendimenti'],['#/impostazioni','Impostazioni'],['#/scambio','Import/export'],['#/eventi','Eventi e condizioni']]){
     await ev('location.hash='+JSON.stringify(hash));await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==='+JSON.stringify(heading)));
     assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true,w+' '+theme+' '+hash);
     assert.equal(await ev('document.querySelectorAll(".stage-nav [aria-current=page]").length'),1);
    }
   }
   console.log('PASS: v3 '+w+'x'+h+' thirteen views, light/dark');
  }
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await ev('location.hash="#/custodia"');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Custodia e rapporti fiscali"'));
  const clickNew=async k=>{await ev('document.querySelector("[data-stage-action=new][data-kind='+k+']").click()');await until(()=>ev('!!document.querySelector("#stage-editor")'));};
  const fill=async values=>ev('(()=>{const f=document.querySelector("#stage-editor");for(const [k,v] of Object.entries('+JSON.stringify(values)+')){f.elements[k].value=v;f.elements[k].dispatchEvent(new Event("change",{bubbles:true}));}})()');
  const previewStage=async()=>{await ev('document.querySelector("#stage-editor").requestSubmit()');await until(()=>ev('!!document.querySelector("#stage-confirm")'));};
  const confirmStage=async()=>{await ev('(()=>{const f=document.querySelector("#stage-confirm");f.elements.confirm.checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Custodia e rapporti fiscali"'));};
  await clickNew('intermediary');await fill({name:'Broker sintetico',source:'Contratto',reason:'Apertura'});await previewStage();
  assert.equal(stageWrites,0);assert.equal(stageDb.prepare('SELECT count(*) n FROM financial_intermediaries').get().n,0);
  assert.equal(await ev('document.querySelector("#stage-confirm").elements.confirm.checked'),false);
  // Dispatch a submit event without HTML validation: the handler itself
  // must require the checked documentary confirmation.
  await ev('document.querySelector("#stage-confirm").dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}))');
  assert.equal(await ev('document.getElementById("ui-error").textContent.includes("Conferma esplicita obbligatoria")'),true);
  assert.equal(stageWrites,0);
  assert.equal(stageDb.prepare('SELECT count(*) n FROM financial_intermediaries').get().n,0);
  await confirmStage();assert.equal(stageWrites,1);
  await clickNew('relationship');await fill({name:'Rapporto A',intermediary_id:'1',regime:'amministrato',source:'Contratto',reason:'Registrazione'});await previewStage();await confirmStage();
  await clickNew('deposit');await fill({name:'Deposito A',intermediary_id:'1',fiscal_relationship_id:'1',source:'Contratto',reason:'Registrazione'});await previewStage();await confirmStage();
  await clickNew('account');await fill({account_id:'1',intermediary_id:'1',fiscal_relationship_id:'1',source:'Estratto',reason:'Registrazione'});await previewStage();await confirmStage();
  await ev('document.querySelector("[data-stage-action=mapping]").click()');
  assert.equal(await ev('document.querySelectorAll("#stage-editor [data-movement]").length'),2);
  assert.equal(await ev('Array.from(document.querySelectorAll("#stage-editor select")).every(s=>s.getAttribute("aria-hidden")==="true")'),true);
  await fill({deposit_1:'1',source_1:'Eseguito 1',reason:'Riconciliazione'});await ev('document.querySelector("#stage-editor").requestSubmit()');
  await until(()=>ev('document.getElementById("ui-error").textContent.includes("intero storico")'));
  assert.equal(stageDb.prepare('SELECT count(*) n FROM movement_custody').get().n,0);
  await fill({deposit_2:'1',source_2:'Eseguito 2'});await previewStage();
  assert.equal(stageDb.prepare('SELECT count(*) n FROM movement_custody').get().n,0);
  await confirmStage();assert.equal(stageDb.prepare('SELECT count(*) n FROM movement_custody').get().n,2);
  await ev('document.querySelector("[data-stage-action=edit][data-kind=intermediary]").click()');await fill({name:'Broker rettificato',reason:'Rettifica'});await previewStage();
  await ev('document.querySelector("[data-stage-action=cancel]").click()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Custodia e rapporti fiscali"'));
  assert.equal(stageDb.prepare('SELECT name FROM financial_intermediaries').get().name,'Broker sintetico');
  await ev('location.hash="#/"');await until(()=>ev('!!document.querySelector(".stage-value")'));
  assert.equal(await ev('document.getElementById("app").textContent.includes("Non disponibile")'),true);
  // Real backend on the synthetic fixture: disagreeing verified closes
  // must be shown as missing, with an explicit human-readable reason.
  const marketFixture=()=>{
   const original=stageDb.prepare('SELECT isin_held,isin_quote,market_url FROM instruments WHERE id=1').get();
   stageDb.prepare('UPDATE instruments SET isin_held=?,isin_quote=?,market_url=? WHERE id=1').run('IE00B4L5Y983','IE00B4L5Y983','https://www.borsaitaliana.it/borsa/etf/scheda/IE00B4L5Y983.html');
   const row={kind:'price',series_key:'IE00B4L5Y983:ETFP:EUR:unit',source:'AUTHORIZED_HISTORY',value:'100',unit:'unit',quality:'verified',period:'2026-11-30',fetched_at:'2026-11-30T20:00:00Z',metadata:{priceType:'close',splitAdjustment:'raw'}};
   require('../lib/market-store').createStore(stageDb).write([row,{...row,source:'BROKER_EXPORT',value:'101',observed_at:'2026-11-30T17:00:00Z'}]);
   return ()=>{stageDb.prepare('DELETE FROM market_observations WHERE series_key=?').run(row.series_key);stageDb.prepare('UPDATE instruments SET isin_held=?,isin_quote=?,market_url=? WHERE id=1').run(original.isin_held,original.isin_quote,original.market_url);};
  };
  {
   const cleanup=marketFixture();
   try{
    assert.equal(stageSummary.summary(stageDb,{now:stageNow}).positions[0].reason,'PRICE_CONFLICT');
    await ev('document.querySelector("[data-stage-action=reload]").click()');
    await until(()=>ev('!document.getElementById("app").hasAttribute("aria-busy")&&document.getElementById("app").textContent.includes("Chiusure verificate discordanti tra le fonti.")'));
    assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
   }finally{cleanup();}
  }
  failStage=true;await ev('document.querySelector("[data-stage-action=reload]").click()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Dati non disponibili"'));
  failStage=false;await ev('document.querySelector("[data-stage-action=reload]").click()');await until(()=>ev('!!document.querySelector(".stage-value")'));
  assert.equal(legacyCallsInStage,0);assert.equal(stageWrites,5);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: v3 custody forms, custom controls, complete historical mapping, read-only preview, cancellation, failure recovery and no v2 fallback');
  const openOps=async (hash,heading)=>{await ev('location.hash='+JSON.stringify(hash));await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==='+JSON.stringify(heading)));};
  const opFill=async values=>ev('(()=>{const f=document.querySelector("#stage-op-form");for(const [k,v] of Object.entries('+JSON.stringify(values)+')){f.elements[k].value=v;f.elements[k].dispatchEvent(new Event("change",{bubbles:true}));}})()');
  const opPreview=async()=>{await ev('document.querySelector("#stage-op-form").requestSubmit()');await until(()=>ev('!!document.querySelector("#stage-op-confirm")'));};
  const opConfirm=async heading=>{await ev('(()=>{const f=document.querySelector("#stage-op-confirm");f.elements.confirm.checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==='+JSON.stringify(heading)));};
  await openOps('#/strumenti','Strumenti');await ev('document.querySelector("[data-stage-action=op-edit][data-kind=instrument]").click()');
  await opFill({name:'Titolo rettificato'});await ev('document.querySelector("#stage-op-form").elements.confirm.checked=true;document.querySelector("#stage-op-form").requestSubmit()');
  await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Strumenti"'));
  assert.equal(stageDb.prepare('SELECT name FROM instruments WHERE id=1').get().name,'Titolo rettificato');
  await openOps('#/movimenti','Movimenti');await ev('document.querySelector("[data-stage-action=op-new][data-kind=movement]").click()');
  await opFill({operation_date:'30/11/2026',settlement_date:'30/11/2026',instrument_id:'1',depositId:'1',account_id:'1',quantity:'1',price:'100,5',commission_eur:'0',tobin_eur:'0',actual_tax_eur:'0',source:'Eseguito',reason:'Acquisto documentato'});
  assert.equal(await ev('document.querySelector("[name=operation_date]").type'),"text");
  const mvBefore=stageDb.prepare('SELECT count(*) n FROM movements').get().n;
  await opPreview();assert.equal(stageDb.prepare('SELECT count(*) n FROM movements').get().n,mvBefore);
  // Distinguish application fetch calls from HTTP attempts: Chromium may
  // retransmit a request at transport level when the socket closes.
  await ev('(()=>{const original=window.fetch;window.__movementFetchCalls=0;window.__restoreMovementFetch=()=>{window.fetch=original;};window.fetch=function(url,options){if(String(url).endsWith("/movements/commit")&&options?.method==="POST")window.__movementFetchCalls++;return original.call(this,url,options);};})()');
  const beforeRequests=movementCommitRequests;
  await ev('document.querySelector("#stage-op-confirm").dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}))');
  assert.equal(await ev('document.getElementById("ui-error").textContent.includes("Conferma esplicita obbligatoria")'),true);
  assert.equal(await ev('window.__movementFetchCalls'),0);
  assert.equal(movementCommitRequests,beforeRequests);
  // Double submit in one event turn, then lose the acknowledgement.
  loseMovementReply=true;
  await ev('(()=>{const f=document.querySelector("#stage-op-confirm");f.elements.confirm.checked=true;f.requestSubmit();f.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));})()');
  await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Conferma non verificata"&&!document.getElementById("app").hasAttribute("aria-busy")'));
  assert.equal(loseMovementReply,false);
  assert.equal(await ev('window.__movementFetchCalls'),1);
  assert.ok(movementCommitRequests>=beforeRequests+1);
  const afterLostRequests=movementCommitRequests;
  assert.equal(stageDb.prepare('SELECT count(*) n FROM movements').get().n,mvBefore+1);
  assert.equal(await ev('!!document.querySelector("#stage-op-confirm")'),false);
  assert.ok(lostMovementCommit);
  const oldCommit=require('../lib/custody-accounting');
  assert.throws(()=>oldCommit.commit(stageDb,lostMovementCommit.plan,lostMovementCommit.approval,stageNow),/Archivio cambiato/);
  assert.equal(stageDb.prepare('SELECT count(*) n FROM movements').get().n,mvBefore+1);
  await ev('document.querySelector("[data-stage-action=reload]").click()');
  await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Movimenti"&&!document.getElementById("app").hasAttribute("aria-busy")'));
  assert.equal(await ev('document.getElementById("ui-error").textContent.includes("una conferma precedente non ha restituito un esito certo")'),true);
  assert.equal(await ev('window.__movementFetchCalls'),1);
  assert.equal(movementCommitRequests,afterLostRequests);
  await ev('window.__restoreMovementFetch()');
  assert.equal(stageDb.prepare('SELECT count(*) n FROM movements').get().n,mvBefore+1);
  console.log('PASS: v3 duplicate submit lock, lost acknowledgement after actual commit, stale approval rejection and read-only recovery');
  assert.equal(stageDb.prepare('SELECT price FROM movements ORDER BY id DESC LIMIT 1').get().price,'100.5');
  await openOps('#/liquidita','Liquidità');await ev('document.querySelector("[data-stage-action=op-new][data-kind=account]").click()');
  await opFill({name:'Conto B',intermediary_id:'1',fiscal_relationship_id:'1',openingBalance:'200',openingDate:'30/11/2026',source:'Estratto',reason:'Apertura'});
  await opPreview();assert.equal(stageDb.prepare('SELECT count(*) n FROM accounts').get().n,1);
  // Delay the acknowledgement after the actual cash-account commit.
  // A hash navigation must not clear the active confirmation or fetch a
  // new section until the current write has returned.
  {
   const beforeCashRequests=cashCommitRequests,beforeStatusReads=stageStatusReads;
   holdCashReply=true;
   try{
    await ev('(()=>{const f=document.querySelector("#stage-op-confirm");f.elements.confirm.checked=true;f.requestSubmit()})()');
    await until(()=>releaseCashReply!==null);
    assert.equal(stageDb.prepare('SELECT count(*) n FROM accounts').get().n,2);
    assert.equal(cashCommitRequests,beforeCashRequests+1);
    assert.equal(await ev('document.getElementById("app").getAttribute("aria-busy")'), 'true');
    assert.equal(await ev('document.querySelector("#stage-op-confirm button[type=submit]").disabled'),true);
    await ev('new Promise(resolve=>{window.addEventListener("hashchange",()=>resolve(true),{once:true});location.hash="#/movimenti";})');
    assert.equal(await ev('document.getElementById("app").dataset.view'),'liquidita');
    assert.equal(await ev('!!document.querySelector("#stage-op-confirm")'),true);
    assert.equal(stageStatusReads,beforeStatusReads);
   }finally{if(releaseCashReply)releaseCashReply();holdCashReply=false;}
   await until(()=>ev('document.getElementById("app").dataset.view==="movimenti"&&document.querySelector(".stage-head h1")?.textContent==="Movimenti"&&!document.getElementById("app").hasAttribute("aria-busy")'));
   assert.equal(stageDb.prepare('SELECT count(*) n FROM accounts').get().n,2);
   assert.equal(cashCommitRequests,beforeCashRequests+1);
   await openOps('#/liquidita','Liquidità');
   assert.equal(cashCommitRequests,beforeCashRequests+1);
   console.log('PASS: v3 navigation deferred during pending acknowledgement, single durable intent and latest route restored');
  }
  await ev('document.querySelector("[data-stage-action=op-new][data-kind=event]").click()');
  await opFill({operation:'Trasferimento interno',date:'01/12/2026',accountId:'1',destinationId:'2',amount:'25',source:'Estratto',reason:'Giroconto'});
  await opPreview();await opConfirm('Liquidità');
  assert.equal(stageDb.prepare("SELECT count(*) n FROM movements WHERE operation LIKE 'Trasferimento %'").get().n,2);
  const oldObsCount=stageDb.prepare('SELECT count(*) n FROM account_balances').get().n,oldCashMoves=JSON.stringify(stageDb.prepare('SELECT * FROM movements ORDER BY id').all());
  await ev('document.querySelector("[data-stage-action=op-new][data-kind=observation][data-id=\\\"2\\\"]").click()');
  assert.equal(await ev('document.querySelector("#stage-op-form").elements.accountId.value'),'2');
  await opFill({asOf:'30/11/2026',balance:'200,00',source:'Estratto sintetico di chiusura',reason:'Verifica saldo indipendente'});
  await opPreview();assert.equal(stageDb.prepare('SELECT count(*) n FROM account_balances').get().n,oldObsCount);
  await opConfirm('Liquidità');assert.equal(stageDb.prepare('SELECT count(*) n FROM account_balances').get().n,oldObsCount+1);
  assert.equal(stageDb.prepare("SELECT balance FROM account_balances WHERE account_id=2 AND as_of_date='2026-11-30' ORDER BY id DESC LIMIT 1").get().balance,'200');
  assert.equal(JSON.stringify(stageDb.prepare('SELECT * FROM movements ORDER BY id').all()),oldCashMoves);
  await openOps('#/simula','Simulazioni');
  await opFill({instrumentId:'1',depositId:'1',accountId:'1',operation:'Vendita',settlementDate:'01/12/2026',quantity:'1',price:'120',commission:'0',tobin:'0',fiscalMode:'Importo',tax:'0',taxSource:'Scenario'});
  const stageSimBefore=JSON.stringify(stageDb.prepare('SELECT * FROM movements ORDER BY id').all());
  await ev('document.querySelector("#stage-op-form").requestSubmit()');await until(()=>ev('document.querySelector("#stage-scenario-result").textContent.includes("Risultato dello scenario")'));
  assert.equal(JSON.stringify(stageDb.prepare('SELECT * FROM movements ORDER BY id').all()),stageSimBefore);
  assert.equal(legacyCallsInStage,0);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: v3 operational forms, Italian input, instrument correction, movement and cash preview/commit, internal transfer, read-only scenario');
  const analysisFill=async (values,selector='#stage-analysis-form')=>ev('(()=>{const f=document.querySelector('+JSON.stringify(selector)+');for(const [k,v] of Object.entries('+JSON.stringify(values)+')){f.elements[k].value=v;f.elements[k].dispatchEvent(new Event("change",{bubbles:true}));}})()');
  const analysisSave=async heading=>{await ev('(()=>{const f=document.querySelector("#stage-analysis-form");f.elements.confirm.checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==='+JSON.stringify(heading)));};
  await openOps('#/fisco','Fiscalità');await ev('document.querySelector("[data-stage-action=analysis-edit][data-kind=scope]").click()');
  await analysisFill({asOf:'31/12/2025',year_0:'2025',loss_0:'100,5',source:'Certificazione sintetica',reason:'Saldo iniziale'});await analysisSave('Fiscalità');
  assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_fiscal_scope'").get().n,1);
  await openOps('#/calendario','Calendario finanziario');await ev('document.querySelector("[data-stage-action=analysis-edit][data-kind=announcement]").click()');
  await analysisFill({instrumentId:'1',date:'15/01/2027',type:'Dividendo',notes:'Annuncio sintetico',reason:'Inserimento'});await analysisSave('Calendario finanziario');
  assert.equal(stageDb.prepare("SELECT count(*) n FROM calendar_events WHERE payment_date='2027-01-15'").get().n,1);
  await openOps('#/storico','Storico e rendimenti');await analysisFill({scope:'deposit:1',from:'25/11/2026',to:'30/11/2026',frequency:'daily'},'#stage-analysis-filter');
  await ev('document.querySelector("#stage-analysis-filter").requestSubmit()');await until(()=>ev('!document.getElementById("app").hasAttribute("aria-busy")&&document.querySelector("#stage-analysis-filter").elements.scope.value==="deposit:1"'));
  assert.equal(await ev('document.getElementById("app").textContent.includes("Netto effettivo")&&document.getElementById("app").textContent.includes("Netto stimato")&&document.getElementById("app").textContent.includes("TWR del periodo")'),true);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  assert.equal(legacyCallsInStage,0);
  {
   const cleanup=marketFixture();
   try{
    const r=historical.reportCustody(stageDb,{now:stageNow,from:'2026-11-25',to:'2026-11-30',scope:'deposit:1',frequency:'daily'});
    assert.ok(r.points.at(-1).missing.some(m=>m.reason==='PRICE_CONFLICT'));
    await ev('document.querySelector("#stage-analysis-filter").requestSubmit()');
    await until(()=>ev('!document.getElementById("app").hasAttribute("aria-busy")&&document.getElementById("app").textContent.includes("Chiusure verificate discordanti tra le fonti.")'));
    assert.equal(await ev('document.querySelectorAll("details summary").length>0'),true);
    assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
   }finally{cleanup();}
  }
  // Imported historical summaries are visible, separate from the reconstructed
  // deposit history; inserting these observations cannot affect performance.
  {
   const query={now:stageNow,from:'2026-11-25',to:'2026-11-30',scope:'deposit:1',frequency:'daily'};
   const before=historical.reportCustody(stageDb,query);
   const batch=Number(stageDb.prepare('INSERT INTO import_batches(sha256,imported_at) VALUES(?,?)').run('f'.repeat(64),stageNow).lastInsertRowid);
   try{
    stageDb.prepare('INSERT INTO legacy_closed_positions(name,opening_date,closing_date,invested,proceeds,net_result,total_return,irr,import_batch_id,source_row) VALUES(?,?,?,?,?,?,?,?,?,?)').run('Archivio sintetico <test>','2025-01-15','2026-11-27','1000','1100','100','0.1','0.05',batch,5);
    stageDb.prepare('INSERT INTO portfolio_snapshots(as_of_date,securities_value,cash_value,notes,source,import_batch_id,source_row) VALUES(?,?,?,?,?,?,?)').run('2026-11-28','1234.56','100','Nota sintetica <test>','Excel',batch,5);
    const after=historical.reportCustody(stageDb,query);
    assert.deepEqual(after.performance,before.performance);
    assert.deepEqual(after.points,before.points);
    assert.deepEqual(after.flows,before.flows);
    await ev('document.querySelector("#stage-analysis-filter").requestSubmit()');
    await until(()=>ev('!document.getElementById("app").hasAttribute("aria-busy")&&document.querySelector("[data-legacy-history=closed]")?.textContent.includes("Archivio sintetico <test>")'));
    assert.equal(await ev('document.querySelector("[data-legacy-history=closed]").textContent.includes("1.000,00")'),true);
    assert.equal(await ev('document.querySelector("[data-legacy-history=observed]").textContent.includes("1.234,56")'),true);
    assert.equal(await ev('document.querySelector("[data-legacy-history=observed]").textContent.includes("Nota sintetica <test>")'),true);
    assert.equal(await ev('!!document.querySelector("[data-legacy-history] test")'),false);
    await ev('document.querySelectorAll("[data-legacy-history]").forEach(d=>d.open=true)');
    assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
   }finally{
    stageDb.prepare('DELETE FROM legacy_closed_positions WHERE import_batch_id=?').run(batch);
    stageDb.prepare('DELETE FROM portfolio_snapshots WHERE import_batch_id=?').run(batch);
    stageDb.prepare('DELETE FROM import_batches WHERE id=?').run(batch);
   }
  }
  console.log('PASS: v3 imported closed positions and observations readable without affecting reconstructed returns');
  console.log('PASS: v3 dashboard and historical missing valuation explanations, actual synthetic backend conflict');
  console.log('PASS: v3 fiscal snapshot, calendar announcement, history filters, distinct performance modes, no v2 fallback');
  await openOps('#/impostazioni','Impostazioni');await ev('document.querySelector("[data-stage-action=settings-edit][data-kind=allocation]").click()');
  await analysisFill({validFrom:'01/12/2026',basis:'securities',weight_0:'1',source:'Politica sintetica',reason:'Obiettivi'},'#stage-settings-form');
  await ev('(()=>{const f=document.querySelector("#stage-settings-form");f.elements.confirm.checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Impostazioni"'));
  assert.equal(stageDb.prepare("SELECT count(*) n FROM parameters WHERE key='management.v1.allocation'").get().n,1);
  await openOps('#/scambio','Import/export');
  const stageCsv=require('../lib/custody-exchange').columns.join(';')+'\n'+['01/12/2026','99','01/12/2026','V3TEST','1','Acquisto','1','100,25','','','0','0','','0','','','','1','Documento sintetico'].join(';')+'\n';
  const stageFile=async content=>ev('(()=>{const dt=new DataTransfer();dt.items.add(new File(['+JSON.stringify(content)+'],"test-v3.csv",{type:"text/csv"}));const f=document.querySelector("#stage-exchange-form");f.elements.file.files=dt.files;f.elements.reason.value="Importazione documentata";f.requestSubmit()})()');
  const beforeStageImport=JSON.stringify(stageDb.prepare('SELECT * FROM movements ORDER BY id').all());
  await stageFile('invalid');await until(()=>ev('document.getElementById("ui-error").textContent.includes("Intestazioni")'));
  await stageFile(stageCsv);await until(()=>ev('!!document.querySelector("#stage-exchange-confirm")'));
  assert.equal(JSON.stringify(stageDb.prepare('SELECT * FROM movements ORDER BY id').all()),beforeStageImport);
  assert.equal(await ev('document.querySelector("#stage-exchange-confirm").elements.confirm.checked'),false);
  await ev('(()=>{const f=document.querySelector("#stage-exchange-confirm");f.elements.confirm.checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Import/export"'));
  assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_import'").get().n,1);
  assert.equal(stageDb.prepare("SELECT price FROM movements WHERE operation_date='2026-12-01' AND sequence_no=99").get().price,'100.25');
  await stageFile(stageCsv);await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Anteprima importazione"'));
  assert.equal(await ev('!!document.querySelector("#stage-exchange-confirm")'),false);
  assert.equal(await ev('document.getElementById("app").textContent.includes("File già importato")'),true);
  assert.equal(stageDb.prepare("SELECT count(*) n FROM movements WHERE operation_date='2026-12-01' AND sequence_no=99").get().n,1);
  assert.equal(legacyCallsInStage,0);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: v3 versioned settings, import validation, read-only preview, confirmation, duplicate protection and no v2 fallback');
  const eventFill=async values=>analysisFill(values,'#stage-event-form');
  const eventClick=async kind=>ev('document.querySelector("[data-stage-action=event-action][data-kind='+kind+']").click()');
  const eventPreview=async checks=>{await ev('(()=>{const f=document.querySelector("#stage-event-form");for(const k of '+JSON.stringify(checks)+')f.elements[k].checked=true;f.requestSubmit()})()');await until(()=>ev('!!document.querySelector("#stage-event-confirm")'));};
  const eventConfirm=async()=>{await ev('(()=>{const f=document.querySelector("#stage-event-confirm");f.elements.confirm.checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Eventi e condizioni"'));};
  // Another same-relationship deposit, independent of the monetary account.
  const ri=stageReg.inventory(stageDb),mp={revision:ri.revision,actor:'passkey:'+'a'.repeat(64),reason:'Test',changes:[{kind:'deposit',action:'upsert',record:{id:2,intermediary_id:1,fiscal_relationship_id:1,name:'Deposito B',source:'Contratto'}}]};
  stageReg.commit(stageDb,mp,stageReg.preview(stageDb,mp,stageNow).approval,stageNow);
  await openOps('#/eventi','Eventi e condizioni');await eventClick('versions');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Condizioni · V3TEST"'));
  await eventClick('baseline');await eventFill({effectiveFrom:'01/01/2026',source:'Contratto',reason:'Condizioni iniziali'});
  assert.equal(await ev('document.querySelector("[name=effectiveFrom]").type'),"text");
  await eventPreview([]);assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='instrument_version_v1'").get().n,0);
  await eventConfirm();await eventClick('versions');await until(()=>ev('!!document.querySelector("[data-kind=activate]")'));
  await eventClick('activate');await eventFill({source:'Contratto',reason:'Conferma condizioni'});await eventPreview([]);await eventConfirm();
  assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='instrument_version_activation_v1'").get().n,1);
  // Transfer all of deposit A, preserving its exact cost; no rounding.
  const ps=require('../lib/custody-ledger').inspect(stageDb).positions.find(x=>x.instrumentId===1&&x.depositId===1);
  await eventClick('transfer');await eventFill({instrumentId:'1',from:'1',to:'2',date:'01/12/2026',receivedOn:'01/12/2026',quantity:ps.qty.replace('.',','),cost:ps.cost.replace('.',','),sourceRef:'Uscita',receiptRef:'Ricezione',source:'Estratto',reason:'Trasferimento'});
  await eventPreview(['sameHolders','confirmNoDisposal']);assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_security_transfer_v1'").get().n,0);await eventConfirm();
  assert.equal(require('../lib/custody-ledger').inspect(stageDb).positions.find(x=>x.instrumentId===1&&x.depositId===2).qty,ps.qty);
  await eventClick('split');await eventFill({instrumentId:'1',date:'01/12/2026',numerator:'2',denominator:'1',reference:'Split sintetico',source:'Emittente',reason:'Evento documentato'});
  await eventPreview(['confirmSameIdentity','confirmNoCash']);await eventConfirm();
  assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_corporate_split_v1'").get().n,1);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  assert.equal(legacyCallsInStage,0);
  console.log('PASS: v3 contract baseline and activation, documented security transfer and split, read-only previews, custom dates and no v2 fallback');
  // Independent source avoids same-day ambiguity with the preceding corporate event.
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(2,'OLD','Origine sintetica','IE00B4L5Y983','ETF','Unità','EUR'),(3,'NEW','Ricevente sintetico','IE00B3RBWM25','ETF','Unità','EUR')");
  const co=require('../lib/custody-accounting');const mp2={revision:co.list(stageDb,{now:stageNow}).revision,actor:'passkey:'+'a'.repeat(64),source:'Eseguito',reason:'Test',depositId:1,fields:{operation_date:'2026-11-30',settlement_date:'2026-11-30',instrument_id:2,account_id:1,operation:'Acquisto',quantity:'2',price:'100',commission_eur:'0',tobin_eur:'0',actual_tax_eur:'0'}};
  co.commit(stageDb,mp2,co.preview(stageDb,mp2,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('merger');
  await eventFill({fromInstrumentId:'2',toInstrumentId:'3',date:'01/12/2026',numerator:'3',denominator:'2',reference:'Concambio sintetico',source:'Emittente',reason:'Documento',received_1:'3',cost_1:'200',document_1:'Estratto titoli',fiscal_out_1:'200',fiscal_in_1:'200',fiscal_ref_1:'Estratto fiscale'});
  assert.equal(await ev('document.querySelector("[name=date]").type'),'text');
  await eventPreview(['confirmNoCash','confirmCostContinuity','zero_1','continuity_1']);
  assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_merger_v1'").get().n,0);
  assert.equal(await ev('document.querySelector("#stage-event-confirm").elements.confirm.checked'),false);
  await eventConfirm();assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_merger_v1'").get().n,1);
  assert.equal(require('../lib/custody-ledger').inspect(stageDb).positions.find(x=>x.instrumentId===3&&x.depositId===1).qty,'3');
  assert.equal(await ev('document.getElementById("app").textContent.includes("Concambio sintetico")'),true);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  assert.equal(legacyCallsInStage,0);
  console.log('PASS: v3 merger form, fiscal document attestation, preview without writes, confirmation and persisted overview');
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(4,'PARENT','Origine scissione','IE00B6R52259','ETF','Unità','EUR'),(5,'CHILD','Derivato scissione','IE00B5BMR087','ETF','Unità','EUR')");
  const sp={...mp2,revision:co.list(stageDb,{now:stageNow}).revision,fields:{...mp2.fields,instrument_id:4,quantity:'4'}};
  co.commit(stageDb,sp,co.preview(stageDb,sp,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('spinoff');
  await eventFill({fromInstrumentId:'4',toInstrumentId:'5',date:'01/12/2026',numerator:'1',denominator:'2',reference:'Scissione sintetica',source:'Emittente',reason:'Documento',received_1:'2',cost_1:'100',source_cost_after_1:'300',document_1:'Estratto titoli',fiscal_out_1:'400',fiscal_retained_1:'300',fiscal_in_1:'100',fiscal_ref_1:'Estratto fiscale'});
  await eventPreview(['confirmNoCash','confirmCostContinuity','confirmSourceQuantityUnchanged','zero_1','continuity_1']);
  assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_spinoff_v1'").get().n,0);
  assert.equal(await ev('document.querySelector("#stage-event-confirm").elements.confirm.checked'),false);
  await eventConfirm();assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_spinoff_v1'").get().n,1);
  const sx=require('../lib/custody-ledger').inspect(stageDb).positions.filter(x=>[4,5].includes(x.instrumentId));assert.deepEqual(sx.map(x=>[x.qty,x.cost]),[['4','300'],['2','100']]);
  assert.equal(await ev('document.getElementById("app").textContent.includes("Scissione sintetica")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);assert.equal(legacyCallsInStage,0);
  console.log('PASS: v3 spinoff form, documented allocation, preview without writes, confirmation and persisted overview');
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(6,'CAPITAL','Rimborso sintetico','IE00B4L5YC18','ETF','Unità','EUR')");
  const cp4={...mp2,revision:co.list(stageDb,{now:stageNow}).revision,fields:{...mp2.fields,instrument_id:6,operation_date:'2026-11-27',settlement_date:'2026-11-27',quantity:'2'}};
  co.commit(stageDb,cp4,co.preview(stageDb,cp4,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('capital');
  await eventFill({instrumentId:'6',date:'30/11/2026',settlementDate:'01/12/2026',reference:'Rimborso sintetico',source:'Emittente',reason:'Documento',account_1:'1',gross_1:'20',tax_1:'0',net_1:'20',residual_1:'180',document_1:'Estratto titoli',credit_1:'Accredito A',fiscal_out_1:'200',fiscal_retained_1:'180',fiscal_return_1:'20',fiscal_ref_1:'Estratto fiscale'});
  await eventPreview(['confirmQuantityUnchanged','confirmCapitalReduction','confirmNotPreviouslyRecorded','confirmSettlement','zero_1']);
  assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_capital_return_v1'").get().n,0);
  assert.equal(await ev('document.querySelector("#stage-event-confirm").elements.confirm.checked'),false);
  await eventConfirm();assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_capital_return_v1'").get().n,1);
  assert.equal(require('../lib/custody-api').eventsOverview(stageDb).capitalReturns[0].settlementDate,'2026-12-01');
  const cx=require('../lib/custody-ledger').inspect(stageDb).positions.find(x=>x.instrumentId===6);assert.deepEqual([cx.qty,cx.cost],['2','180']);
  assert.equal(await ev('document.getElementById("app").textContent.includes("Rimborso sintetico")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);assert.equal(legacyCallsInStage,0);
  console.log('PASS: v3 return of capital form, account and documented basis, read-only preview, confirmation and persisted overview');
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency,maturity_date) VALUES(7,'SHARE','Azione sintetica','IT0000000015','Azione','Unità','EUR',NULL),(8,'RIGHT','Diritto sintetico','IT0000000023','Diritto di opzione','Unità','EUR','2026-12-01')");
  const rp5={...mp2,revision:co.list(stageDb,{now:stageNow}).revision,fields:{...mp2.fields,instrument_id:7,operation_date:'2026-11-27',settlement_date:'2026-11-27',quantity:'4'}};
  co.commit(stageDb,rp5,co.preview(stageDb,rp5,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('rights');
  await eventFill({instrumentId:'7',rightsInstrumentId:'8',allocationDate:'30/11/2026',expiryDate:'01/12/2026',allocationNumerator:'1',allocationDenominator:'1',exerciseNumerator:'1',exerciseDenominator:'2',subscriptionPrice:'50',reference:'Diritti sintetici',source:'Emittente',reason:'Documento',rights_received_1:'4',rights_retained_1:'400',rights_cost_1:'0',rights_doc_1:'Estratto titoli',rights_fiscal_before_1:'400',rights_fiscal_retained_1:'400',rights_fiscal_cost_1:'0',rights_fiscal_doc_1:'Estratto fiscale'});
  await ev('(()=>{const f=document.querySelector("#stage-event-form");for(const k of ["confirmFreeAllocation","confirmSameShare"])f.elements[k].checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Anteprima evento"'));assert.equal(await ev('!!document.querySelector("#stage-event-confirm")'),false);
  await eventClick('overview');await eventClick('rights');
  await eventFill({instrumentId:'7',rightsInstrumentId:'8',allocationDate:'30/11/2026',expiryDate:'01/12/2026',allocationNumerator:'1',allocationDenominator:'1',exerciseNumerator:'1',exerciseDenominator:'2',subscriptionPrice:'50',reference:'Diritti sintetici',source:'Emittente',reason:'Documento',rights_received_1:'4',rights_retained_1:'400',rights_cost_1:'0',rights_doc_1:'Estratto titoli',rights_fiscal_before_1:'400',rights_fiscal_retained_1:'400',rights_fiscal_cost_1:'0',rights_fiscal_doc_1:'Estratto fiscale'});
  await eventClick('rights-add-sale');await eventClick('rights-remove');await eventClick('rights-add-exercise');
  await eventFill({ra_2_date:'01/12/2026',ra_2_sequence:'1',ra_2_quantity:'4',ra_2_reference:'E1',ra_2_document:'Eseguito',ra_2_settlement:'01/12/2026',ra_2_account:'1',ra_2_fees:'0',ra_2_shares:'2',ra_2_payment:'100',ra_2_net:'100',ra_2_fiscal_removed:'0',ra_2_fiscal_added:'100',ra_2_fiscal_doc:'Estratto fiscale E1'});
  await eventPreview(['confirmFreeAllocation','confirmSameShare','confirmNotPreviouslyRecorded','confirmDocumentedTreatment']);
  assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_rights_v1'").get().n,0);
  assert.equal(await ev('document.querySelector("#stage-event-confirm").elements.confirm.checked'),false);
  await eventConfirm();assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_rights_v1'").get().n,1);
  const rx=require('../lib/custody-ledger').inspect(stageDb).positions.filter(x=>[7,8].includes(x.instrumentId));assert.deepEqual(rx.map(x=>[x.qty,x.cost]),[['6','500'],['0','0']]);
  assert.equal(await ev('document.getElementById("app").textContent.includes("Diritti sintetici")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);assert.equal(legacyCallsInStage,0);
  console.log('PASS: v3 rights lifecycle form, read-only incomplete preview, add/remove actions, documented full exercise and confirmation');
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(9,'FRACTION','Azione raggruppata','IT0000000031','Azione','Unità','EUR')");
  const fp6={...mp2,revision:co.list(stageDb,{now:stageNow}).revision,fields:{...mp2.fields,instrument_id:9,quantity:'4'}};
  co.commit(stageDb,fp6,co.preview(stageDb,fp6,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('fraction');
  const fillF={instrumentId:'9',date:'01/12/2026',numerator:'1',denominator:'3',reference:'Frazione sintetica',source:'Emittente',reason:'Documento',fr_1_qty:'1',fr_1_num:'1',fr_1_den:'3',fr_1_removed:'100',fr_1_residual:'300',fr_1_doc:'Estratto titoli',fr_1_account:'1',fr_1_settlement:'01/12/2026',fr_1_proceeds:'100',fr_1_fees:'0',fr_1_tax:'0',fr_1_net:'100',fr_1_credit:'FRACTION A',fr_1_sequence:'1',fr_1_fiscal_before:'400',fr_1_fiscal_removed:'100',fr_1_fiscal_residual:'300',fr_1_other:'0',fr_1_created:'0',fr_1_used:'0',fr_1_fiscal_doc:'Estratto fiscale'};
  await eventFill(fillF);
  await ev('(()=>{const f=document.querySelector("#stage-event-form");for(const k of ["confirmSameIdentity","confirmWholeUnits"])f.elements[k].checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Anteprima evento"'));assert.equal(await ev('!!document.querySelector("#stage-event-confirm")'),false);
  await eventClick('overview');await eventClick('fraction');await eventFill(fillF);
  await eventPreview(['confirmSameIdentity','confirmWholeUnits','confirmNotPreviouslyRecorded','confirmDocumentedTreatment']);
  assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_fraction_v1'").get().n,0);
  assert.equal(await ev('document.querySelector("#stage-event-confirm").elements.confirm.checked'),false);
  await eventConfirm();assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_fraction_v1'").get().n,1);
  const fx=require('../lib/custody-ledger').inspect(stageDb).positions.find(x=>x.instrumentId===9);assert.deepEqual([fx.qty,fx.cost],['1','300']);
  assert.equal(await ev('document.getElementById("app").textContent.includes("Frazione sintetica")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);assert.equal(legacyCallsInStage,0);
  console.log('PASS: v3 rational fraction form, preview without evidence, cash and basis attestation, authenticated confirmation');
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(10,'BOOTOLD','Azione originaria','IT0000000049','Azione','Unità','EUR'),(11,'BOOTNEW','Azione ricevente','IT0000000056','Azione','Unità','EUR')");
  const bp7={...mp2,revision:co.list(stageDb,{now:stageNow}).revision,fields:{...mp2.fields,instrument_id:10,quantity:'4'}};
  co.commit(stageDb,bp7,co.preview(stageDb,bp7,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('boot');
  const fillB={fromInstrumentId:'10',toInstrumentId:'11',date:'01/12/2026',numerator:'3',denominator:'2',reference:'Conguaglio sintetico',source:'Emittente',reason:'Documento',bt_1_qty:'6',bt_1_transferred:'350',bt_1_basis:'50',bt_1_doc:'Estratto titoli',bt_1_account:'1',bt_1_settlement:'01/12/2026',bt_1_proceeds:'50',bt_1_fees:'0',bt_1_tax:'0',bt_1_net:'50',bt_1_credit:'BOOT A',bt_1_sequence:'1',bt_1_fiscal_before:'400',bt_1_fiscal_removed:'50',bt_1_fiscal_residual:'350',bt_1_other:'0',bt_1_created:'0',bt_1_used:'0',bt_1_fiscal_doc:'Estratto fiscale'};
  await eventFill(fillB);
  await ev('(()=>{const f=document.querySelector("#stage-event-form");for(const k of ["confirmDocumentedAllocation","bt_1_cash"])f.elements[k].checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Anteprima evento"'));assert.equal(await ev('!!document.querySelector("#stage-event-confirm")'),false);
  await eventClick('overview');await eventClick('boot');await eventFill(fillB);
  await eventPreview(['confirmDocumentedAllocation','bt_1_cash','confirmNotPreviouslyRecorded','confirmDocumentedTreatment']);
  assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_merger_cash_v1'").get().n,0);
  assert.equal(await ev('document.querySelector("#stage-event-confirm").elements.confirm.checked'),false);
  await eventConfirm();assert.equal(stageDb.prepare("SELECT count(*) n FROM audit_log WHERE entity='custody_merger_cash_v1'").get().n,1);
  const bx=require('../lib/custody-ledger').inspect(stageDb).positions.filter(x=>[10,11].includes(x.instrumentId));assert.deepEqual(bx.map(x=>[x.qty,x.cost]),[['0','0'],['6','350']]);
  assert.equal(await ev('document.getElementById("app").textContent.includes("Conguaglio sintetico")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);assert.equal(legacyCallsInStage,0);
  console.log('PASS: v3 mixed merger form, preview without evidence, authenticated confirmation and persisted overview');
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(12,'IDENTOLD','ISIN originario','IT0000000064','Azione','Unità','EUR'),(13,'IDENTNEW','ISIN successore','IT0000000072','Azione','Unità','EUR')");
  const ip8={...mp2,revision:co.list(stageDb,{now:stageNow}).revision,fields:{...mp2.fields,instrument_id:12,quantity:'4'}};
  co.commit(stageDb,ip8,co.preview(stageDb,ip8,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('identity');
  await eventFill({fromInstrumentId:'12',toInstrumentId:'13',date:'01/12/2026',identityDocument:'Cambio ISIN',reference:'Successione sintetica',source:'Emittente',reason:'Documento',received_1:'4',cost_1:'400',document_1:'Estratto titoli',fiscal_out_1:'400',fiscal_in_1:'400',fiscal_ref_1:'Estratto fiscale'});
  await eventPreview(['confirmSameEconomicInstrument','confirmNoCash','confirmCostContinuity','zero_1','continuity_1']);
  assert.equal(require('../lib/custody-api').eventsOverview(stageDb).identitySuccessions.length,0);
  assert.equal(await ev('document.querySelector("#stage-event-confirm").elements.confirm.checked'),false);
  await eventConfirm();assert.equal(require('../lib/custody-api').eventsOverview(stageDb).identitySuccessions.length,1);
  const ix8=require('../lib/custody-ledger').inspect(stageDb).positions.filter(x=>[12,13].includes(x.instrumentId));assert.deepEqual(ix8.map(x=>[x.qty,x.cost]),[['0','0'],['4','400']]);
  assert.equal(await ev('document.getElementById("app").textContent.includes("Successione sintetica")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);assert.equal(legacyCallsInStage,0);
  console.log('PASS: v3 ISIN successor form, documentary confirmation and distinct historical registry');
  await eventClick('ticker-record');await eventFill({subject:'13',effectiveFrom:'01/12/2026',newTicker:'IDENTNEW.A',source:'Emittente',reason:'Ticker documentato'});
  await eventPreview(['confirmSameListing']);assert.equal(require('../lib/custody-accounting').context(stageDb).identityEvents.length,0);await eventConfirm();
  assert.equal(require('../lib/custody-accounting').context(stageDb).identityEvents[0].newTicker,'IDENTNEW.A');
  await eventClick('holder-record');await eventFill({subject:'1',effectiveFrom:'01/01/2020',holderRef:'H-SYNTHETIC',source:'Intermediario',reason:'Prima evidenza'});
  await eventPreview(['confirmDocumented']);await eventConfirm();assert.equal(require('../lib/custody-accounting').context(stageDb).identityEvents.length,2);
  assert.equal(await ev('document.getElementById("app").textContent.includes("H-SYNTHETIC")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: v3 dated ticker and pseudonymous holder forms');
  stageDb.exec("INSERT INTO fiscal_relationships VALUES(90,1,'Empty old','amministrato','Doc'),(91,1,'Empty new','dichiarativo','Doc'); INSERT INTO securities_deposits VALUES(90,1,90,'Old empty','Doc'),(91,1,91,'New empty','Doc'); INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(90,'Old empty','EUR','0','2026-11-24'),(91,'New empty','EUR','0','2026-12-01'); INSERT INTO cash_account_relationships VALUES(90,1,90,'Doc'),(91,1,91,'Doc')");
  const idf=require('../lib/custody-fiscal'),idc=idf.list(stageDb,{now:stageNow}).certificates.find(x=>x.relationshipId===90);
  idf.save(stageDb,{action:'scope',id:90,relationshipFingerprint:idc.relationshipFingerprint,snapshotFingerprint:idc.snapshotFingerprint,revision:null,asOf:'2026-11-29',losses:[],source:'Documento',reason:'Zainetto zero',actor:'Operatore',confirm:true},stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');
  for(const [subject,effectiveFrom,holderRef] of [['90','24/11/2026','H-OLD'],['91','01/12/2026','H-NEW']]){
   await eventClick('holder-record');await eventFill({subject,effectiveFrom,holderRef,source:'Intermediario',reason:'Prima evidenza'});await eventPreview(['confirmDocumented']);await eventConfirm();
  }
  await eventClick('relationship-record');await eventFill({subject:'1',to:'91',effectiveFrom:'01/12/2026',source:'Intermediario',reason:'Controllo attività aperte'});
  await ev('(()=>{const f=document.querySelector("#stage-event-form");f.elements.confirmZeroClosure.checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Anteprima evento"'));assert.equal(await ev('!!document.querySelector("#stage-event-confirm")'),false);
  await eventClick('overview');await eventClick('relationship-record');await eventFill({subject:'90',to:'91',effectiveFrom:'01/12/2026',source:'Intermediario',reason:'Chiusura a zero'});
  await eventPreview(['confirmZeroClosure']);assert.equal(require('../lib/custody-accounting').context(stageDb).identityEvents.length,4);await eventConfirm();
  assert.equal(require('../lib/custody-accounting').context(stageDb).identityEvents.at(-1).kind,'transition');assert.equal(await ev('document.getElementById("app").textContent.includes("Chiusura a zero")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: v3 zero-balance relationship transition and blocked active relationship');
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(14,'TRANSIT','Titolo in transito','IT0000000080','Azione','Unità','EUR')");
  const buyTransit9={...mp2,revision:co.list(stageDb,{now:stageNow}).revision,fields:{...mp2.fields,instrument_id:14,quantity:'4'}};
  co.commit(stageDb,buyTransit9,co.preview(stageDb,buyTransit9,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('transfer-open');
  await eventFill({instrumentId:'14',from:'1',to:'2',date:'30/11/2026',quantity:'2',cost:'200',sourceRef:'Uscita transito',source:'Intermediario',reason:'Documento'});
  await eventPreview(['sameHolders','confirmNoDisposal']);assert.equal(require('../lib/custody-ledger').inspect(stageDb).transit.length,0);await eventConfirm();
  assert.equal(require('../lib/custody-ledger').inspect(stageDb).transit.length,1);assert.equal(await ev('document.getElementById("app").textContent.includes("Da ricevere")'),true);
  await eventClick('transfer-receive');await eventFill({date:'01/12/2026',quantity:'2',cost:'200',receiptRef:'Ricezione transito',source:'Intermediario',reason:'Documento'});
  await eventPreview(['confirmReceipt']);await eventConfirm();assert.equal(require('../lib/custody-ledger').inspect(stageDb).transit.length,0);
  stageDb.exec("INSERT INTO fiscal_relationships VALUES(92,1,'Separate admin','amministrato','Doc'); INSERT INTO securities_deposits VALUES(92,1,92,'Separate admin','Doc')");await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('transfer-divergence');
  await eventFill({instrumentId:'14',from:'2',to:'92',date:'01/12/2026',receivedOn:'01/12/2026',quantity:'1',cost:'100',sourceFiscalCost:'110',receivedFiscalCost:'120',sourceRef:'Review out',receiptRef:'Review in',sourceBasisRef:'Source basis',receivedBasisRef:'Received basis',source:'Intermediario',reason:'Divergenza'});
  await ev('(()=>{const f=document.querySelector("#stage-event-form");for(const k of ["sameHolders","confirmNoDisposal"])f.elements[k].checked=true;f.requestSubmit()})()');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Anteprima evento"'));assert.equal(await ev('!!document.querySelector("#stage-event-confirm")'),false);assert.equal(await ev('document.getElementById("app").textContent.includes("Non determinata")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: v3 independently recorded departure and receipt, divergent fiscal basis preview without commit');
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(15,'BASIS','Azione base separata','IT0000000098','Azione','Unità','EUR')");
  const buyBasis9={...mp2,revision:co.list(stageDb,{now:stageNow}).revision,fields:{...mp2.fields,instrument_id:15,quantity:'4'}};
  co.commit(stageDb,buyBasis9,co.preview(stageDb,buyBasis9,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('transfer-basis');
  await eventFill({instrumentId:'15',from:'1',to:'92',date:'01/12/2026',quantity:'4',cost:'400',sourceRef:'Basis out',receiptRef:'Basis in',sourceFiscalCost:'410',receivedFiscalCost:'480',sourceBasisRef:'Origine',receivedBasisRef:'Destinazione',treatmentRef:'Documento trattamento',source:'Documento',reason:'Base separata'});
  await eventPreview(['sameHolders','confirmNoDisposal','confirmNoTaxEffect','confirmFiscalBasisComplete']);await eventConfirm();
  assert.equal(require('../lib/custody-fiscal').list(stageDb,{now:stageNow}).fiscalPositions.find(p=>p.instrumentId===15).cost,'480');
  assert.equal(await ev('document.getElementById("app").textContent.includes("Costo fiscale ricevuto")'),true);
  await openOps('#/fisco','Fiscalità');assert.equal(await ev('document.getElementById("app").textContent.includes("Basi fiscali separate documentate")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: v3 independent fiscal basis transfer and separate fiscal positions');
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(16,'PARTS','Titolo ricezioni frazionate','IT0000000106','Azione','Unità','EUR')");
  const buyParts9={...mp2,revision:co.list(stageDb,{now:stageNow}).revision,fields:{...mp2.fields,instrument_id:16,quantity:'4'}};
  co.commit(stageDb,buyParts9,co.preview(stageDb,buyParts9,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('transfer-open');
  await eventFill({instrumentId:'16',from:'1',to:'92',date:'30/11/2026',quantity:'4',cost:'400',sourceRef:'Parts out',source:'Intermediario',reason:'Documento',sourceFiscalCost:'400',sourceFiscalRef:'Base origine'});
  await eventPreview(['sameHolders','confirmNoDisposal','confirmSourceFiscalBasis']);await eventConfirm();
  assert.equal(require('../lib/custody-ledger').inspect(stageDb).transit[0].qty,'4');
  await eventClick('transfer-receive');await eventFill({date:'01/12/2026',quantity:'1',cost:'100',receiptRef:'Parts A',receivedFiscalCost:'100',fiscalBasisRef:'Base A',source:'Intermediario',reason:'Ricezione parziale'});
  await eventPreview(['confirmReceipt','confirmFiscalContinuity']);await eventConfirm();assert.equal(require('../lib/custody-ledger').inspect(stageDb).transit[0].qty,'3');
  assert.equal(await ev('document.getElementById("app").textContent.includes("Quantità residua in transito")'),true);
  await eventClick('transfer-receive');await eventFill({date:'01/12/2026',quantity:'3',cost:'300',receiptRef:'Parts B',receivedFiscalCost:'300',fiscalBasisRef:'Base B',source:'Intermediario',reason:'Ricezione finale'});
  await eventPreview(['confirmReceipt','confirmFiscalContinuity']);await eventConfirm();assert.equal(require('../lib/custody-ledger').inspect(stageDb).transit.length,0);
  assert.equal(await ev('document.getElementById("app").textContent.includes("Parts A")&&document.getElementById("app").textContent.includes("Parts B")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: v3 cross-relationship partial receipts and residual transit');
  stageDb.exec("INSERT INTO instruments(id,ticker,name,isin_held,instrument_type,quotation,currency) VALUES(17,'CLAIM','Credito sintetico','IT0000000114','Azione','Unità','EUR')");
  const buyClaim={...mp2,revision:co.list(stageDb,{now:stageNow}).revision,fields:{...mp2.fields,instrument_id:17,quantity:'4',operation_date:'2026-11-27',settlement_date:'2026-11-27'}};
  co.commit(stageDb,buyClaim,co.preview(stageDb,buyClaim,stageNow).approval,stageNow);
  await openOps('#/movimenti','Movimenti');await openOps('#/eventi','Eventi e condizioni');await eventClick('capital-pending');
  await eventFill({instrumentId:'17',date:'30/11/2026',reference:'Credito sintetico',source:'Emittente',reason:'Documento',account_1:'1',gross_1:'20',residual_1:'380',document_1:'Documento A',credit_1:'Credito A',fiscal_out_1:'400',fiscal_retained_1:'380',fiscal_return_1:'20',fiscal_ref_1:'Fiscale A'});
  await eventPreview(['confirmPending','confirmQuantityUnchanged','confirmCapitalReduction','confirmNotPreviouslyRecorded','zero_1']);await eventConfirm();
  assert.equal(require('../lib/custody-api').eventsOverview(stageDb).capitalReturns.find(t=>t.instrumentId===17).status,'pending');
  assert.equal(await ev('document.getElementById("app").textContent.includes("Da incassare")'),true);
  await eventClick('capital-receive');await eventFill({date:'01/12/2026',source:'Estratto',reason:'Incasso',received_1:'20',tax_1:'0',credit_1:'Incasso A'});
  await eventPreview(['confirmReceipt']);await eventConfirm();
  assert.equal(require('../lib/custody-api').eventsOverview(stageDb).capitalReturns.find(t=>t.instrumentId===17).status,'received');
  assert.equal(await ev('document.getElementById("app").textContent.includes("Incasso A")'),true);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: v3 pending capital claim and independent receipt form');

  const claimEventId=require('../lib/custody-api').eventsOverview(stageDb).capitalReturns.find(t=>t.instrumentId===17).legs[0].id;
  const beforeImpactCount=stageDb.prepare('SELECT count(*) n FROM audit_log').get().n;
  await eventClick('event-impact');await eventFill({movementId:String(claimEventId)});
  await ev('document.querySelector("#stage-event-form").requestSubmit()');
  await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Impatto della rettifica"'));
  assert.equal(await ev('document.getElementById("app").textContent.includes("Gambe protette")&&document.getElementById("app").textContent.includes("Nessuna modifica effettuata")&&!document.querySelector("#stage-event-confirm")'),true);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  await eventClick('event-counterfactual');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Simulazione della rettifica"'));
  assert.equal(await ev('document.getElementById("app").textContent.includes("Nessuna modifica effettuata")&&!document.querySelector("#stage-event-confirm")'),true);
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  await eventClick('impact-page');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Impatto della rettifica"'));
  assert.equal(stageDb.prepare('SELECT count(*) n FROM audit_log').get().n,beforeImpactCount);
  await eventClick('overview');await until(()=>ev('document.querySelector(".stage-head h1")?.textContent==="Eventi e condizioni"'));
  console.log('PASS: v3 read-only event correction impact view, no write or confirmation');





  pilotUI=true;
  await openOps('#/dispositivi','Dispositivi');
  assert.equal(await ev('document.getElementById("app").textContent.includes("Collaudo remoto")&&document.getElementById("app").textContent.includes("Computer sintetico")&&document.getElementById("app").textContent.includes("Dati di mercato:")'),true);
  assert.equal(await ev('document.querySelector("[data-fiscal-validity=expiring]")?.textContent.includes("31/12/2026")'),true);
  assert.equal(await ev('document.querySelector("[data-archive-capacity=near_limit]")?.textContent.includes("28 / 32 MiB")'),true);
  await ev('document.querySelector("[data-stage-action=device-invite]").click()');
  await until(()=>ev('document.getElementById("device-invite-code")?.textContent.includes("SYNTH123")'));
  await ev('(()=>{const f=document.querySelector("[data-device-revoke]");f.elements.confirm.checked=true;f.requestSubmit()})()');
  await until(()=>ev('!document.querySelector("[data-device-revoke]")&&document.querySelector(".stage-head h1")?.textContent==="Dispositivi"'));
  assert.equal(pilotDevices.length,1);assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  console.log('PASS: pilot device management UI, one-time invitation, explicit revocation and market runtime status');
  pilotUI=false;
  await send('Page.navigate',{url:base+'/accesso'});await until(()=>ev('!!document.getElementById("enter")'));
  assert.equal(await ev('document.documentElement.scrollWidth<=innerWidth+1'),true);
  for(const f of ['private/app.html','private/app.js','public/login.html','public/ui-feedback.js'])assert.equal(/\p{Extended_Pictographic}/u.test(fs.readFileSync(path.join(root,f),'utf8')),false,f);
  assert.deepEqual(errors,[]);console.log('PASS: login layout, no emoji and no uncaught browser exceptions');
 }finally{ws?.close();chrome?.kill();server.close();await wait(500);fs.rmSync(profile,{recursive:true,force:true});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
