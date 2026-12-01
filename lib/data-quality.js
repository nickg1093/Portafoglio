'use strict';
// A diagnostic snapshot, not an attestation, repair or market acquisition.
// Every check is independent; failure is explicit and never rendered as green.
const {date}=require('./market-store');
const {sessionDate,querySummary}=require('./portfolio-summary');
const {list:movements}=require('./movement-register');
const {list:cash}=require('./liquidity');
const {dashboard:fiscal}=require('./fiscal-register');
const {list:calendar}=require('./financial-calendar');
const {report:history}=require('./portfolio-history');
const {list:settings}=require('./management-settings');
const {info:exchange}=require('./portfolio-exchange');
const {borsaSpec,priceKey}=require('./market/quotes');
const AREA={integrity:'Integrità archivio',accounting:'Contabilità',market:'Mercati e obbligazioni',cash:'Liquidità',fiscal:'Fiscalità',calendar:'Calendario',history:'Storico e rendimenti',settings:'Impostazioni',imports:'Importazioni',storage:'Persistenza'};
const ROUTES={integrity:'#/movimenti',accounting:'#/movimenti',market:'#/strumenti',cash:'#/liquidita',fiscal:'#/fisco',calendar:'#/calendario',history:'#/storico',settings:'#/impostazioni',imports:'#/scambio',storage:'#/impostazioni'};
const limits=[
 ['market-history','Serie storiche mancanti','Recupero da fonti autorizzate; niente interpolazione.','11','history'],
 ['coefficients','Coefficienti e ratei non verificati','Completare fonti ufficiali e condizioni contrattuali.','11','market'],
 ['twr','TWR esatto con flussi','Checkpoint pre-flusso documentati, con ordine e versione del registro.','11','history'],
 ['benchmark','Benchmark total return','Serie compatibili, continuità societaria e proventi reinvestiti.','11','history'],
 ['gross','Patrimonio lordo storico','Serie distinta ante imposte e bollo, non derivata dai saldi netti.','11','history'],
 ['tax-period','Fiscalità dal 2027','Verifica normativa prima di estendere il motore.','Da pianificare','fiscal'],
 ['tax-pools','Rapporti fiscali condivisi e trasferimenti di minus','Modello di rapporto separato dai singoli conti e prova documentale.','Da pianificare','fiscal'],
 ['dividends','Dividendi futuri','Annunci attendibili, non date stimate come confermate.','Da pianificare','calendar'],
 ['fees','Commissioni percentuali e a scaglioni','Tariffari con validità temporale; gli importi fissi attuali restano ipotesi.','Da pianificare','settings'],
 ['bank-import','Estratti conto e giroconti importabili','Mappature specifiche e riconciliazione, senza aggirare il registro.','Da pianificare','imports'],
 ['persistence','Persistenza remota, backup e ripristino','Archivio patrimoniale cifrato, audit e prova di restore; cache mercato distinta.','10','storage'],
 ['scheduler','Acquisizioni e continuità server','Scheduler, retry e controlli di funzionamento effettivi.','10','storage'],
 ['reconcile','Riconciliazione patrimonio reale','Confronto integrale con Excel ed estratti conto, senza sostituire dati ignoti.','11','integrity'],
 ['production','Collaudo Render e sicurezza','Test RAM, riavvio, autenticazione, stabilità e pubblicazione.','11–12','storage']
].map(([id,title,action,phase,area])=>({id,title,action,phase,area,route:ROUTES[area]}));
const today=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
const shift=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const zero=v=>typeof v==='string'&&/^[-+]?0+(?:\.0+)?$/.test(v);
function inspect(db,{now=new Date().toISOString()}={}){
 const asOf=today(now),issues=[],checks=[],metrics={},coverage={};
 let marketDate=null;try{marketDate=sessionDate(now);}catch{}
 function issue(area,id,severity,title,detail,count=null,examples=[],route=ROUTES[area]){
  issues.push({area,id,severity,title,detail,count,examples:examples.slice(0,12),route});
 }
 function check(area,fn){
  const before=issues.length;
  try{const result=fn();checks.push({area,label:AREA[area],status:issues.length===before?'checked':'attention'});return result;}
  catch{issue(area,area+'-unavailable','blocking','Controllo non completato','Verifica non disponibile: non interpretare l’assenza di risultati come assenza di anomalie.');checks.push({area,label:AREA[area],status:'unavailable'});return null;}
 }
 function grouped(area,id,severity,title,detail,rows,map=x=>x){
  if(rows.length)issue(area,id,severity,title,detail,rows.length,rows.slice(0,12).map(map));
 }
 const mref=m=>({label:'Movimento '+m.id,date:m.operation_date??m.fields?.operation_date??null,route:'#/movimenti/'+m.id});
 const fref=r=>({label:'Movimento '+r.movementId,date:r.fiscalDate,route:'#/movimenti/'+r.movementId});
 const pref=p=>({label:p.ticker,date:p.priceDate??null,route:'#/strumenti/'+p.id});
 const n=t=>db.prepare('SELECT count(*) n FROM '+t).get().n;
 const integrity=check('integrity',()=>{
  const schema=db.prepare('PRAGMA user_version').get().user_version;
  metrics.schema=schema;
  if(schema!==2)throw Error('SCHEMA');
  const quick=db.prepare('PRAGMA quick_check(1)').all(),foreign=db.prepare('PRAGMA foreign_key_check').iterate();
  let foreignCount=0;for(const _ of foreign){foreignCount++;if(foreignCount>=101)break;}
  if(quick.length!==1||quick[0].quick_check!=='ok')issue('integrity','sqlite-integrity','blocking','Integrità SQLite non confermata','Non eseguire scritture prima di una verifica e di un backup valido.');
  if(foreignCount)issue('integrity','foreign-keys','blocking','Riferimenti SQLite incoerenti','Relazioni mancanti; conteggio limitato a 101.',foreignCount);
  metrics.instruments=n('instruments');metrics.movements=n('movements');metrics.accounts=n('accounts');metrics.marketObservations=n('market_observations');
  if(metrics.instruments>100||metrics.movements>2000||metrics.accounts>100)issue('integrity','archive-limit','blocking','Limite operativo archivio superato','I motori attuali supportano 100 strumenti, 100 conti e 2.000 movimenti.');
  else if(metrics.instruments>=90||metrics.movements>=1800||metrics.accounts>=90)issue('integrity','archive-near-limit','warning','Archivio vicino al limite operativo','Pianificare ampliamento e prove di carico prima di raggiungere il limite.');
  return quick.length===1&&quick[0].quick_check==='ok'&&!foreignCount&&metrics.instruments<=100&&metrics.movements<=2000&&metrics.accounts<=100;
 });
 if(integrity==null||metrics.schema!==2)return finish();
 const raw=db.prepare('SELECT * FROM movements ORDER BY operation_date,sequence_no LIMIT 2001').all(),master=db.prepare('SELECT * FROM instruments ORDER BY id LIMIT 101').all();
 const byId=new Map(master.map(i=>[i.id,i]));
 const trade=new Set(['Acquisto','Vendita','Rimborso']);
 const ledger=check('accounting',()=>{
  if(!integrity||raw.length>2000||master.length>100)throw Error('ARCHIVE_LIMIT');
  const r=movements(db),known=r.items.filter(m=>m.calculation.net!=null).length;
  coverage.movements={known,total:r.items.length,description:'Movimenti con flusso netto effettivo calcolabile'};
  grouped('accounting','missing-settlement','warning','Date valuta mancanti','La data operazione non sostituisce la data valuta nei saldi o nei rendimenti.',raw.filter(m=>m.settlement_date==null&&m.operation!=='Frazionamento'),mref);
  grouped('accounting','future-operation','blocking','Operazioni con data futura','Il registro dovrebbe contenere soltanto operazioni effettive.',raw.filter(m=>m.operation_date>asOf),mref);
  grouped('accounting','invalid-date','blocking','Date incoerenti','Data civile non valida o valuta precedente all’operazione.',raw.filter(m=>{try{date(m.operation_date);if(m.settlement_date!=null)date(m.settlement_date);return m.settlement_date!=null&&m.settlement_date<m.operation_date;}catch{return true;}}),mref);
  grouped('accounting','legacy-costs','warning','Costi storici derivati da formule Excel','Commissioni o Tobin non esplicitamente registrate: i valori archiviati non sono conferme dell’intermediario.',raw.filter(m=>m.import_batch_id!=null&&trade.has(m.operation)&&(m.commission_eur==null||m.tobin_eur==null)),mref);
  grouped('accounting','unknown-net','warning','Flussi netti effettivi incompleti','L’imposta non nota non viene sostituita da zero.',r.items.filter(m=>m.calculation.net==null),mref);
  grouped('accounting','missing-account','warning','Movimenti senza conto','La riconciliazione della liquidità può essere incompleta.',r.items.filter(m=>m.fields.account_id==null&&!zero(m.calculation.gross)),mref);
  if(!r.items.length)issue('accounting','empty-ledger','info','Registro privo di movimenti','Nessun movimento da riconciliare: non è una certificazione del patrimonio.');
  return r;
 });
 let summary=null;
 check('market',()=>{
  if(!marketDate)throw Error('CALENDAR');
  summary=querySummary(db,{now});
  const p=summary.positions;
  coverage.valuation={known:p.filter(x=>x.value!=null&&x.status==='verified').length,total:p.length,description:'Posizioni aperte valorizzate con stato verificato alla sessione'};
  coverage.availableValuation={known:summary.securities.covered,total:summary.securities.total,description:'Posizioni valorizzabili, incluse indicative'};
  grouped('market','quote-missing','blocking','Quotazioni mancanti alla sessione','Prezzi assenti o non utilizzabili alla data esatta.',p.filter(x=>x.priceStatus==='missing'||x.reason==='PRICE_MISSING'&&!['stale','conflict'].includes(x.priceStatus)),pref);
  grouped('market','quote-stale','blocking','Quotazioni obsolete','Il prezzo precedente è solo informativo, non sostituisce la sessione richiesta.',p.filter(x=>x.priceStatus==='stale'),pref);
  grouped('market','quote-conflict','blocking','Quotazioni in conflitto','Osservazioni verificate discordanti; riconciliare la fonte.',p.filter(x=>x.priceStatus==='conflict'),pref);
  grouped('market','indicative','warning','Valorizzazioni indicative','Prezzi o altri dati disponibili ma non pienamente verificati.',p.filter(x=>x.value!=null&&x.status!=='verified'),pref);
  grouped('market','bond-accrual','blocking','Ratei obbligazionari non disponibili','Condizioni, tassi o coefficienti necessari non verificati.',p.filter(x=>byId.get(x.id)?.quotation==='% nominale'&&x.rateo==null),pref);
  grouped('market','bond-index','blocking','Coefficienti di indicizzazione non disponibili','Titoli indicizzati senza coefficiente verificato alla sessione.',p.filter(x=>['BTP Italia','BTP€i'].includes(byId.get(x.id)?.structure)&&x.coefficient==null),pref);
  grouped('market','fx-missing','blocking','Cambi non disponibili','Cambio EUR richiesto alla stessa sessione.',p.filter(x=>x.reason==='FX_MISSING'),pref);
  grouped('market','other-valuation','blocking','Altre valorizzazioni incomplete','Verificare identità, quotazione e trattamento contrattuale.',p.filter(x=>x.value==null&&!['PRICE_MISSING','FX_MISSING','ACCRUAL_MISSING','INDEXATION_MISSING'].includes(x.reason)&&!['stale','conflict','missing'].includes(x.priceStatus)),pref);
  const mapped=master.filter(i=>{try{priceKey(borsaSpec(i));return true;}catch{return false;}});
  coverage.mapping={known:mapped.length,total:master.length,description:'Anagrafica con identità di mercato mappabile'};
  grouped('market','unmapped','warning','Identità di mercato non mappate','La mappatura non è una prova di disponibilità della quotazione.',master.filter(i=>!mapped.some(x=>x.id===i.id)),i=>({label:i.ticker,route:'#/strumenti/'+i.id}));
  const tasks=db.prepare('SELECT task_key,last_attempt,last_success,retry_after,failures FROM market_sync_state ORDER BY last_attempt DESC LIMIT 101').all();
  metrics.marketTasks=tasks.length;metrics.marketTasksTruncated=tasks.length>100;
  const failed=tasks.filter(x=>x.failures>0);
  grouped('market','sync-failure','warning','Acquisizioni con errori registrati','Stato locale del sincronizzatore, non verifica in tempo reale delle fonti.',failed,t=>({label:'Tentativo non riuscito',date:t.last_attempt.slice(0,10)}));
  if(!tasks.length)issue('market','sync-unobserved','info','Nessuno stato acquisizioni locale','Lo scheduler e la persistenza remota non sono verificati da questa schermata.');
  return summary;
 });
 check('cash',()=>{
  const r=cash(db,{now}),li=r.liquidity,accounts=li.accounts;
  coverage.cash={known:accounts.filter(a=>a.currency==='EUR'&&a.value!=null&&a.date===asOf&&a.status==='provisional').length,total:accounts.length,description:'Conti EUR con saldo disponibile alla data di oggi (indicativo)'};
  const cref=a=>({label:a.name,date:a.date,route:'#/liquidita'});
  grouped('cash','balance-conflict','blocking','Saldi in conflitto','Saldo osservato diverso da quello ricostruito.',accounts.filter(a=>a.status==='conflict'),cref);
  grouped('cash','balance-missing','blocking','Saldi incompleti o obsoleti','Conto non EUR, saldo assente, senza data o non attuale.',accounts.filter(a=>a.status!=='conflict'&&(a.value==null||a.date!==asOf||a.currency!=='EUR')),cref);
  grouped('cash','balance-negative','warning','Saldi negativi','Verificare fido e disponibilità effettiva.',accounts.filter(a=>a.value?.startsWith('-')&&!zero(a.value)),cref);
  if(!accounts.length)issue('cash','no-account','warning','Nessun conto registrato','Patrimonio complessivo non ricostruibile.');
  if(li.unassigned)issue('cash','unassigned-cash','blocking','Flussi non associati ai saldi iniziali','La liquidità aggregata non è completa.',li.unassigned);
  grouped('cash','transfer-conflict','blocking','Giroconti non riconciliati','Verificare coppie di trasferimenti e revisioni.',r.events.filter(e=>!e.valid),e=>({label:e.operation,date:e.date}));
  grouped('cash','pending-settlement','warning','Regolamenti pendenti oggi','Quantità a data operazione e cassa a data valuta non sono omogenee.',raw.filter(m=>m.operation_date<=asOf&&m.settlement_date!=null&&m.settlement_date>asOf),mref);
  if(marketDate)grouped('cash','pending-at-market','blocking','Regolamenti pendenti alla sessione patrimoniale','Il totale titoli più liquidità non è rappresentativo della stessa base temporale.',raw.filter(m=>trade.has(m.operation)&&m.operation_date<=marketDate&&m.settlement_date!=null&&m.settlement_date>marketDate),mref);
  return r;
 });
 check('fiscal',()=>{
  const r=fiscal(db,{now}),active=r.rows.filter(x=>!x.deferred);
  coverage.fiscal={known:active.filter(x=>x.status==='calculated').length,total:active.length,description:'Eventi elaborati senza segnalazioni dal motore fiscale; non certificati'};
  grouped('fiscal','tax-pending','warning','Eventi fiscali da riconciliare','Basi, profili, date o rapporti da documentare.',active.filter(x=>x.status==='pending'||x.status==='provisional'),fref);
  grouped('fiscal','tax-difference','blocking','Differenze tra imposte registrate e calcolate','Non sovrascrivere l’imposta effettiva; confrontare i documenti.',active.filter(x=>x.status==='reconcile'),fref);
  grouped('fiscal','tax-stale-evidence','warning','Evidenze fiscali da riconfermare','Il movimento o lo storico associato è cambiato.',r.rows.filter(x=>x.evidenceStatus==='stale'),fref);
  grouped('fiscal','tax-scope','warning','Zainetti non ricostruibili','Saldo o rapporto fiscale non documentato, bloccato o da riconfermare.',r.certificates.filter(x=>x.losses==null),x=>({label:x.name,route:'#/fisco/rapporto/'+x.accountId}));
  grouped('fiscal','tax-expiry','info','Minusvalenze in scadenza nell’anno','Residui ricostruiti, subordinati alla verifica documentale.',r.certificates.flatMap(c=>(c.losses??[]).filter(l=>l.expires===Number(asOf.slice(0,4))&&!zero(l.remaining)).map(l=>({label:c.name+' · '+l.year,route:'#/fisco/rapporto/'+c.accountId}))));
  grouped('fiscal','tax-deferred','warning','Eventi fiscali non elaborati','Regolamenti futuri o periodi non coperti dal motore.',r.rows.filter(x=>x.deferred),fref);
  if(r.imported.length)issue('fiscal','tax-legacy','info','Zainetti storici Excel separati','Osservazioni importate non certificate e non usate per compensazioni automatiche.',r.imported.length);
  if(asOf<'2021-01-01'||asOf>'2026-12-31')issue('fiscal','tax-outside','blocking','Periodo fiscale non verificato','Il motore non estende automaticamente le regole oltre il 2026.');
  return r;
 });
 check('calendar',()=>{
  const r=calendar(db,{now});
  coverage.calendar={known:r.totals.forecastKnown,total:r.totals.forecastCount,description:'Previsioni non condizionate con importo lordo disponibile'};
  grouped('calendar','contract-warning','warning','Condizioni contrattuali incomplete','Il calendario non presume importi futuri.',r.warnings,x=>({label:x}));
  grouped('calendar','calendar-pending','warning','Eventi registrati da confermare','Date valuta mancanti o future.',r.actual.filter(x=>x.status!=='recorded'),x=>({label:x.type,date:x.date,route:'#/movimenti/'+x.id}));
  grouped('calendar','calendar-match','warning','Corrispondenze tra previsione e movimento','Candidati da riconciliare, non incassi confermati automaticamente.',r.forecasts.filter(x=>['reconcile','past_due'].includes(x.status)),x=>({label:x.type,date:x.date}));
  if(r.totals.forecastKnown<r.totals.forecastCount)issue('calendar','forecast-amount','warning','Previsioni con importo sconosciuto','Proventi futuri non inventati.',r.totals.forecastCount-r.totals.forecastKnown);
  return r;
 });
 check('history',()=>{
  if(!marketDate||!ledger)throw Error('HISTORY');
  const first=raw.find(m=>m.instrument_id!=null&&m.operation_date<=marketDate)?.operation_date;
  if(!first){issue('history','history-empty','info','Nessuno storico da ricostruire','Servono operazioni e valorizzazioni.');return null;}
  let from=shift(marketDate,-365);if(first>from)from=first;
  if(from>=marketDate){issue('history','history-short','info','Intervallo storico insufficiente','Mancano almeno due date di riferimento.');return null;}
  const options={now,from,to:marketDate,frequency:'monthly'};
  const sec=history(db,{...options,scope:'securities'}),port=history(db,{...options,scope:'portfolio'});
  metrics.historyFrom=from;metrics.historyTo=marketDate;
  for(const [key,r] of [['securitiesHistory',sec],['portfolioHistory',port]]){
   coverage[key]={known:r.coverage.known,total:r.coverage.total,description:key==='securitiesHistory'?'Punti mensili titoli (campione fino a 12 mesi)':'Punti mensili patrimonio (campione fino a 12 mesi)'};
   if(r.coverage.known<r.coverage.total)issue('history',key+'-missing','warning',key==='securitiesHistory'?'Lacune nello storico titoli':'Lacune nello storico patrimonio','Campione mensile ed estremi esatti; non misura tutte le sedute.',r.coverage.total-r.coverage.known,r.points.filter(p=>p.value==null).slice(0,12).map(p=>({label:'Valore mancante',date:p.date})));
   for(const mode of ['net','gross'])for(const kind of ['xirr','twr']){
    const v=r.performance?.[mode]?.[kind];
    if(v?.value==null)issue('history',key+'-'+mode+'-'+kind,'info',(key==='securitiesHistory'?'Titoli':'Patrimonio')+' · '+kind.toUpperCase()+' '+(mode==='net'?'netto':'lordo')+' non disponibile',v?.reason??'Input non sufficienti.');
   }
  }
  return sec;
 });
 check('settings',()=>{
  const r=settings(db,{now}),p=r.settings.allocation.active?.policy;
  if(!p||p.weights.length!==r.classes.length||r.classes.some(c=>!p.weights.some(w=>w.key===c.key)))issue('settings','allocation-policy','warning','Obiettivi non confermati o incompleti','Definire il perimetro e i pesi di tutte le classi.');
  if(!r.settings.commission.active)issue('settings','commission-policy','info','Commissioni ipotetiche non configurate','Inserire importi espliciti in simulazione, anche zero se documentato.');
  if(Object.values(r.truncated).some(Boolean))issue('settings','settings-truncated','warning','Elenco impostazioni o fonti limitato','La consultazione non comprende tutte le righe.');
  return r;
 });
 check('imports',()=>{
  const r=exchange(db);
  metrics.legacyBatches=n('import_batches');metrics.incrementalBatches=db.prepare("SELECT count(*) n FROM audit_log WHERE entity='movement_import'").get().n;
  const orphan=db.prepare("SELECT m.id,m.operation_date FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row WHERE m.import_batch_id IS NOT NULL AND i.row_no IS NULL LIMIT 2001").all();
  grouped('imports','missing-import-cells','blocking','Righe importate senza origine archiviata','Ripristinare l’evidenza originale prima del ricalcolo.',orphan,mref);
  if(metrics.legacyBatches)issue('imports','legacy-reconciliation','info','Migrazione Excel da riconciliare','L’importazione non certifica la corrispondenza con gli estratti conto.',metrics.legacyBatches);
  return r;
 });
 check('storage',()=>{
  issue('storage','local-storage','warning','Archivio locale, durabilità remota non verificata','SQLite accessibile in questa sessione; nessuna attestazione di backup, ripristino, scheduler o persistenza su Render.');
 });
 return finish();
 function finish(){
  const order={blocking:0,warning:1,info:2};issues.sort((a,b)=>order[a.severity]-order[b.severity]||a.area.localeCompare(b.area)||a.id.localeCompare(b.id));
  const counts={blocking:0,warning:0,info:0};for(const i of issues)counts[i.severity]++;
  return {status:'ready',asOf,marketDate,generatedAt:now,areas:Object.entries(AREA).map(([id,label])=>({id,label,route:ROUTES[id]})),checks,metrics,coverage,counts,issues,limits,certified:false,storage:'sqlite_local'};
 }
}
module.exports={inspect};
