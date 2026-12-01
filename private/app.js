'use strict';
// Portafoglio — piattaforma di consultazione (sola lettura). Viste: #/ (panoramica), #/t/TICKER, #/movimenti, #/calendario, #/fisco
const eur = (v, d = 2) => v == null || isNaN(v) ? '–' : (Math.abs(v) < 0.005 ? 0 : v).toLocaleString('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: 'always' });
const pct = (v, d = 2) => v == null || isNaN(v) ? '–' : (v * 100).toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d }) + '%';
const sgn = (v) => (v > 0 ? '+' : '');
const cls = (v) => (v > 0.005 ? 'pos' : v < -0.005 ? 'neg' : '');
const num = (v, d = 4) => v == null ? '–' : v.toLocaleString('it-IT', { maximumFractionDigits: d, useGrouping: 'always' });
const dt = (s) => { if (!s) return '–'; const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s)); if(m)return m[3]+'/'+m[2]+'/'+m[1]; const d=new Date(s); return isNaN(d)?'–':d.toLocaleDateString('it-IT',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Rome'}); };
const tm = (s) => { if(!s)return '–'; const d=new Date(s);return isNaN(d)?'–':d.toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Europe/Rome'}); };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const COLORS = { A: 'var(--A)', O: 'var(--O)', C: 'var(--C)', M: 'var(--M)', L: 'var(--L)' };
const INC = ['Dividendo', 'Cedola', 'Premio fedeltà', 'Altro provento'];
const COST = ['Commissione/Spesa', 'Imposta di bollo'];
const tkLink = (tk) => tk ? `<a class="tk-link" href="#/t/${encodeURIComponent(tk)}">${esc(tk)}</a>` : '<span class="muted">portafoglio</span>';

let DATA = null, SUMMARY = null, summaryMode=devicePreferences().mode, summaryScope='portfolio';
const currentSection=()=>location.hash.replace(/^#\/?/,'').split('/')[0];
const homeRoute=()=>!currentSection()||currentSection()==='home';
const UI = { sim: { op: 'acquisto', tk: '', isin: '', quote: null, res: null, err: '' }, mvTipo: 'tutti', mvTk: '', mvAnno: '', mvShow: 60, range: 365, fiscoAnno: null };
const histCache = {};

// ---------------------------------------------------------------- caricamento
async function load(force,keep,button=null){return qualityRoute()?loadQuality(force,keep,button):exchangeRoute()?loadExchange(force,keep,button):settingsRoute()?loadSettings(force,keep,button):historyRoute()?loadPortfolioHistory(force,keep,button):fiscalRoute()?loadFiscal(force,keep,button):simulationRoute()?loadSimulation(force,keep,button):calendarRoute()?loadCalendar(force,keep,button):cashRoute()?loadCash(force,keep,button):movementRoute()?loadMovements(force,keep,button):catalogueRoute()?loadCatalogue(force,keep,button):homeRoute()?loadSummary(force,keep,button):loadLegacy(force,keep,button);}
async function loadLegacy(force, keep, button=null) {
 const finish=PortfolioUI.busy('data',force?'Aggiornamento prezzi e posizioni…':'Caricamento prezzi e posizioni…',button);
 if(!finish)return false;
 const app=document.getElementById('app');app.setAttribute('aria-busy','true');
 try {
  DATA=await PortfolioUI.request('/api/data'+(force?'?ricarica=1':''));
  route(keep);
  if(force)PortfolioUI.notify('Dati aggiornati.');
  return true;
 }catch(e){
  if(DATA){PortfolioUI.notify('Aggiornamento non riuscito. Restano visibili i dati precedenti.','error');}
  else if(!homeRoute())view('<div class="err" role="alert"><strong>Dati non disponibili.</strong><p>'+esc(e.message)+'</p></div><div class="actions"><button class="btn primary" data-act="reload">Riprova</button><button class="btn" data-act="upload">Carica il file Excel</button></div>');
  return false;
 }finally{app.removeAttribute('aria-busy');finish();}
}
function clearAll() { PortfolioControls.close(); document.getElementById('app').textContent = ''; DATA = null; SUMMARY=null; CATALOGUE=null; MOVEMENTS=null; CASH=null; CALENDAR=null; SIMULATION=null; FISCAL=null; HISTORY=null; SETTINGS=null; EXCHANGE=null; QUALITY=null; qualityFilters={}; exchangeFile=null; exchangePreview=null; historyQuery={}; fiscalFilter={}; simulationResult=null; simulationDraft=null; calendarFilter={}; calendarPeriod={}; cashFilter=''; movementFilters={}; catalogueQuery=''; }
function view(html) {
  const app = document.getElementById('app');
  app.innerHTML = html;
  paint(app);
  PortfolioControls.mount(app);
  app.querySelectorAll('.row .tk,.back a').forEach(el => { const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('class','ic sm');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');const use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','/ui-icons.svg#i-'+(el.matches('.back a')?'back':'chevron-right'));svg.append(use);if(el.matches('.back a'))el.prepend(svg);else el.append(svg); });
}
function paint(root) {
  root.querySelectorAll('[data-w]').forEach((el) => { el.style[el.classList.contains('seg') ? 'flexBasis' : 'width'] = el.dataset.w + '%'; });
  root.querySelectorAll('[data-l]').forEach((el) => { el.style.left = el.dataset.l + '%'; });
  root.querySelectorAll('[data-c]').forEach((el) => { el.style.background = COLORS[el.dataset.c] || 'var(--muted)'; });
}

// ---------------------------------------------------------------- router
function route(keep) {
  if(!qualityRoute())QUALITY=null;
  if(qualityRoute()){document.getElementById('app').dataset.view='qualita';setTab('qualita');if(QUALITY)renderQuality();else if(!PortfolioUI.isBusy('quality-load'))loadQuality(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(!exchangeRoute()){exchangeFile=null;exchangePreview=null;EXCHANGE=null;}
  if(exchangeRoute()){document.getElementById('app').dataset.view='scambio';setTab('scambio');if(EXCHANGE)renderExchange();else if(!PortfolioUI.isBusy('exchange-load'))loadExchange(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(settingsRoute()){document.getElementById('app').dataset.view='impostazioni';setTab('impostazioni');if(SETTINGS)renderSettings();else if(!PortfolioUI.isBusy('settings-load'))loadSettings(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(historyRoute()){document.getElementById('app').dataset.view='storico';setTab('storico');if(HISTORY)renderPortfolioHistory();else if(!PortfolioUI.isBusy('history-load'))loadPortfolioHistory(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(fiscalRoute()){document.getElementById('app').dataset.view='fisco';setTab('fisco');if(FISCAL)renderFiscal();else if(!PortfolioUI.isBusy('fiscal-load'))loadFiscal(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(simulationRoute()){document.getElementById('app').dataset.view='simula';setTab('simula');if(SIMULATION)renderSimulation();else if(!PortfolioUI.isBusy('simulation-load'))loadSimulation(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(calendarRoute()){document.getElementById('app').dataset.view='calendario';setTab('calendario');if(CALENDAR)renderCalendar();else if(!PortfolioUI.isBusy('calendar'))loadCalendar(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(cashRoute()){document.getElementById('app').dataset.view='liquidita';setTab('liquidita');if(CASH)renderCash();else if(!PortfolioUI.isBusy('cash'))loadCash(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(movementRoute()){document.getElementById('app').dataset.view='movimenti';setTab('movimenti');if(MOVEMENTS)renderMovementRegister();else if(!PortfolioUI.isBusy('movements'))loadMovements(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(catalogueRoute()){document.getElementById('app').dataset.view='strumenti';setTab('strumenti');if(CATALOGUE)renderCatalogue();else if(!PortfolioUI.isBusy('catalogue'))loadCatalogue(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(homeRoute()){document.getElementById('app').dataset.view='home';setTab('home');if(SUMMARY)renderHome();else if(!PortfolioUI.isBusy('summary'))loadSummary(false,keep);if(keep!==true)window.scrollTo(0,0);return;}
  if(!DATA){if(!PortfolioUI.isBusy('data')){view('<p class="skeleton" role="status">Caricamento vista precedente…</p>');loadLegacy(false,keep);}return;}
  let h;try { h=decodeURIComponent(location.hash.replace(/^#\/?/, '')); } catch { h=''; }
  const [sec, arg] = h.split('/');
  const current=sec==='t'?'home':['movimenti','calendario','fisco','simula'].includes(sec)?sec:'home';
  document.getElementById('app').dataset.view=sec==='t'&&arg?'instrument':current;
  setTab(current);
  if (sec === 't' && arg) renderInstrument(arg);
  else if (sec === 'movimenti') renderMovimenti();
  else if (sec === 'calendario') renderCalendario();
  else if (sec === 'fisco') renderFisco();
  else if (sec === 'simula') renderSimula(arg, h.split('/')[2]);
  else renderLegacyHome();
  if (keep !== true) window.scrollTo(0, 0);
}
function setTab(t) {
  document.querySelector('.nav-more')?.classList.toggle('is-current',['liquidita','calendario','simula','fisco','storico','impostazioni','scambio','qualita'].includes(t));
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (a.dataset.tab === t) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

// ---- Sintesi autonoma, formattazione decimale esatta.
function summaryDecimal(v,percent=false){
 if(v==null||!/^[-+]?\d+(?:\.\d{1,30})?$/.test(String(v)))return '–';
 const s=String(v),[a,b='']=s.replace(/^[-+]/,'').split('.'),n=BigInt(a+b)*(percent?10000n:100n),d=10n**BigInt(b.length),c=(n+d/2n)/d;
 const sign=s.startsWith('-')&&c!==0n?'−':'',whole=(c/100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,'.'),fraction=(c%100n).toString().padStart(2,'0');
 return sign+whole+','+fraction+(percent?'%':' €');
}
const summaryClass=v=>v==null?'':/^[-]/.test(v)?'neg':/^[+]?0(?:\.0+)?$/.test(v)?'':'pos';
const summaryIcon=n=>'<svg class="ic sm" aria-hidden="true" focusable="false"><use href="/ui-icons.svg#i-'+n+'"/></svg>';
const summaryStatus=s=>({verified:'Verificato',calculated:'Calcolato',provisional:'Indicativo',stale:'Ultimo disponibile',undated:'Data non nota',missing:'Non disponibile',unavailable:'Non disponibile',conflict:'Da verificare'})[s]??'Da verificare';
const summarySource=s=>({BORSA_LAST:'Borsa Italiana',BORSA_REFERENCE:'Borsa Italiana',AUTHORIZED_HISTORY:'Storico autorizzato',BROKER_EXPORT:'Intermediario'})[s]??'';
function summaryRow(label,v){return '<dt>'+esc(label)+'</dt><dd class="num">'+summaryDecimal(v)+'</dd>';}
function summaryRate(v){return '<span class="num '+summaryClass(v?.value)+'">'+summaryDecimal(v?.value,true)+'</span><small class="muted">'+esc(summaryStatus(v?.status??'missing'))+'</small>';}
async function loadSummary(force,keep,button=null){
 const finish=PortfolioUI.busy('summary',force?'Aggiornamento sintesi…':'Caricamento patrimonio e rendimenti…',button);if(!finish)return false;
 const app=document.getElementById('app');app.setAttribute('aria-busy','true');
 if(!SUMMARY&&homeRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Caricamento patrimonio e rendimenti…</p>');
 try{
  SUMMARY=await PortfolioUI.request('/api/summary');
  if(homeRoute()){app.dataset.view='home';setTab('home');renderHome();if(keep!==true)window.scrollTo(0,0);}
  if(force)PortfolioUI.notify(SUMMARY.status==='ready'?'Sintesi aggiornata.':'Archivio gestionale non ancora collegato.',SUMMARY.status==='ready'?'success':'info');
  return SUMMARY.status==='ready';
 }catch(e){if(homeRoute()){if(SUMMARY){renderHome();PortfolioUI.notify('Aggiornamento non riuscito. Restano visibili i dati precedenti.','error');}else view('<section class="block dashboard-full"><h2>Sintesi non disponibile</h2><p>Riprova tra poco.</p><button class="btn primary" data-act="reload">Riprova</button> <a class="btn" href="#/legacy">Vista precedente</a></section>');}return false;}
 finally{app.removeAttribute('aria-busy');finish();}
}
function renderHome(){
 const d=SUMMARY;if(!d)return;
 const actions='<div class="summary-toolbar"><button class="btn primary" data-act="reload">'+summaryIcon('refresh')+' Aggiorna</button><a class="btn" href="#/qualita">'+summaryIcon('alert')+' Qualità dei dati</a><a class="btn" href="#/legacy">Vista precedente '+summaryIcon('chevron-right')+'</a><form method="post" action="/logout"><button class="btn">'+summaryIcon('logout')+' Esci</button></form></div>';
 if(d.status!=='ready'){view('<h1 class="page">Sintesi</h1><header class="hero"><p class="label">Patrimonio complessivo</p><p class="total">–</p><p class="meta">Archivio gestionale non ancora collegato.</p></header><section class="block dashboard-full"><h2>Dati non disponibili</h2><p>La sintesi autonoma richiede il database del portafoglio. La vista precedente rimane disponibile.</p></section>'+actions);return;}
 const s=d.securities,t=d.tax,groups=d.performance?.groups??{};
 const options=[['portfolio','Patrimonio'],['securities','Investimenti'],...d.allocation.filter(a=>a.kind!=='cash').map(a=>['class:'+a.key,a.name]),...d.positions.map(p=>['instrument:'+p.id,p.ticker])];
 if(!options.some(o=>o[0]===summaryScope))summaryScope='portfolio';
 const perf=groups[summaryScope]?.[summaryMode];
 const info=d.warnings.length?'<details class="summary-details"><summary>'+summaryIcon('alert')+' Dati da verificare ('+d.warnings.length+') '+summaryIcon('chevron-down')+'</summary><ul>'+d.warnings.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul><a class="btn" href="#/qualita">Apri diagnostica</a></details>':'';
 view('<h1 class="page">Sintesi patrimoniale</h1><header class="hero"><p class="label">Patrimonio complessivo</p><p class="total num">'+summaryDecimal(d.total)+'</p><p class="meta">'+dt(d.asOf)+' · '+summaryStatus(d.totalStatus)+'</p><div class="summary-kpis"><div><small>Investimenti</small><strong>'+summaryDecimal(s.value)+'</strong><small>'+s.covered+'/'+s.total+' posizioni valorizzate</small></div><div><small>Liquidità</small><strong>'+summaryDecimal(d.liquidity.value)+'</strong><small>'+summaryStatus(d.liquidity.status)+'</small></div><div><small>Costo di carico</small><strong>'+summaryDecimal(s.cost)+'</strong><small>Posizioni aperte</small></div></div>'+(s.value==null&&s.covered?'<p class="note">Controvalore parziale: '+summaryDecimal(s.partial)+'</p>':'')+info+'</header>'+
 '<section class="block dashboard-half"><h2>Allocazione</h2><p class="note">'+(d.allocationBasis==='portfolio'?'Patrimonio con liquidità.':'Peso sui soli titoli, liquidità esclusa.')+(d.allocationPolicy?' Obiettivi in vigore dal '+dt(d.allocationPolicy.validFrom):' Obiettivi non confermati per il perimetro.')+'</p><div class="summary-allocation">'+d.allocation.map(a=>'<div class="summary-allocation-row"><span>'+esc(a.name)+'</span><strong>'+summaryDecimal(a.weight,true)+'</strong><small>'+summaryDecimal(a.value)+(a.target!=null?' · obiettivo '+summaryDecimal(a.target,true):'')+'</small></div>').join('')+'</div><a class="btn" href="#/impostazioni">Gestisci obiettivi '+summaryIcon('chevron-right')+'</a></section>'+
 '<section class="block dashboard-half"><h2>Rendimenti</h2><div class="summary-controls"><label>Perimetro<select data-act="summaryscope">'+options.map(([k,n])=>'<option value="'+esc(k)+'"'+(k===summaryScope?' selected':'')+'>'+esc(n)+'</option>').join('')+'</select></label><div class="summary-mode" role="group" aria-label="Tipo rendimento">'+['net','estimated','gross'].map(m=>'<button class="chip" data-act="summarymode" data-k="'+m+'" aria-pressed="'+(m===summaryMode)+'">'+(m==='net'?'Netto effettivo':m==='estimated'?'Netto stimato':'Lordo')+'</button>').join('')+'</div></div><div class="summary-rates"><div><small>TIR annuo (XIRR)</small>'+summaryRate(perf?.xirr)+'</div><div><small>TWR del periodo</small>'+summaryRate(perf?.twr)+'</div></div><p class="note">'+(d.performance?dt(d.performance.period.start)+' – '+dt(d.performance.period.end):'Storico non sufficiente')+'</p><p class="note">Lordo prima delle imposte sul reddito e del bollo, dopo i costi di negoziazione. Netto effettivo senza imposte stimate; netto stimato solo come scenario. I costi storici derivati da Excel restano indicativi.</p><a class="btn" href="#/storico">Analizza storico e rendimenti '+summaryIcon('chevron-right')+'</a></section>'+
 '<section class="block dashboard-full"><h2>Posizioni aperte</h2><a class="btn" href="#/strumenti">Tutti gli strumenti '+summaryIcon('chevron-right')+'</a>'+ (d.positions.length?d.positions.map(p=>'<details class="summary-position summary-details"><summary><span><strong>'+esc(p.ticker)+'</strong><small>'+esc(p.name)+'</small></span><span class="summary-position-value"><strong>'+summaryDecimal(p.value)+'</strong><small>'+summaryStatus(p.status)+'</small></span>'+summaryIcon('chevron-down')+'</summary><dl class="kv">'+summaryRow('Costo di carico',p.cost)+summaryRow('Plus/minus latente',p.unrealized)+summaryRow('Proventi lordi',p.proceedsGross)+summaryRow('Proventi netti registrati',p.proceedsNet)+'</dl><p class="note">'+(p.priceDate?'Prezzo del '+dt(p.priceDate)+(p.priceAt?', '+tm(p.priceAt):'')+' · '+summaryStatus(p.priceStatus)+' · '+esc(summarySource(p.source)):'Quotazione non disponibile')+'</p></details>').join(''):'<p class="note">Nessuna posizione aperta.</p>')+'</section>'+
 '<section class="block dashboard-half"><h2>Fiscalità '+esc(t.year)+'</h2><dl class="kv">'+summaryRow('Imposte registrate',t.actual)+summaryRow('Imposte calcolate (indicative)',t.estimated)+summaryRow('Tobin tax registrata',t.ftt)+summaryRow('Bollo registrato',t.stamp)+'<dt>Minusvalenze</dt><dd>Per rapporto fiscale</dd>'+'</dl><p class="note">'+(t.pending==null?'Fiscalità non riconciliata':t.pending+' operazioni da riconciliare · '+(t.reconcile??0)+' differenze')+'</p><a class="btn" href="#/fisco">Dettaglio fiscale '+summaryIcon('chevron-right')+'</a></section>'+
 '<section class="block dashboard-half"><h2>Liquidità</h2><a class="btn" href="#/liquidita">Gestisci conti '+summaryIcon('chevron-right')+'</a>'+ (d.liquidity.accounts.length?d.liquidity.accounts.map(a=>'<div class="summary-allocation-row"><span>'+esc(a.name)+'</span><strong>'+ (a.currency==='EUR'?summaryDecimal(a.value):esc(a.value??'–')+' '+esc(a.currency))+'</strong><small>'+dt(a.date)+' · '+summaryStatus(a.status)+'</small></div>').join(''):'<p class="note">Nessun conto registrato.</p>')+'<p class="note">Saldi osservati o ricostruiti dai movimenti registrati; verificare con gli estratti conto.</p></section>'+
 '<section class="block dashboard-full"><h2>Storico patrimoniale registrato</h2>'+(d.history.length?'<details class="summary-details"><summary>Ultime '+d.history.length+' rilevazioni '+summaryIcon('chevron-down')+'</summary>'+d.history.map(r=>'<div class="summary-allocation-row"><span>'+dt(r.date)+'</span><strong>'+summaryDecimal(r.total)+'</strong><small>Indicativo</small></div>').join('')+'</details>':'<p class="note">Valorizzazioni storiche non disponibili.</p>')+'</section>'+actions);
}

// ---------------------------------------------------------------- panoramica
function renderLegacyHome() {
  const d = DATA, k = d.kpi;
  const [int, cent] = eur(k.patrimonio, 2).split(',');
  const classi = Object.entries(d.classi).filter(([, c]) => c.valore > 0 || c.target > 0);
  let acc = 0;
  const ticks = classi.map(([, c]) => { acc += c.target; return acc; }).slice(0, -1);
  const pos = d.posizioni;
  const maxW = Math.max(...pos.map((p) => p.peso), 0.0001);
  const fromExcel = pos.filter((p) => /Excel/.test(p.fonte)).length;
  view(`<div class="banner" role="status">Vista precedente · dati da Excel. <a href="#/">Torna alla sintesi SQLite</a></div>${normBanner()}
  <header class="hero">
    <p class="label">Patrimonio totale</p>
    <p class="total num">${int}<span class="cent">,${(cent || '00').replace(/\s*€/, '')} €</span></p>
    ${k.varGiorno != null ? `<p class="today num ${cls(k.varGiorno)}">${sgn(k.varGiorno)}${eur(k.varGiorno)} oggi</p>` : ''}
    <p class="meta">Prezzi delle ${tm(d.aggiornato)}, posizioni da ${esc(d.origine)}.${fromExcel ? ` <span class="warn">${fromExcel} ${fromExcel === 1 ? 'prezzo preso' : 'prezzi presi'} dall'Excel.</span>` : ''}</p>
  </header>

  <div class="alloc" aria-label="Allocazione rispetto ai target">
    <div class="strip">${classi.map(([c, v]) => `<div class="seg" data-w="${(v.peso * 100).toFixed(2)}" data-c="${c}" title="${esc(v.nome)}"></div>`).join('')}</div>
    <div class="ticks">${ticks.map((t) => `<span class="tick" data-l="${(t * 100).toFixed(2)}"></span>`).join('')}</div>
    <div class="legend">${classi.map(([c, v]) => `
      <span class="sw" data-c="${c}"></span><span>${esc(v.nome.replace(/^\w — /, ''))}</span>
      <span class="num">${pct(v.peso)}</span><span class="t num">${v.target ? 'obiettivo ' + pct(v.target, Math.round(v.target * 1000) % 10 ? 1 : 0) : ''}</span>`).join('')}</div>
    <p class="note">Le tacche segnano dove finirebbe ogni classe se fossi esattamente sui target.</p>
  </div>

  <section class="block dashboard-half">
    <h2>Se vendessi tutto oggi</h2>
    <dl class="kv">
      <dt>Incasso netto</dt><dd class="big num">${eur(k.incassoNetto)}</dd>
      <dt>Guadagno complessivo netto (posizioni aperte)</dt><dd class="num ${cls(k.guadagnoTot)}">${sgn(k.guadagnoTot)}${eur(k.guadagnoTot)}</dd>
      <dt>Plus/minus latente</dt><dd class="num ${cls(k.pl)}">${sgn(k.pl)}${eur(k.pl)} (${pct(k.plp)})</dd>
      <dt>Tasse da pagare</dt><dd class="num">${eur(k.tasseTot)}</dd>
      <dt>Risparmiate con le minusvalenze</dt><dd class="num gold">${eur(k.tasseRisparmiate)}</dd>
      ${k.premi > 0.5 ? `<dt>Premi fedeltà persi</dt><dd class="num gold">${eur(k.premi)}</dd>` : ''}
    </dl>
  </section>

  <section class="block ${d.incassi.length ? 'dashboard-half' : 'dashboard-full'}">
    <h2>Posizioni</h2>
    ${pos.map((p) => `
    <a class="row" href="#/t/${encodeURIComponent(p.tk)}">
      <span class="tk">${esc(p.tk)}</span><span class="val num">${eur(p.mkt)}</span>
      <span class="nm">${esc(p.nome)}</span><span class="pl num ${cls(p.pl)}">${sgn(p.pl)}${eur(p.pl)} · ${pct(p.plp)}</span>
      <span class="bar"><i data-w="${(p.peso / maxW * 100).toFixed(1)}" data-c="${p.cls}"></i></span>
    </a>`).join('')}
  </section>

  ${d.incassi.length ? `<section class="block dashboard-half">
    <h2>Prossimi incassi</h2>
    ${eventList(d.incassi.slice(0, 5))}
    <p class="more"><a href="#/calendario">Tutto il calendario</a></p>
  </section>` : ''}

  <section class="block" id="dev">
    <h2>Dispositivi autorizzati</h2>
    <div id="devlist" class="note">Carico…</div>
    <div class="actions"><button class="btn" data-act="invite">Aggiungi un dispositivo</button></div>
    <div id="invite" class="hidden"></div>
  </section>

  <div class="actions">
    <button class="btn primary" data-act="reload">Aggiorna</button>
    <button class="btn" data-act="upload">Carica il file Excel</button>
    <form method="post" action="/logout"><button class="btn">Esci</button></form>
  </div>
  <footer><p>Prezzi da Yahoo Finance, Simple Tools for Investors e Borsa Italiana (in genere ritardati di 15 minuti o di fine giornata). Quantità, costi, proventi e minusvalenze arrivano dal file Excel. Stime informative: fanno fede le imposte applicate dal broker.</p></footer>`);
  loadDevices();
}

function normBanner() {
  const n = DATA.normativa;
  const dev = DATA.dispositiviNonSalvati ? `<div class="banner danger" role="alert"><strong>Dispositivo non ancora salvato sul server.</strong> Al prossimo spegnimento del servizio dovresti registrarlo di nuovo.
    Copia il valore qui sotto su Render → Environment → <strong>PASSKEYS</strong> → Save.
    <button class="btn" data-act="pkshow">Mostra il valore PASSKEYS</button><div id="pkbox"></div></div>` : '';
  if (!n || !n.daVerificare) return dev;
  return dev + `<div class="banner" role="status">Verifica aliquote, Tobin tax e bollo nel foglio Parametri dell'Excel${n.al ? ` (ultima verifica: ${dt(n.al)})` : ''}: è iniziato un nuovo anno o sono passati più di 6 mesi. Poi aggiorna la data "Normativa verificata al".</div>`;
}

function eventList(list) {
  return `<div class="inc">${list.map((c) => `<span class="d num">${dt(c.data)}</span><span>${esc(c.evento)} ${tkLink(c.tk)}${c.stima ? ' <em class="est">stima</em>' : ''}</span><span class="a num">${eur(c.netto)}</span>`).join('')}</div>`;
}

// ---------------------------------------------------------------- scheda strumento
function renderInstrument(tk) {
  const p = DATA.posizioni.find((x) => x.tk === tk);
  const mv = DATA.movimenti.filter((m) => m.tk === tk);
  const ev = DATA.incassi.filter((e) => e.tk === tk);
  const nome = p ? p.nome : DATA.nomi[tk] || tk;
  if (!p && !mv.length) { view(`<p class="back"><a href="#/">Portafoglio</a></p><div class="err">Strumento ${esc(tk)} non trovato.</div>`); return; }
  // proventi per anno
  const perAnno = {};
  for (const m of mv.filter((m) => INC.includes(m.op))) {
    const y = Number(dt(m.data).slice(-4));
    (perAnno[y] = perAnno[y] || { lordo: 0, netto: 0 });
    perAnno[y].lordo += m.importo || 0; perAnno[y].netto += m.flussoNetto || 0;
  }
  const anni = Object.keys(perAnno).sort();
  const maxP = Math.max(...anni.map((y) => perAnno[y].netto), 0.01);
  const unit = p && p.quot === '% nominale';
  view(`
  <p class="back"><a href="#/">Portafoglio</a></p>
  <header class="hero inst">
    <p class="label">${esc(p ? p.tipo : '')}${p && p.isin ? ' · ' + esc(p.isin) : ''}</p>
    <h1 class="inst-tk">${esc(tk)}</h1>
    <p class="inst-name">${esc(nome)}</p>
    ${p ? `<p class="total num small">${eur(p.mkt, 2)}</p>
    <p class="today num ${cls(p.pl)}">${sgn(p.pl)}${eur(p.pl, 2)} (${pct(p.plp)})${p.varGiorno != null ? ` <span class="${cls(p.varGiorno)}">· oggi ${sgn(p.varGiorno)}${eur(p.varGiorno, 2)}</span>` : ''}</p>` : '<p class="meta">Posizione chiusa.</p>'}
  </header>

  ${p ? `<section class="block" id="chart-block">
    <div class="chart-head"><h2>Prezzo</h2>
      <div class="chips" role="group" aria-label="Periodo">${[[30, '1M'], [91, '3M'], [182, '6M'], [365, '1A']].map(([d, l]) => `<button class="chip" data-act="range" data-d="${d}" aria-pressed="${UI.range === d}">${l}</button>`).join('')}</div></div>
    <div id="chart" class="chart"><p class="note">${unit ? 'Storico non disponibile per obbligazioni e certificati: prezzo attuale ' + num(p.prezzo) + '.' : 'Carico lo storico…'}</p></div>
  </section>

  <section class="block">
    <h2>Posizione</h2>
    <dl class="kv">
      <dt>Quantità${unit ? ' (nominale)' : ''}</dt><dd class="num">${num(p.qty)}</dd>
      <dt>Prezzo attuale</dt><dd class="num">${num(p.prezzo)}</dd>
      <dt>Prezzo medio di carico</dt><dd class="num">${num(p.pmc)}</dd>
      <dt>Controvalore</dt><dd class="num">${eur(p.ctv, 2)}</dd>
      ${p.rateo > 0.005 ? `<dt>Rateo maturato</dt><dd class="num">${eur(p.rateo, 2)}</dd>` : ''}
      <dt>Peso sul patrimonio</dt><dd class="num">${pct(p.peso)}</dd>
      <dt>Capitale versato</dt><dd class="num">${eur(p.vers, 2)}</dd>
      <dt>Proventi netti incassati</dt><dd class="num">${eur(p.prov, 2)}</dd>
      <dt>Risultato totale netto</dt><dd class="num ${cls(p.totale)}">${sgn(p.totale)}${eur(p.totale, 2)}</dd>
      ${p.tirn != null ? `<dt>Rendimento annuo (TIR) netto / lordo, dall'Excel</dt><dd class="num">${pct(p.tirn)} / ${pct(p.tirl)}</dd>` : ''}
    </dl>
    <p class="src">Prezzo da ${esc(p.fonte)}${p.ora ? ', ' + esc(dt(p.ora)) + (/Excel/.test(p.fonte) ? '' : ' ' + tm(p.ora)) : ''}.${p.errori && p.errori.length ? ` <span class="warn">${esc(p.errori.join('; '))}</span>` : ''}</p>
  </section>

  <section class="block">
    <h2>Se lo vendessi oggi</h2>
    <dl class="kv">
      <dt>Plus/minus (dopo commissione ${eur(p.comm, 2)})</dt><dd class="num ${cls(p.ctv - p.comm - p.cost - (p.scarto || 0))}">${sgn(p.ctv - p.comm - p.cost - (p.scarto || 0))}${eur(p.ctv - p.comm - p.cost - (p.scarto || 0), 2)}</dd>
      ${p.scarto > 0.005 ? `<dt>Scarto di emissione maturato (reddito di capitale)</dt><dd class="num">${eur(p.scarto, 2)}</dd>` : ''}
      ${p.rateo > 0.005 ? `<dt>Rateo incassato${p.rateoNonRecuperato > 0.005 ? ` (di cui ${eur(p.rateoNonRecuperato, 2)} già pagato in acquisto, non tassato)` : ''}</dt><dd class="num">${eur(p.rateo, 2)}</dd>` : ''}
      <dt>Tasse senza minusvalenze</dt><dd class="num">${eur(p.tasse, 2)}</dd>
      <dt>Tasse usando lo zainetto</dt><dd class="num gold">${eur(p.tasseZ, 2)}</dd>
      <dt>Incasso netto</dt><dd class="big num">${eur(p.nettoZ, 2)}</dd>
      ${p.premio > 0.5 ? `<dt>Premio fedeltà perso</dt><dd class="num gold">${eur(p.premio, 2)}</dd>` : ''}
      ${p.mng > 0.5 ? `<dt>Minusvalenza che si creerebbe (utilizzabile in futuro)</dt><dd class="num gold">${eur(p.mng, 2)}</dd>` : ''}
    </dl>
    <p class="note">${p.nat === 'Capitale' ? 'Guadagni da redditi di capitale: tassati al ' + pct(p.aliq) + ' e NON compensabili con le minusvalenze; un\'eventuale perdita invece genera minusvalenze.' : 'Redditi diversi: la plusvalenza si compensa con le minusvalenze' + (p.aliq < 0.2 ? ' (conta per il 48,08%, aliquota 12,5%).' : '.')}</p>
  </section>

  ${p.struttura ? strutturaSection(p) : ''}
  ${p.ytm ? yieldSection(p) : ''}

  <section class="block">
    <h2>Caratteristiche</h2>
    <dl class="kv">
      <dt>Fisco</dt><dd>${p.nat === 'Capitale' ? 'Redditi di capitale' : 'Redditi diversi'}, ${pct(p.aliq)}</dd>
      ${p.isinq && p.isinq !== p.isin ? `<dt>ISIN di quotazione</dt><dd class="num">${esc(p.isinq)}</dd>` : ''}
      <dt>Quotazione</dt><dd>${esc(p.quot)}${p.val !== 'EUR' ? ', ' + esc(p.val) + ' (cambio ' + num(p.fx) + ')' : ''}</dd>
      ${p.cpn && !p.struttura ? `<dt>Cedola corrente</dt><dd class="num">${pct(p.cpn, 2)} annua, ${p.frq} all'anno</dd>` : ''}
      ${p.scad ? `<dt>Scadenza</dt><dd class="num">${dt(p.scad, { day: '2-digit', month: 'long', year: 'numeric' })}</dd>` : ''}
      ${p.premPct ? `<dt>Premio fedeltà a scadenza</dt><dd class="num">${pct(p.premPct, 1)}</dd>` : ''}
      ${p.ci && p.ci !== 1 && !p.struttura ? `<dt>Coefficiente di indicizzazione</dt><dd class="num">${num(p.ci, 5)}</dd>` : ''}
      ${p.terPct ? `<dt>Costi correnti (TER), già nel prezzo</dt><dd class="num">${pct(p.terPct, 2)}, circa ${eur(p.ter)} l'anno</dd>` : ''}
    </dl>
    <div class="actions"><a class="btn" href="#/simula/acquisto/${encodeURIComponent(tk)}">Simula acquisto</a><a class="btn" href="#/simula/vendita/${encodeURIComponent(tk)}">Simula vendita</a></div>
  </section>` : ''}

  ${ev.length ? `<section class="block"><h2>Prossimi eventi</h2>${eventList(ev)}
    <p class="note">Totale previsto: ${eur(ev.reduce((s, e) => s + e.netto, 0))} netti.</p></section>` : ''}

  ${anni.length ? `<section class="block"><h2>Proventi per anno</h2>
    <div class="years">${anni.map((y) => `<span class="num">${y}</span><span class="ybar"><i data-w="${(perAnno[y].netto / maxP * 100).toFixed(1)}" data-c="${p ? p.cls : 'A'}"></i></span><span class="num a">${eur(perAnno[y].netto)}</span>`).join('')}</div>
    <p class="note">Importi netti (dopo ritenute). Totale lordo ${eur(anni.reduce((s, y) => s + perAnno[y].lordo, 0), 2)}.</p></section>` : ''}

  <section class="block"><h2>Movimenti (${mv.length})</h2>${movList([...mv], false)}</section>`);
  if (p && !unit) drawChart(tk, p);
}

let chartRequest=0;
async function drawChart(tk, p) {
  const box = document.getElementById('chart');if(!box)return;
  const requestId=String(++chartRequest);box.dataset.requestId=requestId;box.setAttribute('aria-busy','true');box.replaceChildren(PortfolioUI.icon('loading'),document.createTextNode(' Caricamento storico prezzi…'));
  try {
    const h = histCache[tk] || (histCache[tk] = await PortfolioUI.request('/api/history?tk='+encodeURIComponent(tk)));
    if(!box.isConnected||box.dataset.requestId!==requestId)return;
    if (!h || !h.punti || h.punti.length < 2) { box.innerHTML = `<p class="note">Storico non disponibile: prezzo attuale ${num(p.prezzo)}.</p>`; return; }
    const cut = Date.now() - UI.range * 86400000;
    const pts = h.punti.filter((x) => x[0] >= cut);
    if (pts.length < 2) { box.innerHTML = '<p class="note">Dati insufficienti per questo periodo.</p>'; return; }
    const pmcLocal = p.pmc * (p.fx || 1) / (p.ci || 1); // PMC in valuta di quotazione
    const ys = pts.map((x) => x[1]).concat([pmcLocal]);
    const min = Math.min(...ys), max = Math.max(...ys), pad = (max - min) * 0.08 || 1;
    const W = 340, H = 150, x0 = pts[0][0], x1 = pts[pts.length - 1][0];
    const X = (t) => ((t - x0) / (x1 - x0)) * W, Y = (v) => H - ((v - min + pad) / (max - min + 2 * pad)) * H;
    const path = pts.map((q, i) => `${i ? 'L' : 'M'}${X(q[0]).toFixed(1)},${Y(q[1]).toFixed(1)}`).join('');
    const first = pts[0][1], last = pts[pts.length - 1][1], ch = last / first - 1;
    const color = ch >= 0 ? 'var(--gain)' : 'var(--loss)';
    box.innerHTML = `
      <svg viewBox="0 0 ${W} ${H + 18}" role="img" aria-label="Andamento del prezzo, ${ch >= 0 ? 'in rialzo' : 'in calo'} del ${pct(Math.abs(ch))}">
        <line x1="0" x2="${W}" y1="${Y(pmcLocal).toFixed(1)}" y2="${Y(pmcLocal).toFixed(1)}" stroke="var(--gold)" stroke-dasharray="4 4" stroke-width="1.2"/>
        <path d="${path}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
        <text x="0" y="${H + 14}" class="axis">${dt(x0, { month: 'short', year: '2-digit' })}</text>
        <text x="${W}" y="${H + 14}" class="axis" text-anchor="end">${dt(x1, { day: '2-digit', month: 'short' })}</text>
      </svg>
      <p class="chart-legend"><span class="num ${cls(ch)}">${sgn(ch)}${pct(ch)} nel periodo</span> · min ${num(Math.min(...pts.map((q) => q[1])), 2)} · max ${num(Math.max(...pts.map((q) => q[1])), 2)} · <span class="gold">tratteggio = tuo prezzo medio ${num(pmcLocal, 2)}</span></p>
      <p class="src">Chiusure giornaliere da Yahoo Finance (${esc(h.simbolo)}).</p>`;
  } catch { if(box.isConnected&&box.dataset.requestId===requestId)box.innerHTML = '<p class="note">Storico non disponibile.</p>'; } finally {if(box.dataset.requestId===requestId)box.removeAttribute('aria-busy');}
}

const STRUTT_INFO = {
  'Fisso': 'Cedola fissa. Rateo ACT/ACT (giorni effettivi sul periodo cedolare).',
  'Step-up': 'Cedola crescente secondo il piano di emissione. Rateo ACT/ACT con il tasso del periodo in corso.',
  'Zero coupon': 'Nessuna cedola: il guadagno è la differenza tra 100 e il prezzo pagato. Nessun rateo.',
  'BOT': 'Buono ordinario del Tesoro: nessuna cedola, rendimento da sconto. Convenzione MEF ACT/360.',
  'BTP Italia': 'Indicizzato all\'inflazione italiana (FOI senza tabacchi). Ogni semestre: cedola reale × coefficiente e rivalutazione del capitale, entrambe con minimo 1. Prezzo quotato reale: controvalore = prezzo × coefficiente.',
  'BTP€i': 'Indicizzato all\'inflazione europea (HICP ex tabacco). Cedole sul capitale rivalutato; capitale rivalutato pagato a scadenza con minimo 100.',
  'CCTeu': 'Tasso variabile: Euribor 6 mesi + spread, rateo ACT/360. Le cedole future non sono note: stimate uguali a quella in corso.',
  'Variabile': 'Tasso variabile: cedola in corso; le future sono stimate uguali.',
};
const mese = (k) => { const m=/^(\d{4})-(\d{2})$/.exec(String(k));return m?m[2]+'/'+m[1]:'–'; };
function strutturaSection(p) {
  const s = p.struttura, c = s.ci;
  return `<section class="block">
    <h2>Struttura del titolo</h2>
    <dl class="kv">
      <dt>Struttura</dt><dd>${esc(s.struttura)}</dd>
      ${s.periodo ? `<dt>Periodo cedolare</dt><dd class="num">${dt(s.periodo.da)} – ${dt(s.periodo.a)}</dd>` : ''}
      ${s.tassoCorrente ? `<dt>Tasso${c ? ' reale' : ''}</dt><dd class="num">${pct(s.tassoCorrente, 2)} annuo, ${p.frq} cedole l'anno</dd>` : ''}
      ${s.giorni ? `<dt>Rateo su 100 <small class="muted">${esc(s.convenzione)}, ${s.giorni}/${s.convenzione === 'ACT/360' ? 360 : s.giorniPeriodo} gg</small></dt><dd class="num">${num(s.rateoReale, 5)}${c ? ' reale → ' + num(s.rateo, 5) : ''}</dd>` : ''}
      ${c ? `<dt>Coeff. indicizzazione <small class="muted">valuta ${dt(DATA.dataValuta)}</small></dt><dd class="num">${num(c.ci, 5)}${c.fonte !== 'calcolato' ? ' <em class="est">' + esc(c.fonte) + '</em>' : ''}</dd>
        ${c.ni ? `<dt>Numero indice ${esc(s.indice)}</dt><dd class="num">${num(c.ni, 5)} / base ${num(c.niBase, 5)}</dd><dt>Mesi ${esc(s.indice)} usati</dt><dd class="num">${esc((c.mesi || []).map(mese).join(' e '))}</dd>` : ''}
        ${c.avviso ? `<dt>Attenzione</dt><dd class="warn">${esc(c.avviso)}</dd>` : ''}` : ''}
      ${s.piano && s.piano.length ? `<dt>Piano cedolare</dt><dd>${s.piano.map((x) => `${pct(x.tasso, 2)} ${x.dal ? 'dal ' + dt(x.dal) : ''}${x.al ? ' al ' + dt(x.al) : ' a scadenza'}`).join('<br>')}</dd>` : ''}
      ${s.emis ? `<dt>Godimento</dt><dd class="num">${dt(s.emis)}${s.pEmis ? ', prezzo di emissione ' + num(s.pEmis, 3) : ''}</dd>` : ''}
      ${s.put ? `<dt>Rimborso anticipato possibile</dt><dd class="num">${dt(s.put)}</dd>` : ''}
    </dl>
    <p class="note">${esc(STRUTT_INFO[s.struttura] || '')}${c ? ' Coefficiente = numero indice del giorno / numero indice di inizio ' + (s.struttura === 'BTP Italia' ? 'cedola' : 'godimento') + ', formula MEF (troncato alla 6ª e arrotondato alla 5ª cifra).' : ''}</p>
  </section>`;
}

function yieldSection(p) {
  const y = p.ytm;
  const row = (lab, o, cls2 = '') => o && (o.lordo != null || o.netto != null) ? `<span class="${cls2}">${lab}${o.stima ? ' <em class="est">stima</em>' : ''}</span><span class="num">${o.lordo != null ? pct(o.lordo, 2) : '–'}</span><span class="num">${o.netto != null ? pct(o.netto, 2) : '–'}</span>` : '';
  const ref = !y.reale && y.stfi ? ['Simple Tools for Investors', y.stfi] : !y.reale && y.borsaItaliana ? ['Borsa Italiana', y.borsaItaliana] : null;
  const c = y.calcolato;
  const dl = ref && ref[1].lordo != null ? Math.abs(ref[1].lordo - c.lordo) : null;
  const dn = ref && ref[1].netto != null ? Math.min(Math.abs(ref[1].netto - c.netto), Math.abs(ref[1].netto - c.nettoMinusCompensata)) : null;
  const cmp = ref ? ` Confronto con ${ref[0]}: lordo ${dl == null ? 'non pubblicato' : dl <= 0.0005 ? 'allineato' : 'differenza ' + pct(dl, 2)}, netto ${dn == null ? 'non pubblicato' : dn <= 0.0005 ? 'allineato' : 'differenza ' + pct(dn, 2)}. Piccole differenze dipendono da prezzo, ora e data valuta usati.` : '';
  const compens = c.nettoMinusCompensata != null && Math.abs(c.nettoMinusCompensata - c.netto) > 0.00005;
  return `<section class="block">
    <h2>Rendimento a scadenza</h2>
    <div class="ytm"><span></span><span class="h">Lordo</span><span class="h">Netto</span>
      ${row(y.reale ? 'Calcolato qui, inflazione zero da oggi' : 'Calcolato qui, al prezzo di oggi', c, 'strong')}
      ${compens ? row('Netto con la minus a scadenza compensata', { lordo: null, netto: c.nettoMinusCompensata }) : ''}
      ${y.reale ? row(`Con inflazione al ${pct(y.inflazioneIpotesi, 1)} annuo (ipotesi Parametri)`, y.conInflazione) : ''}
      ${y.conInflazioneUltima ? row(`Con inflazione pari all'ultimo dato annuo (${pct(y.inflazioneUltima.valore, 1)}, ${esc(y.inflazioneUltima.mese)})`, y.conInflazioneUltima) : ''}
      ${y.conPremio ? row('Con premio fedeltà (sottoscritto in collocamento)', y.conPremio) : ''}
      ${y.alRimborsoAnticipato ? row(`Al rimborso anticipato del ${dt(y.alRimborsoAnticipato.fino)}`, y.alRimborsoAnticipato) : ''}
      ${y.bot ? row('BOT, rendimento semplice ACT/360 (convenzione MEF)', { lordo: y.bot.semplice, netto: y.bot.semplice * (1 - p.aliq) }) + row('BOT, rendimento composto ACT/365', { lordo: y.bot.composto, netto: null }) : ''}
      ${row('Pubblicato da Borsa Italiana', y.borsaItaliana)}
      ${row(y.reale ? 'Pubblicato da Simple Tools for Investors (reale, senza inflazione)' : 'Pubblicato da Simple Tools for Investors', y.stfi)}
    </div>
    <p class="note">Calcolo indipendente con il motore per struttura (${esc(y.struttura || '')}): prezzo di oggi${y.reale ? ' × coefficiente di indicizzazione' : ''} più rateo a data valuta, ${c.flussi} flussi fino a scadenza (${num(c.anni, 2)} anni) pagati nei giorni lavorativi TARGET, interesse composto annuo ACT/365. Netto: cedole, rivalutazioni, premi e scarto di emissione al ${pct(p.aliq, 1)}; il rateo pagato si recupera sulla prima cedola; plusvalenza a scadenza tassata, minusvalenza senza rimborso d'imposta (va nello zainetto)${compens ? ': la riga "minus compensata" la considera usata, come fanno alcuni siti' : ''}. Bollo escluso.
    ${cmp}
    ${y.reale ? ' Titolo indicizzato: i mesi di indice non ancora pubblicati sono stimati con l\'ipotesi indicata (riga "stima"). Borsa Italiana usa un proprio scenario di inflazione, quindi il suo valore è diverso.' : ''}</p>
  </section>`;
}

// ---------------------------------------------------------------- liste movimenti
function movDesc(m) {
  if (m.op === 'Acquisto' || m.op === 'Vendita' || m.op === 'Rimborso') return `${num(m.qty)} × ${num(m.prezzo)}`;
  if (m.op === 'Frazionamento') return `${sgn(m.qty)}${num(m.qty)} pezzi`;
  return m.importo != null ? `lordo ${eur(m.importo, 2)}` : '';
}
function movExtra(m) {
  const x = [];
  if (m.commissioni) x.push('commissioni ' + eur(m.commissioni, 2));
  if (m.tobin) x.push('Tobin ' + eur(m.tobin, 2));
  if (m.rateo) x.push('rateo ' + eur(m.rateo, 2));
  if (m.imposte && Math.abs(m.imposte) > 0.004) x.push('imposte ' + eur(m.imposte, 2));
  if (m.plRealizzato && Math.abs(m.plRealizzato) > 0.004) x.push('P/L realizzato ' + sgn(m.plRealizzato) + eur(m.plRealizzato, 2));
  return x.join(' · ') + (m.note ? `<span class="mnote">${esc(m.note)}</span>` : '');
}
function movList(list, showTk, limit) {
  if (!list.length) return '<p class="note">Nessun movimento.</p>';
  const shown = limit ? list.slice(0, limit) : list;
  let month = '';
  const out = shown.map((m) => {
    const mo = dt(m.data).slice(3);
    const head = mo !== month ? `<p class="month">${esc(mo)}</p>` : '';
    month = mo;
    const extra = movExtra(m);
    return `${head}<div class="mv">
      <span class="mv-d num">${dt(m.data, { day: '2-digit' })}</span>
      <span class="mv-main"><span class="mv-op op-${esc((m.op || '').split(/[ /]/)[0].toLowerCase())}">${esc(m.op)}</span>${showTk ? ' ' + tkLink(m.tk) : ''}<span class="mv-desc num">${movDesc(m)}</span>${extra ? `<span class="mv-x">${extra}</span>` : ''}</span>
      <span class="mv-a num ${cls(m.flussoNetto)}">${m.flussoNetto ? sgn(m.flussoNetto) + eur(m.flussoNetto, 2) : ''}</span></div>`;
  }).join('');
  return out + (limit && list.length > limit ? `<div class="actions"><button class="btn" data-act="more">Mostra altri ${Math.min(60, list.length - limit)}</button></div>` : '');
}

// ---------------------------------------------------------------- movimenti
function renderMovimenti() {
  const all = DATA.movimenti;
  const tks = [...new Set(all.map((m) => m.tk).filter(Boolean))].sort();
  const anni = [...new Set(all.map((m) => Number(dt(m.data).slice(-4))))].sort((a, b) => b - a);
  const tipo = { tutti: () => true, acquisti: (m) => m.op === 'Acquisto', vendite: (m) => m.op === 'Vendita' || m.op === 'Rimborso', proventi: (m) => INC.includes(m.op), spese: (m) => COST.includes(m.op) };
  const list = all.filter((m) => tipo[UI.mvTipo](m) && (!UI.mvTk || m.tk === UI.mvTk) && (!UI.mvAnno || Number(dt(m.data).slice(-4)) === +UI.mvAnno));
  const S = (f, k) => list.filter(f).reduce((s, m) => s + (m[k] || 0), 0);
  view(`
  <h1 class="page">Movimenti</h1>
  <div class="filters">
    <div class="chips" role="group" aria-label="Tipo">${[['tutti', 'Tutti'], ['acquisti', 'Acquisti'], ['vendite', 'Vendite'], ['proventi', 'Proventi'], ['spese', 'Spese']].map(([k, l]) => `<button class="chip" data-act="mvtipo" data-k="${k}" aria-pressed="${UI.mvTipo === k}">${l}</button>`).join('')}</div>
    <div class="selects">
      <label>Strumento <select data-act="mvtk"><option value="">Tutti</option>${tks.map((t) => `<option ${UI.mvTk === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <label>Anno <select data-act="mvanno"><option value="">Tutti</option>${anni.map((y) => `<option ${+UI.mvAnno === y ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
    </div>
  </div>
  <section class="block">
    <dl class="kv">
      <dt>Operazioni</dt><dd class="num">${list.length}</dd>
      <dt>Acquistato</dt><dd class="num">${eur(-S((m) => m.op === 'Acquisto', 'flussoLordo'), 2)}</dd>
      <dt>Venduto e rimborsato</dt><dd class="num">${eur(S((m) => m.op === 'Vendita' || m.op === 'Rimborso', 'flussoLordo'), 2)}</dd>
      <dt>Proventi netti</dt><dd class="num pos">${eur(S((m) => INC.includes(m.op), 'flussoNetto'), 2)}</dd>
      <dt>Imposte pagate</dt><dd class="num">${eur(S(() => true, 'imposte'), 2)}</dd>
      <dt>Commissioni e Tobin</dt><dd class="num">${eur(S(() => true, 'commissioni') + S(() => true, 'tobin'), 2)}</dd>
    </dl>
  </section>
  <section class="block">${movList(list, true, UI.mvShow)}</section>`);
}

// ---------------------------------------------------------------- calendario
function renderCalendario() {
  const ev = DATA.incassi;
  const byYear = {};
  for (const e of ev) { const y = Number(dt(e.data).slice(-4)); (byYear[y] = byYear[y] || []).push(e); }
  view(`
  <h1 class="page">Calendario</h1>
  <p class="intro">Cedole, rivalutazioni, premi e rimborsi previsti sulle quantità che possiedi oggi, alle date di pagamento (giorni lavorativi). "Stima" = importo che dipende da inflazione o tassi non ancora pubblicati. Dividendi delle azioni non inclusi.</p>
  ${Object.keys(byYear).length ? Object.entries(byYear).map(([y, list]) => {
    const lordo = list.reduce((s, e) => s + e.lordo, 0), netto = list.reduce((s, e) => s + e.netto, 0);
    const cedole = list.filter((e) => e.evento !== 'Rimborso').reduce((s, e) => s + e.netto, 0);
    const stime = list.filter((e) => e.stima).length;
    return `<section class="block"><div class="yhead"><h2>${y}</h2><span class="num">${eur(netto)} netti</span></div>
      <p class="note">Di cui cedole, rivalutazioni e premi ${eur(cedole)} netti; lordo totale ${eur(lordo)}.${stime ? ` ${stime} importi stimati.` : ''}</p>
      <div class="inc cal">${list.map((c) => `<span class="d num">${dt(c.data, { day: '2-digit', month: 'short' })}</span><span>${esc(c.evento)} ${tkLink(c.tk)}${c.stima ? ' <em class="est">stima</em>' : ''}${c.ci ? `<small>coeff. ${num(c.ci, 5)}</small>` : ''}</span><span class="a num">${eur(c.netto, 2)}<small>${c.lordo !== c.netto ? 'lordo ' + eur(c.lordo, 2) : ''}</small></span>`).join('')}</div></section>`;
  }).join('') : '<section class="block"><p class="note">Nessun evento futuro nel calendario dell\'Excel.</p></section>'}`);
}

// ---------------------------------------------------------------- fisco
function renderFisco() {
  const d = DATA, k = d.kpi;
  const rep = d.report;
  if (UI.fiscoAnno == null && rep.length) UI.fiscoAnno = rep[rep.length - 1].anno;
  const r = rep.find((x) => x.anno === UI.fiscoAnno);
  const totChiusi = d.chiusi.reduce((s, c) => s + c.risultato, 0);
  view(`${normBanner()}
  <h1 class="page">Fisco e costi</h1>
  <section class="block">
    <h2>Minusvalenze (zainetto)</h2>
    <dl class="kv">
      <dt>Utilizzabili oggi</dt><dd class="big num gold">${eur(k.zainetto)}</dd>
      ${d.zainetto.map((z) => `<dt>Nate nel ${z.origine}, scadono il 31/12/${z.scadenza}</dt><dd class="num ${z.scadenza <= Number(dt(new Date()).slice(-4)) + 1 ? 'warn' : ''}">${eur(z.residuo, 2)}</dd>`).join('')}
      <dt>Tasse risparmiabili</dt><dd class="num">${eur(k.zainetto * 0.26)}</dd>
    </dl>
    <p class="note">Si usano contro plusvalenze di azioni, ETC, obbligazioni, titoli di Stato (al 48,08%) e certificati. Non contro i guadagni di ETF e fondi.</p>
  </section>

  ${d.indici ? `<section class="block">
    <h2>Indici di inflazione</h2>
    <dl class="kv">
      <dt>FOI senza tabacchi, ultimo mese</dt><dd class="num">${d.indici.FOI.ultimo ? esc(d.indici.FOI.ultimo) + ': ' + num(d.indici.FOI.valore, 1) + ' (base ' + d.indici.FOI.base + ')' : 'nessun dato'}</dd>
      ${d.indici.FOI.variazioneAnnua ? `<dt>Inflazione FOI sull'anno</dt><dd class="num">${pct(d.indici.FOI.variazioneAnnua.valore, 1)}</dd>` : ''}
      <dt>Fonte dell'ultimo dato</dt><dd>${esc(d.indici.FOI.fonteUltimo || '–')}</dd>
      <dt>Verifica online ISTAT</dt><dd>${d.indici.istat ? esc(d.indici.istat.mese) + ': ' + num(d.indici.istat.valore, 1) : '<span class="muted">' + esc(d.indici.errore || 'non disponibile') + '</span>'}</dd>
      ${d.indici.FOI.discordanze.length ? `<dt>Attenzione</dt><dd class="warn">Il foglio Indici differisce dall'ISTAT per ${d.indici.FOI.discordanze.map((x) => esc(x.key)).join(', ')}</dd>` : ''}
      <dt>HICP ex tabacco (BTP€i)</dt><dd class="num">${d.indici.HICP.ultimo ? esc(d.indici.HICP.ultimo) + ': ' + num(d.indici.HICP.valore, 2) : '<span class="muted">non inserito</span>'}</dd>
    </dl>
    <p class="note">Servono per il coefficiente dei BTP Italia (FOI) e BTP€i (HICP). L'app scarica da sola l'ultimo FOI pubblicato dall'ISTAT se manca nel foglio Indici; gli altri mesi vengono dall'Excel.</p>
  </section>` : ''}

  <section class="block">
    <h2>Costi che paghi</h2>
    <dl class="kv">
      <dt>Imposta di bollo, stima annua (0,20% + conti sopra 5.000 €)</dt><dd class="num">${eur(k.bollo)}</dd>
      <dt>Commissioni e Tobin tax pagate quest'anno</dt><dd class="num">${eur(k.speseAnno, 2)}</dd>
      <dt>Totale, in % sul patrimonio</dt><dd class="num">${eur(k.bollo + k.speseAnno)} (${pct((k.bollo + k.speseAnno) / k.patrimonio, 2)})</dd>
    </dl>
  </section>

  <section class="block">
    <h2>Già compreso nei prezzi</h2>
    <dl class="kv">
      <dt>Costi correnti di ETF ed ETC (TER), stima annua</dt><dd class="num">${eur(k.ter)}</dd>
    </dl>
    <p class="note">Il TER viene trattenuto ogni giorno dal valore del fondo: è già dentro il prezzo, il guadagno e il rendimento che vedi. È indicato solo come informazione e non va sommato ai costi che paghi.</p>
  </section>

  ${rep.length ? `<section class="block">
    <h2>Report annuale</h2>
    <div class="chips" role="group" aria-label="Anno">${rep.map((x) => `<button class="chip" data-act="fanno" data-y="${x.anno}" aria-pressed="${x.anno === UI.fiscoAnno}">${x.anno}</button>`).join('')}</div>
    ${r ? `<dl class="kv spaced">
      <dt>Acquisti</dt><dd class="num">${eur(r.acquisti, 2)}</dd>
      <dt>Vendite e rimborsi</dt><dd class="num">${eur(r.vendite, 2)}</dd>
      <dt>Dividendi lordi</dt><dd class="num">${eur(r.dividendi, 2)}</dd>
      <dt>Cedole e premi lordi</dt><dd class="num">${eur(r.cedole, 2)}</dd>
      <dt>Ritenute sui proventi</dt><dd class="num">${eur(r.ritenute, 2)}</dd>
      <dt>Proventi netti</dt><dd class="num pos">${eur(r.proventiNetti, 2)}</dd>
      <dt>Plusvalenze realizzate</dt><dd class="num">${eur(r.plus, 2)}</dd>
      <dt>Minusvalenze realizzate</dt><dd class="num">${eur(r.minus, 2)}</dd>
      <dt>Imposte sulle vendite</dt><dd class="num">${eur(r.impVendite, 2)}</dd>
      <dt>Commissioni e spese</dt><dd class="num">${eur(r.spese, 2)}</dd>
      <dt>Tobin tax</dt><dd class="num">${eur(r.tobin, 2)}</dd>
      <dt>Imposta di bollo</dt><dd class="num">${eur(r.bollo, 2)}</dd>
    </dl>` : ''}
  </section>` : ''}

  ${d.chiusi.length ? `<section class="block">
    <h2>Posizioni chiuse</h2>
    ${d.chiusi.map((c) => `<div class="closed"><span class="tk">${esc(c.nome)}</span><span class="num a ${cls(c.risultato)}">${sgn(c.risultato)}${eur(c.risultato)}</span>
      <span class="nm">${dt(c.apertura, { month: 'short', year: 'numeric' })} – ${dt(c.chiusura, { month: 'short', year: 'numeric' })}${c.isin ? ' · ' + esc(c.isin) : ''}</span><span class="num a muted">${c.tir != null ? 'TIR ' + pct(c.tir) : ''}</span></div>`).join('')}
    <p class="note">Risultato complessivo delle posizioni chiuse: <span class="${cls(totChiusi)}">${sgn(totChiusi)}${eur(totChiusi)}</span>.</p>
  </section>` : ''}`);
}


// ---------------------------------------------------------------- simulatore (solo calcolo, nulla viene salvato)
function renderSimula(op, tk) {
  const S = UI.sim;
  if (op === 'acquisto' || op === 'vendita') { if (S.op !== op || (tk && S.tk !== tk)) { S.res = null; S.err = ''; } S.op = op; }
  if (tk) S.tk = decodeURIComponent(tk);
  const held = DATA.strumenti.filter((x) => x.posseduto);
  const list = S.op === 'vendita' ? held : DATA.strumenti;
  if (S.op === 'vendita' && !held.some((x) => x.tk === S.tk)) S.tk = held.length ? held[0].tk : '';
  if (S.op === 'acquisto' && S.tk !== '__isin' && !DATA.strumenti.some((x) => x.tk === S.tk)) S.tk = DATA.strumenti.length ? DATA.strumenti[0].tk : '__isin';
  const isNew = S.op === 'acquisto' && S.tk === '__isin';
  const q = S.quote;
  view(`
  <h1 class="page">Simula</h1>
  <p class="intro">Calcolo con prezzi attuali e regole fiscali del foglio Parametri. Nessun ordine viene inviato e nulla viene salvato.</p>
  <section class="block">
    <div class="chips" role="group" aria-label="Operazione">
      <a class="chip" href="#/simula/acquisto" aria-pressed="${S.op === 'acquisto'}">Acquisto</a>
      <a class="chip" href="#/simula/vendita" aria-pressed="${S.op === 'vendita'}">Vendita</a>
    </div>
    <form id="simform" class="simform" novalidate>
      <label>Strumento
        <select name="tk" data-act="simtk">
          ${list.map((x) => `<option value="${esc(x.tk)}" ${x.tk === S.tk ? 'selected' : ''}>${esc(x.tk)} — ${esc(x.nome)}</option>`).join('')}
          ${S.op === 'acquisto' ? `<option value="__isin" ${isNew ? 'selected' : ''}>Nuovo strumento da ISIN…</option>` : ''}
        </select></label>
      ${isNew ? `
        <div class="row2"><label>ISIN<input name="isin" value="${esc(S.isin)}" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="es. IE00BK5BQT80"></label>
        <button type="button" class="btn" data-act="quote">Cerca</button></div>
        ${q ? (q.errore || !q.prezzo ? `<p class="warn">${esc(q.errore || 'Nessun prezzo trovato: puoi inserirlo a mano qui sotto.')}</p>` :
          `<div class="found"><p><strong>${esc(q.nome || q.isin)}</strong><br>${num(q.prezzo)} ${esc(q.valuta || '')} · ${esc(q.fonte)}${q.etichettaPrezzo ? ' (' + esc(q.etichettaPrezzo) + ')' : ''}</p>
            <dl class="kv">
              ${q.tipo ? `<dt>Tipo</dt><dd>${esc(q.tipo)}${q.struttura ? ' · ' + esc(q.struttura) : ''}</dd>` : ''}
              ${q.emittente ? `<dt>Emittente</dt><dd>${esc(q.emittente)}</dd>` : ''}
              ${q.scadenza ? `<dt>Scadenza</dt><dd class="num">${dt(q.scadenza)}</dd>` : ''}
              ${q.godimento ? `<dt>Godimento</dt><dd class="num">${dt(q.godimento)}</dd>` : ''}
              ${q.cedola != null ? `<dt>Cedola annua</dt><dd class="num">${pct(q.cedola, 3)}${q.frequenza ? ', ' + q.frequenza + ' l\'anno' : ''}</dd>` : ''}
              ${q.lotto ? `<dt>Lotto minimo</dt><dd class="num">${num(q.lotto, 0)}</dd>` : ''}
              ${q.ter != null ? `<dt>Costi correnti (TER)</dt><dd class="num">${pct(q.ter, 2)}</dd>` : ''}
              ${q.dividendi ? `<dt>Dividendi</dt><dd>${esc(q.dividendi)}</dd>` : ''}
              ${q.sottostante ? `<dt>Sottostante</dt><dd>${esc(q.sottostante)}</dd>` : ''}
              ${q.rendLordoBI != null ? `<dt>Rendimento Borsa Italiana</dt><dd class="num">${num(q.rendLordoBI, 2)}% lordo / ${num(q.rendNettoBI, 2)}% netto</dd>` : ''}
              ${q.stfi && q.stfi.ytmLordo != null ? `<dt>Rendimento STFI${q.stfi.reale ? ' (reale)' : ''}</dt><dd class="num">${num(q.stfi.ytmLordo, 2)}% lordo${q.stfi.ytmNetto != null ? ' / ' + num(q.stfi.ytmNetto, 2) + '% netto' : ''}</dd>` : ''}
              ${q.payout ? `<dt>Caratteristiche</dt><dd>${esc(q.payout)}</dd>` : ''}
            </dl>
            <p class="note">Fonti: ${esc((q.fonti || []).join(', ') || q.fonte)}.${q.struttura === 'Step-up' ? ' Titolo a cedola crescente: la simulazione usa la cedola attuale; se lo compri aggiungi il piano nel foglio Piani cedolari.' : ''}</p></div>`) : ''}
        <div class="row2">
          <label>Tipo<select name="tipo">${DATA.tipi.map((t) => `<option ${((q && q.tipo) || 'Azione') === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
          <label>Classe<select name="cls">${[['A', 'Azionario'], ['O', 'Obbligazionario'], ['C', 'Materie prime'], ['M', 'Monetario']].map(([c, n]) => `<option value="${c}" ${(q && q.quot === '% nominale' ? 'O' : 'A') === c ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        </div>
        <label>Quota in titoli di Stato (solo ETF/fondi obbligazionari, %)<input name="qwl" inputmode="decimal" placeholder="0"></label>` : ''}
      ${S.op === 'acquisto' ? `<div class="row2"><label>Importo da investire €<input name="importo" inputmode="decimal" placeholder="es. 1500"></label>
        <label>oppure Quantità<input name="quantita" inputmode="decimal" placeholder="pezzi o nominale"></label></div>`
      : `<label>Quantità da vendere<input name="quantita" inputmode="decimal" placeholder="vuoto = tutta la posizione"></label>`}
      <div class="row2"><label>Prezzo<input name="prezzo" inputmode="decimal" placeholder="vuoto = attuale"></label>
        <label>Commissione €<input name="commissione" inputmode="decimal" placeholder="vuoto = standard" list="commlist"></label></div>
      <datalist id="commlist"><option value="0"><option value="5"><option value="8"></datalist>
      <button type="submit" class="btn primary">Calcola</button>
    </form>
    ${S.err ? `<p class="err" role="alert">${esc(S.err)}</p>` : ''}
  </section>
  <div id="simres">${S.res ? (S.res.tipo === 'vendita' ? sellResult(S.res) : buyResult(S.res)) : ''}</div>`);
}
const n2 = (v) => { const x = String(v || '').trim().replace(/\./g, '').replace(',', '.'); return x === '' ? null : Number(x); };
function allocTable(a) {
  return `<div class="ytm alloc4"><span></span><span class="h">Prima</span><span class="h">Dopo</span><span class="h">Target</span>
    ${Object.values(a).map((c) => `<span>${esc(String(c.nome).replace(/^\w — /, ''))}</span><span class="num">${pct(c.prima)}</span><span class="num ${Math.abs(c.dopo - c.prima) > 0.0005 ? (Math.abs(c.dopo - c.target) < Math.abs(c.prima - c.target) ? 'pos' : 'neg') : ''}">${pct(c.dopo)}</span><span class="num muted">${c.target ? pct(c.target) : '–'}</span>`).join('')}</div>`;
}
const avvisiList = (a) => a && a.length ? `<ul class="avvisi">${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
function buyResult(r) {
  const st = r.strumento;
  const sc = r.scadenza;
  return `<section class="block">
    <h2>Acquisto di ${esc(st.tk)}</h2>
    <p class="note">${esc(st.nome)} · ${esc(st.tipo)} · ${st.nat === 'Capitale' ? 'redditi di capitale' : 'redditi diversi'} ${pct(st.aliq, 1)}</p>
    <dl class="kv">
      <dt>Prezzo</dt><dd class="num">${num(r.prezzo)}${st.val && st.val !== 'EUR' ? ' ' + esc(st.val) : ''}</dd>
      ${r.struttura ? `<dt>Struttura</dt><dd>${esc(r.struttura)}</dd>` : ''}
      ${r.ci && r.ci !== 1 ? `<dt>Coefficiente di indicizzazione</dt><dd class="num">${num(r.ci, 5)}</dd>` : ''}
      <dt>Quantità${st.quot === '% nominale' ? ' (nominale, lotti da ' + num(r.lotto) + ')' : ''}</dt><dd class="num">${num(r.quantita)}</dd>
      <dt>Controvalore</dt><dd class="num">${eur(r.controvalore, 2)}</dd>
      <dt>Commissione</dt><dd class="num">${eur(r.commissione, 2)}</dd>
      ${r.tobin ? `<dt>Tobin tax (${pct(r.tobinAliq, 2)})</dt><dd class="num">${eur(r.tobin, 2)}</dd>` : ''}
      ${r.rateo ? `<dt>Rateo da pagare al venditore</dt><dd class="num">${eur(r.rateo, 2)}</dd>` : ''}
      <dt>Totale addebitato (valuta ${dt(r.dataValuta)})</dt><dd class="big num">${eur(r.totale, 2)}</dd>
    </dl>
    <p class="src">Prezzo da ${esc(r.fonte)}${r.cambio && r.cambio !== 1 ? ', cambio ' + num(r.cambio) : ''}.</p>
  </section>
  <section class="block"><h2>Dopo l'acquisto</h2>
    <dl class="kv">
      <dt>Quantità totale</dt><dd class="num">${num(r.quantitaDopo)}</dd>
      <dt>Prezzo medio di carico</dt><dd class="num">${r.pmcPrima != null ? num(r.pmcPrima) + ' → ' : ''}${num(r.pmcDopo)}</dd>
      <dt>Peso sul patrimonio</dt><dd class="num">${pct(r.pesoPrima)} → ${pct(r.pesoDopo)}${r.target ? ' (obiettivo ' + pct(r.target) + ')' : ''}</dd>
      <dt>Liquidità registrata dopo</dt><dd class="num ${r.liquiditaDopo < 0 ? 'neg' : ''}">${eur(r.liquiditaDopo)}</dd>
    </dl>
    ${allocTable(r.allocazione)}
  </section>
  ${sc ? `<section class="block"><h2>Se lo tieni fino a scadenza</h2>
    <dl class="kv">
      <dt>Scadenza</dt><dd class="num">${dt(sc.data, { day: '2-digit', month: 'long', year: 'numeric' })}</dd>
      <dt>Cedole lorde residue${sc.stima ? ' (in parte stimate)' : ' (piano cedolare)'}</dt><dd class="num">${eur(sc.cedoleLorde, 2)}</dd>
      ${sc.rivalutazioni ? `<dt>Rivalutazioni del capitale (inflazione già nota)</dt><dd class="num">${eur(sc.rivalutazioni, 2)}</dd>` : ''}
      <dt>Rimborso</dt><dd class="num">${eur(sc.rimborso, 2)}</dd>
      ${sc.scarto ? `<dt>Di cui scarto di emissione (reddito di capitale)</dt><dd class="num">${eur(sc.scarto, 2)}</dd>` : ''}
      <dt>Plus/minus a scadenza</dt><dd class="num ${cls(sc.plus)}">${sgn(sc.plus)}${eur(sc.plus, 2)}</dd>
      <dt>Tasse stimate</dt><dd class="num">${eur(sc.tasse, 2)}</dd>
      <dt>Guadagno netto complessivo</dt><dd class="big num ${cls(sc.nettoTotale)}">${sgn(sc.nettoTotale)}${eur(sc.nettoTotale, 2)}</dd>
      ${r.rendimento ? `<dt>Rendimento a scadenza lordo / netto (con commissione${r.rendimento.stima ? ', in parte stimato' : ''})</dt><dd class="num">${pct(r.rendimento.lordo, 2)} / ${pct(r.rendimento.netto, 2)}</dd>` : ''}
      ${r.rendimento && r.rendimento.conInflazione ? `<dt>Con inflazione ipotizzata (Parametri)</dt><dd class="num">${pct(r.rendimento.conInflazione.lordo, 2)} / ${pct(r.rendimento.conInflazione.netto, 2)}</dd>` : ''}
      ${r.rendimento && r.rendimento.alRimborsoAnticipato ? `<dt>Al rimborso anticipato del ${dt(r.rendimento.alRimborsoAnticipato.fino)}</dt><dd class="num">${pct(r.rendimento.alRimborsoAnticipato.lordo, 2)} / ${pct(r.rendimento.alRimborsoAnticipato.netto, 2)}</dd>` : ''}
      ${r.rendimento && r.rendimento.bot ? `<dt>BOT: semplice ACT/360 / composto</dt><dd class="num">${pct(r.rendimento.bot.semplice, 3)} / ${pct(r.rendimento.bot.composto, 3)}</dd>` : ''}
      ${sc.ytm ? `<dt>Pubblicato da Simple Tools for Investors</dt><dd class="num">${sc.ytm.lordo != null ? pct(sc.ytm.lordo / 100, 2) : '–'} / ${sc.ytm.netto != null ? pct(sc.ytm.netto / 100, 2) : '–'}</dd>` : ''}
    </dl></section>` : ''}
  ${r.avvisi.length ? `<section class="block"><h2>Da sapere</h2>${avvisiList(r.avvisi)}</section>` : ''}`;
}
function sellResult(r) {
  const st = r.strumento;
  return `<section class="block">
    <h2>Vendita di ${esc(st.tk)}</h2>
    <p class="note">${esc(st.nome)} · ${st.nat === 'Capitale' ? 'redditi di capitale' : 'redditi diversi'} ${pct(st.aliq, 1)}</p>
    <dl class="kv">
      <dt>Prezzo</dt><dd class="num">${num(r.prezzo)}</dd>
      <dt>Quantità venduta (resta ${num(r.quantitaRestante)})</dt><dd class="num">${num(r.quantita)}</dd>
      <dt>Controvalore</dt><dd class="num">${eur(r.controvalore, 2)}</dd>
      ${r.rateo ? `<dt>Rateo incassato</dt><dd class="num">${eur(r.rateo, 2)}</dd>` : ''}
      ${r.scarto ? `<dt>Scarto di emissione maturato (reddito di capitale)</dt><dd class="num">${eur(r.scarto, 2)}</dd>` : ''}
      <dt>Commissione</dt><dd class="num">${eur(r.commissione, 2)}</dd>
      <dt>Costo fiscale della quantità venduta</dt><dd class="num">${eur(r.costoFiscale, 2)}</dd>
      <dt>Plus/minusvalenza</dt><dd class="num ${cls(r.plus)}">${sgn(r.plus)}${eur(r.plus, 2)}</dd>
      ${r.plusCompensabile ? `<dt>Compensabile con lo zainetto</dt><dd class="num">${eur(r.plusCompensabile, 2)}</dd><dt>Minusvalenze usate</dt><dd class="num gold">${eur(r.minusUsate, 2)}</dd>` : ''}
      <dt>Imposte (plus ${eur(r.impostaPlus, 2)}${r.impostaRateo ? ', rateo e scarto ' + eur(r.impostaRateo, 2) : ''})</dt><dd class="num">${eur(r.imposte, 2)}</dd>
      ${r.risparmio ? `<dt>Imposte risparmiate grazie alle minus</dt><dd class="num gold">${eur(r.risparmio, 2)}</dd>` : ''}
      <dt>Incasso netto</dt><dd class="big num">${eur(r.incasso, 2)}</dd>
      <dt>Guadagno netto sulla vendita</dt><dd class="num ${cls(r.guadagnoNetto)}">${sgn(r.guadagnoNetto)}${eur(r.guadagnoNetto, 2)}</dd>
      ${r.premioPerso ? `<dt>Premio fedeltà perso</dt><dd class="num warn">${eur(r.premioPerso, 2)}</dd>` : ''}
      ${r.nuovaMinus ? `<dt>Nuova minusvalenza</dt><dd class="num gold">${eur(r.nuovaMinus, 2)}</dd>` : ''}
      <dt>Zainetto dopo la vendita</dt><dd class="num">${eur(r.zainettoDopo, 2)}</dd>
      <dt>Prezzo di pareggio</dt><dd class="num">${num(r.pareggio)}</dd>
    </dl>
    <p class="src">Prezzo da ${esc(r.fonte)}.</p>
  </section>
  <section class="block"><h2>Allocazione dopo la vendita</h2><p class="note">L'incasso netto va in liquidità.</p>${allocTable(r.allocazione)}</section>
  ${r.avvisi.length ? `<section class="block"><h2>Da sapere</h2>${avvisiList(r.avvisi)}</section>` : ''}`;
}
async function runSim(form) {
  const S = UI.sim, f = new FormData(form);
  const body = { tipo: S.op, prezzo: n2(f.get('prezzo')), commissione: n2(f.get('commissione')), quantita: n2(f.get('quantita')) };
  if (S.op === 'acquisto') body.importo = n2(f.get('importo'));
  if (S.tk === '__isin') { body.isin = String(f.get('isin') || '').trim().toUpperCase(); body.tipo2 = f.get('tipo'); body.cls = f.get('cls'); body.qwl = (n2(f.get('qwl')) || 0) / 100; S.isin = body.isin; }
  else body.tk = S.tk;
  if (body.tipo2) { body.tipoStrumento = body.tipo2; delete body.tipo2; }
  if (S.op === 'acquisto' && !body.importo && !body.quantita) { S.err = 'Indica un importo o una quantità.'; renderSimula(); return; }
  S.err = '';
  const finish=PortfolioUI.busy('simulation','Calcolo simulazione…',form.querySelector('[type=submit]'));
  if(!finish)return;
  const hash=location.hash;form.setAttribute('aria-busy','true');
  const controls=[...form.querySelectorAll('input,select,button')].filter(el=>!el.disabled);controls.forEach(el=>el.disabled=true);
  try{
   const r=await postJ('/api/simula',body);
   if(location.hash!==hash||!form.isConnected)return;
   S.res=r;S.err='';renderSimula();PortfolioUI.notify('Simulazione completata. Nessuna operazione registrata.');
   document.getElementById('simres')?.scrollIntoView({behavior:'smooth',block:'start'});
  }catch(e){if(location.hash===hash&&form.isConnected){S.err=e.message;S.res=null;document.getElementById('simres')?.replaceChildren();PortfolioUI.notify('Calcolo non riuscito: '+e.message,'error');}}
  finally{controls.forEach(el=>el.disabled=false);form.removeAttribute('aria-busy');finish();}
}
async function lookupIsin(button) {
  const S = UI.sim, inp = document.querySelector('input[name=isin]');
  S.isin = (inp ? inp.value : '').trim().toUpperCase();
  if(!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(S.isin)){PortfolioUI.notify('Inserisci un ISIN valido.','error');return;}
  const finish=PortfolioUI.busy('quote','Ricerca strumento…',button);if(!finish)return;
  const hash=location.hash,isin=S.isin;
  try{const quote=await PortfolioUI.request('/api/quote?isin='+encodeURIComponent(isin));
   if(location.hash!==hash||!inp?.isConnected||inp.value.trim().toUpperCase()!==isin)return;
   S.quote=quote;renderSimula();PortfolioUI.notify(quote.prezzo!=null?'Quotazione recuperata.':'Strumento trovato, prezzo non disponibile.',quote.prezzo!=null?'success':'info');
  }catch(e){if(location.hash===hash)PortfolioUI.notify('Ricerca non riuscita: '+e.message,'error');}finally{finish();}
}

// ---------------------------------------------------------------- dispositivi
async function loadDevices() {
  const box = document.getElementById('devlist');
  if (!box) return;
  try {
    const j = await PortfolioUI.request('/api/devices');
    box.innerHTML = `<div class="inc">${j.dispositivi.map((d, i) => `<span>${esc(d.name)}</span><span class="d">${d.salvato ? '' : '<span class="warn">non ancora salvato in PASSKEYS</span>'}</span><span class="a"><button class="link" data-act="rm" data-i="${i}">Rimuovi</button></span>`).join('')}</div>`;
  } catch { box.textContent = 'Elenco non disponibile.'; }
}
async function showPasskeys() {
  const box = document.getElementById('pkbox');
  try {
    const j = await PortfolioUI.request('/api/devices');
    box.innerHTML = `<textarea readonly rows="4" id="pkval2">${esc(j.passkeys)}</textarea><button class="btn primary" data-act="pkcopy">Copia</button>
      <p class="note">Incolla solo il valore (senza "PASSKEYS="). Su Render scegli "Save, rebuild, and deploy" e attendi che il servizio torni Live.</p>`;
  } catch { box.textContent = 'Valore non disponibile.'; }
}
async function postJ(url,body){return PortfolioUI.request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});}
async function invite() {
  const j = await postJ('/api/invite');if(!j.codice)throw Error('Invito non generato.');
  const box = document.getElementById('invite');
  if(!box)return;box.className = 'invite';
  PortfolioUI.notify('Codice di invito generato.');
  box.innerHTML = `<p>Sul nuovo dispositivo apri questa pagina, tocca <strong>Registra un nuovo dispositivo</strong> e inserisci il codice:</p>
    <p class="code num">${esc(j.codice)}</p><p class="note">Vale una sola volta, per ${j.scade} minuti.</p>`;
}
async function removeDev(i) {
  if (!confirm('Rimuovere questo dispositivo? Dovrai aggiornare PASSKEYS su Render.')) return;
  const j = await postJ('/api/devices/remove', { index: i });
  const box = document.getElementById('invite');
  if(!box)return;box.className = 'invite';
  PortfolioUI.notify('Rimozione predisposta. Non ancora salvata sul server.','info');
  box.innerHTML = `<p>Su Render, in Environment, imposta <strong>PASSKEYS</strong> con questo valore e salva: il dispositivo sarà escluso dal prossimo riavvio.</p><textarea readonly rows="4">${esc(j.passkeys)}</textarea>`;
}


let CATALOGUE=null,catalogueFilter='all',catalogueQuery='';
const catalogueRoute=()=>currentSection()==='strumenti';
const catalogueHref=id=>'#/strumenti'+(id==null?'':'/'+id);
const fieldLabels={ticker:'Ticker',name:'Denominazione',isin_held:'ISIN detenuto',isin_quote:'ISIN quotazione',instrument_type:'Tipo',asset_class:'Classe',quotation:'Quotazione',currency:'Valuta',intermediary:'Intermediario',market_url:'Pagina Borsa Italiana',structure:'Struttura',coupon_rate:'Tasso cedolare (%)',coupons_per_year:'Cedole annue',maturity_date:'Scadenza',accrual_start:'Godimento',issue_price:'Prezzo emissione',nominal_unit:'Taglio nominale',loyalty_rate:'Premio fedeltà (%)',early_redemption_date:'Rimborso anticipato',base_index:'Indice base',buy_commission:'Commissione acquisto',sell_commission:'Commissione vendita',whitelist_share:'Quota white list (%)',ter:'TER (%)',target_weight:'Peso obiettivo (%)'};
const dates=new Set(['maturity_date','accrual_start','early_redemption_date']);
const percentages=new Set(['coupon_rate','loyalty_rate','whitelist_share','ter','target_weight','annual_rate']);
const decimals=new Set(['issue_price','nominal_unit','base_index','buy_commission','sell_commission',...percentages]);
function shiftDecimal(v,places){
 if(v==null||v==='')return '';
 const m=/^(\d+)(?:\.(\d+))?$/.exec(String(v));if(!m)throw Error('Numero non valido.');
 const a=m[1],b=m[2]||'',s=a+b,k=a.length+places;
 const result=k<=0?'0.'+'0'.repeat(-k)+s:k>=s.length?s+'0'.repeat(k-s.length):s.slice(0,k)+'.'+s.slice(k);
 const [x,y='']=result.split('.'),f=y.replace(/0+$/,'');return x.replace(/^0+(?=\d)/,'')+(f?'.'+f:'');
}
function italianInput(v,k){if(v==null)return '';if(dates.has(k))return PortfolioControls.displayDate(v);if(percentages.has(k))return shiftDecimal(v,2).replace('.',',');return String(v).replace(decimals.has(k)?/\./g:/$^/g,',');}
function inputValue(v,k){
 v=String(v??'').trim();if(!v)return null;
 if(dates.has(k)||k==='date_from'||k==='date_to'){const d=PortfolioControls.isoDate(v);if(!d)throw Error('Data non valida: '+v);return d;}
 if(decimals.has(k)){if(!/^\d+(?:,\d+)?$/.test(v))throw Error('Usa la virgola come separatore decimale: '+(fieldLabels[k]??k));const n=v.replace(',','.');return percentages.has(k)?shiftDecimal(n,-2):n;}
 return v;
}
async function loadCatalogue(force=false,keep=false,button=null){
 const done=PortfolioUI.busy('catalogue',force?'Aggiornamento strumenti…':'Caricamento strumenti e anagrafica…',button);if(!done)return false;
 const a=document.getElementById('app');a.setAttribute('aria-busy','true');
 if(!CATALOGUE&&catalogueRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Caricamento strumenti…</p>');
 try{CATALOGUE=await PortfolioUI.request('/api/instruments');if(catalogueRoute()){renderCatalogue();if(!keep)window.scrollTo(0,0);}if(force)PortfolioUI.notify(CATALOGUE.status==='ready'?'Strumenti aggiornati.':'Archivio gestionale non collegato.',CATALOGUE.status==='ready'?'success':'info');return CATALOGUE.status==='ready';}
 catch(e){if(catalogueRoute()){if(CATALOGUE)renderCatalogue();else view('<h1 class="page">Strumenti</h1><section class="block"><p>Archivio non disponibile.</p><button class="btn primary" data-act="reload">Riprova</button></section>');}PortfolioUI.notify('Caricamento non riuscito: '+e.message,'error');return false;}
 finally{a.removeAttribute('aria-busy');done();}
}
function listCatalogue(){
 const root=document.getElementById('catalogue-list');if(!root||!CATALOGUE)return;
 const q=catalogueQuery.toLocaleLowerCase('it-IT').trim();
 const items=CATALOGUE.items.filter(i=>(catalogueFilter==='all'||(catalogueFilter==='open'?!!i.position:!i.position))&&[i.fields.ticker,i.fields.name,i.fields.isin_held,i.fields.isin_quote].some(v=>String(v??'').toLocaleLowerCase('it-IT').includes(q)));
 root.innerHTML=items.length?items.map(i=>{const f=i.fields,p=i.position;return '<a class="catalogue-row" href="'+catalogueHref(i.id)+'"><span><strong>'+esc(f.ticker)+'</strong><small>'+esc(f.name)+'</small><small>'+esc(f.isin_held??'–')+' · '+esc(f.instrument_type)+'</small></span><span class="catalogue-value"><strong>'+summaryDecimal(p?.value)+'</strong><small>'+esc(p?summaryStatus(p.status):'Nessuna posizione aperta')+'</small></span>'+summaryIcon('chevron-right')+'</a>';}).join(''):'<p class="note">Nessuno strumento corrispondente.</p>';
}
function selectField(k,v,options,required=false){return '<label>'+esc(fieldLabels[k]??k)+'<select name="'+k+'" '+(required?'required':'')+'>'+options.map(([a,b])=>'<option value="'+esc(a)+'"'+(String(v??'')===String(a)?' selected':'')+'>'+esc(b)+'</option>').join('')+'</select></label>';}
function inputField(k,v,required=false){return '<label>'+esc(fieldLabels[k]??k)+'<input name="'+k+'" value="'+esc(italianInput(v,k))+'" '+(required?'required ':'')+(dates.has(k)?'data-picker="date" ':decimals.has(k)?'inputmode="decimal" ':'')+'maxlength="'+(k==='market_url'?500:160)+'" autocomplete="off"></label>';}
function planRow(p={}){return '<div class="catalogue-plan"><label>Dal<input name="date_from" data-picker="date" value="'+esc(p.date_from??'')+'" required></label><label>Al<input name="date_to" data-picker="date" value="'+esc(p.date_to??'')+'" required></label><label>Tasso (%)<input name="annual_rate" inputmode="decimal" value="'+esc(italianInput(p.annual_rate,'annual_rate'))+'" required></label><label>Note<input name="notes" value="'+esc(p.notes??'')+'" maxlength="160"></label><button type="button" class="btn" data-act="catalogue-remove-plan">'+summaryIcon('close')+' Rimuovi periodo</button></div>';}
function renderCatalogueForm(item){
 const f=item?.fields??{},locked=item?.locked??false,opts=a=>a.map(x=>[x,x]),classes=[['','Non classificato'],...CATALOGUE.classes.map(c=>[c.value,c.label])];
 if(f.asset_class&&!classes.some(x=>x[0]===f.asset_class))classes.push([f.asset_class,f.asset_class]);
 const allTypes=[...CATALOGUE.types];if(f.instrument_type&&!allTypes.includes(f.instrument_type))allTypes.push(f.instrument_type);
 const form=locked?inputField('name',f.name,true):inputField('ticker',f.ticker,true)+inputField('name',f.name,true)+inputField('isin_held',f.isin_held,true)+inputField('isin_quote',f.isin_quote)+selectField('instrument_type',f.instrument_type??'ETF',opts(allTypes),true)+selectField('asset_class',f.asset_class,classes)+selectField('quotation',f.quotation??'Unità',opts(['Unità','% nominale']),true)+inputField('currency',f.currency??'EUR',true)+inputField('intermediary',f.intermediary)+inputField('market_url',f.market_url);
 const extra=locked?'':'<details class="summary-details"><summary>Condizioni contrattuali '+summaryIcon('chevron-down')+'</summary><div class="catalogue-form-grid">'+selectField('structure',f.structure,[['','Non applicabile'],...opts(CATALOGUE.structures)])+inputField('coupon_rate',f.coupon_rate)+selectField('coupons_per_year',f.coupons_per_year,[['','Non applicabile'],...opts(['0','1','2','3','4','6','12'])])+['accrual_start','maturity_date','issue_price','nominal_unit','loyalty_rate','early_redemption_date','base_index'].map(k=>inputField(k,f[k])).join('')+'</div><h3>Piano cedolare Step-up</h3><div id="catalogue-plans">'+(item?.plans??[]).map(planRow).join('')+'</div><button type="button" class="btn" data-act="catalogue-add-plan">'+summaryIcon('calendar')+' Aggiungi periodo</button></details><details class="summary-details"><summary>Costi e parametri '+summaryIcon('chevron-down')+'</summary><div class="catalogue-form-grid">'+['buy_commission','sell_commission','whitelist_share','ter','target_weight'].map(k=>inputField(k,f[k])).join('')+'</div></details>';
 view('<p class="back"><a href="'+catalogueHref(item?.id)+'">Annulla</a></p><h1 class="page">'+(item?'Modifica anagrafica':'Nuovo strumento')+'</h1><section class="block">'+(locked?'<p class="note">Strumento associato allo storico: puoi correggere solo la denominazione.</p>':'<p class="note">Compila le condizioni come riportate nei documenti dello strumento.</p>')+'<form id="catalogue-form" class="catalogue-form"><div class="catalogue-form-grid">'+form+'</div>'+extra+'<p class="note">Salvataggio nel database locale. Il backup patrimoniale sarà attivato separatamente.</p><div class="actions"><button type="submit" class="btn primary">'+summaryIcon('check')+' Salva</button><a class="btn" href="'+catalogueHref(item?.id)+'">Annulla</a></div></form></section>');
}
function renderCatalogue(){
 const app=document.getElementById('app');app.dataset.view='strumenti';setTab('strumenti');
 const d=CATALOGUE;if(!d)return;
 if(d.status!=='ready'){view('<h1 class="page">Strumenti</h1><section class="block"><h2>Archivio non collegato</h2><p>Il database gestionale non è ancora disponibile.</p><button class="btn primary" data-act="reload">Riprova</button> <a class="btn" href="#/legacy">Vista precedente</a></section>');return;}
 const [,arg,edit]=location.hash.replace(/^#\/?/,'').split('/'),item=d.items.find(i=>String(i.id)===arg);
 if(arg==='nuovo'||item&&edit==='modifica'){renderCatalogueForm(item);return;}
 if(item){const f=item.fields,p=item.position;
  const detail=Object.entries(f).filter(([k,v])=>v!=null&&v!==''&&k!=='name'&&k!=='ticker').map(([k,v])=>'<dt>'+esc(fieldLabels[k]??k)+'</dt><dd>'+esc(dates.has(k)?dt(v):percentages.has(k)?summaryDecimal(v,true):decimals.has(k)?String(v).replace('.',','):v)+'</dd>').join('');
  view('<p class="back"><a href="#/strumenti">Strumenti</a></p><h1 class="page">'+esc(f.ticker)+'</h1><header class="hero"><p class="label">'+esc(f.name)+'</p><p class="total">'+summaryDecimal(p?.value)+'</p><p class="meta">'+(p?summaryStatus(p.status)+' · '+dt(d.asOf):'Nessuna posizione aperta')+'</p></header><section class="block"><h2>Posizione</h2><dl class="kv"><dt>Quantità</dt><dd>'+esc(p?.quantity?.replace('.',',')??'–')+'</dd>'+summaryRow('Costo di carico',p?.cost)+summaryRow('Plus/minus latente',p?.unrealized)+summaryRow('Proventi netti registrati',p?.proceedsNet)+'<dt>Prezzo</dt><dd>'+esc(p?.price?.replace('.',',')??'–')+' '+esc(f.quotation==='% nominale'?'%':f.currency??'')+'</dd><dt>Data prezzo</dt><dd>'+dt(p?.priceDate)+'</dd><dt>Rateo per 100 nominali</dt><dd>'+esc(p?.rateo?.replace('.',',')??'–')+'</dd><dt>Coefficiente</dt><dd>'+esc(p?.coefficient?.replace('.',',')??'–')+'</dd></dl></section><section class="block"><h2>Anagrafica</h2><dl class="kv">'+detail+'</dl>'+(item.plans.length?'<h3>Piano cedolare</h3>'+item.plans.map(x=>'<div class="summary-allocation-row"><span>'+dt(x.date_from)+' – '+dt(x.date_to)+'</span><strong>'+summaryDecimal(x.annual_rate,true)+'</strong></div>').join(''):'')+'<a class="btn" href="'+catalogueHref(item.id)+'/modifica">Modifica '+summaryIcon('chevron-right')+'</a></section>');return;
 }
 if(arg){view('<h1 class="page">Strumento non trovato</h1><a class="btn" href="#/strumenti">Torna agli strumenti</a>');return;}
 view('<h1 class="page">Strumenti</h1><div class="catalogue-toolbar"><a class="btn primary" href="#/strumenti/nuovo">'+summaryIcon('list')+' Nuovo strumento</a><button class="btn" data-act="reload">'+summaryIcon('refresh')+' Aggiorna</button></div><section class="block"><div class="catalogue-filter"><label>Ricerca<input id="catalogue-search" type="search" value="'+esc(catalogueQuery)+'" placeholder="Ticker, ISIN, denominazione" autocomplete="off"></label><div class="summary-mode" role="group" aria-label="Posizioni">'+[['all','Tutti'],['open','Aperte'],['other','Non detenuti']].map(([k,n])=>'<button class="chip" data-act="catalogue-filter" data-k="'+k+'" aria-pressed="'+(catalogueFilter===k)+'">'+n+'</button>').join('')+'</div></div><div id="catalogue-list"></div><p class="note">Valorizzazioni al '+dt(d.asOf)+'</p></section>');listCatalogue();
}
async function saveCatalogue(form){
 const done=PortfolioUI.busy('catalogue-save','Salvataggio anagrafica…',form.querySelector('[type=submit]'));if(!done)return;
 const hash=location.hash;const [,arg]=hash.replace(/^#\/?/,'').split('/'),item=CATALOGUE.items.find(i=>String(i.id)===arg);
 const controls=[...form.querySelectorAll('input,select,button')].filter(el=>!el.disabled);
 try{
  const values={};for(const k of Object.keys(fieldLabels)){const el=form.elements.namedItem(k);if(el)values[k]=inputValue(el.value,k);}
  const body={id:item?.id??null,revision:item?.revision??null,fields:values};
  if(!item?.locked)body.plans=[...form.querySelectorAll('.catalogue-plan')].map(row=>Object.fromEntries(['date_from','date_to','annual_rate','notes'].map(k=>[k,inputValue(row.querySelector('[name="'+k+'"]').value,k)])));
  controls.forEach(el=>el.disabled=true);form.setAttribute('aria-busy','true');
  const result=await postJ('/api/instruments',body);if(result.ok!==true||result.storage!=='sqlite_local')throw Error('Salvataggio non confermato.');
  SUMMARY=null;CATALOGUE=null;CALENDAR=null;SIMULATION=null;FISCAL=null;HISTORY=null;SETTINGS=null;simulationResult=null;
  PortfolioUI.notify('Anagrafica salvata nel database locale.','success');
  if(location.hash===hash){location.hash=catalogueHref(result.id);await loadCatalogue(false,true);}
 }catch(e){PortfolioUI.notify('Salvataggio non riuscito: '+e.message,'error');}
 finally{controls.forEach(el=>el.disabled=false);form.removeAttribute('aria-busy');done();}
}
document.addEventListener('invalid',e=>{const panel=e.target.closest?.('details');if(panel)panel.open=true;},true);
document.addEventListener('input',e=>{if(e.target.id==='catalogue-search'){catalogueQuery=e.target.value;listCatalogue();}});


let MOVEMENTS=null,movementFilters={},movementLimit=60;
const movementRoute=()=>currentSection()==='movimenti';
const movementHref=(id='',edit=false)=> '#/movimenti'+(id?'/'+id:'')+(edit?'/modifica':'');
const movementFields={operation_date:'Data operazione',settlement_date:'Data valuta (se nota)',instrument_id:'Strumento',account_id:'Conto (se associato)',operation:'Operazione',quantity:'Quantità / nominale',price:'Prezzo di eseguito',amount_eur:'Importo lordo (€)',accrued_eur:'Rateo (€)',commission_eur:'Commissioni (€)',tobin_eur:'Tobin tax (€)',fx_rate:'Cambio: valuta per EUR',actual_tax_eur:'Imposta effettiva (€; vuoto = non nota)',index_ratio:'Coefficiente di indicizzazione',issue_discount_eur:'Disaggio (€; se pertinente)',notes:'Note'};
const movementNumbers=new Set(['quantity','price','amount_eur','accrued_eur','commission_eur','tobin_eur','fx_rate','actual_tax_eur','index_ratio','issue_discount_eur']);
const mvTrade=op=>['Acquisto','Vendita','Rimborso'].includes(op);
const mvIncome=op=>INC.includes(op);
function movementOptions(k,value,options,required=false){
 return '<label>'+esc(movementFields[k]??k)+'<select name="'+k+'" '+(required?'required':'')+'>'+options.map(([a,b])=>'<option value="'+esc(a)+'"'+(String(value??'')===String(a)?' selected':'')+'>'+esc(b)+'</option>').join('')+'</select></label>';
}
function movementInput(k,v,required=false){
 const isDate=['operation_date','settlement_date','from','to'].includes(k),isNumeric=movementNumbers.has(k);
 return '<label data-movement-field="'+k+'">'+esc(movementFields[k]??({from:'Dal',to:'Al',sequence:'Sequenza giornaliera (facoltativa)',reason:'Motivazione della rettifica / duplicato'}[k]??k))+'<input name="'+k+'" value="'+esc(v==null?'':isDate?PortfolioControls.displayDate(v):isNumeric?String(v).replace('.',','):v)+'" '+(required?'required ':'')+(isDate?'data-picker="date" ':isNumeric?'inputmode="decimal" ':k==='sequence'?'inputmode="numeric" ':'')+'maxlength="'+(['notes','reason'].includes(k)?500:80)+'" autocomplete="off"></label>';
}
async function loadMovements(force=false,keep=false,button=null){
 const done=PortfolioUI.busy('movements',force?'Aggiornamento movimenti…':'Caricamento registro movimenti…',button);if(!done)return false;
 const a=document.getElementById('app');a.setAttribute('aria-busy','true');
 if(!MOVEMENTS&&movementRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Caricamento registro…</p>');
 try{MOVEMENTS=await PortfolioUI.request('/api/movements');if(movementRoute()){a.dataset.view='movimenti';setTab('movimenti');renderMovementRegister();if(!keep)window.scrollTo(0,0);}if(force)PortfolioUI.notify(MOVEMENTS.status==='ready'?'Registro aggiornato.':'Archivio gestionale non collegato.',MOVEMENTS.status==='ready'?'success':'info');return MOVEMENTS.status==='ready';}
 catch(e){if(movementRoute()&&!MOVEMENTS)view('<h1 class="page">Movimenti</h1><section class="block"><p>Registro non disponibile.</p><button class="btn primary" data-act="reload">Riprova</button></section>');PortfolioUI.notify('Caricamento non riuscito: '+e.message,'error');return false;}
 finally{a.removeAttribute('aria-busy');done();}
}
function movementInstrument(id){return MOVEMENTS.instruments.find(i=>i.id===id);}
function movementAccount(id){return MOVEMENTS.accounts.find(i=>i.id===id);}
function renderMovementRegister(){
 if(!MOVEMENTS)return;
 if(MOVEMENTS.status!=='ready'){view('<h1 class="page">Movimenti</h1><section class="block"><h2>Archivio gestionale non collegato</h2><p>Il registro richiede il database SQLite. Nessun movimento è stato salvato.</p><button class="btn" data-act="reload">Riprova</button> <a class="btn" href="#/legacy">Vista precedente</a></section>');return;}
 const [,arg,edit]=location.hash.replace(/^#\/?/,'').split('/'),item=MOVEMENTS.items.find(i=>String(i.id)===arg);
 if(arg==='nuovo'||item&&edit==='modifica'&&item.editable){renderMovementForm(item);return;}
 if(item){const f=item.fields,c=item.calculation;
  const detail=Object.entries(f).filter(([k,v])=>v!=null&&v!=='').map(([k,v])=>'<dt>'+esc(movementFields[k]??k)+'</dt><dd class="movement-detail-value">'+esc(k.endsWith('_date')?dt(v):k==='instrument_id'?(movementInstrument(v)?.ticker??'–'):k==='account_id'?(movementAccount(v)?.name??'–'):movementNumbers.has(k)?String(v).replace('.',','):v)+'</dd>').join('');
  view('<p class="back"><a href="'+movementHref()+'">Movimenti</a></p><h1 class="page">'+esc(f.operation)+'</h1><section class="block"><dl class="kv">'+detail+'<dt>Sequenza</dt><dd>'+item.sequence+'</dd><dt>Flusso lordo</dt><dd>'+summaryDecimal(c.gross)+'</dd><dt>Flusso netto effettivo</dt><dd>'+summaryDecimal(c.net)+'</dd><dt>Quantità precedente</dt><dd>'+esc(c.qtyBefore)+'</dd></dl><p class="note">'+(item.imported?'Importato da Excel. Le stime storiche non sono imposte effettive.':'Registrazione gestionale SQLite.')+'</p>'+(item.editable?'<a class="btn primary" href="'+movementHref(item.id,true)+'">Rettifica movimento</a>':'<p class="note">Movimento di liquidità: <a href="#/liquidita">apri il relativo modulo</a>.</p>')+'</section>');return;}
 if(arg){view('<h1 class="page">Movimento non trovato</h1><a class="btn" href="'+movementHref()+'">Torna al registro</a>');return;}
 const f=movementFilters,types=[...new Set([...MOVEMENTS.operations,...MOVEMENTS.items.map(i=>i.fields.operation)])],instruments=[['','Tutti'],...MOVEMENTS.instruments.map(i=>[i.id,i.ticker+' — '+i.name])];
 const items=MOVEMENTS.items.filter(i=>{const m=i.fields;return(!f.operation||m.operation===f.operation)&&(!f.instrument_id||String(m.instrument_id)===f.instrument_id)&&(!f.from||m.operation_date>=f.from)&&(!f.to||m.operation_date<=f.to);});
 view('<h1 class="page">Movimenti</h1><div class="catalogue-toolbar"><a class="btn primary" href="'+movementHref('nuovo')+'">'+summaryIcon('list')+' Nuovo movimento</a><a class="btn" href="#/scambio">Import / export</a><button class="btn" data-act="reload">'+summaryIcon('refresh')+' Aggiorna</button></div><section class="block"><form id="movement-filters" class="catalogue-form"><div class="catalogue-form-grid">'+movementOptions('operation',f.operation,[['','Tutte'],...types.map(t=>[t,t])])+movementOptions('instrument_id',f.instrument_id,instruments)+movementInput('from',f.from)+movementInput('to',f.to)+'</div><div class="actions"><button type="submit" class="btn">Filtra</button><button type="button" class="btn" data-act="movement-reset">Azzera filtri</button></div></form></section><section class="block"><h2>Registro · '+items.length+' operazioni</h2>'+(items.length?items.slice(0,movementLimit).map(i=>{const m=i.fields,c=i.calculation;return '<a class="catalogue-row movement-row" href="'+movementHref(i.id)+'"><span><strong>'+esc(m.operation)+' · '+esc(movementInstrument(m.instrument_id)?.ticker??movementAccount(m.account_id)?.name??'Portafoglio')+'</strong><small>'+dt(m.operation_date)+(m.settlement_date?' · Valuta '+dt(m.settlement_date):'')+'</small><small>'+esc(m.quantity!=null?'Quantità '+String(m.quantity).replace('.',','):m.notes??'')+'</small></span><span class="catalogue-value"><strong class="'+summaryClass(c.net)+'">'+summaryDecimal(c.net??c.gross)+'</strong><small>'+esc(c.net==null?'Lordo · netto non noto':'Netto effettivo')+'</small></span>'+summaryIcon('chevron-right')+'</a>';}).join(''):'<p class="note">Nessun movimento corrispondente.</p>')+(items.length>movementLimit?'<button class="btn" data-act="movement-more">Mostra altri</button>':'')+'</section>');
}
function renderMovementForm(item){
 const draft=!item?simulationDraft:null;simulationDraft=null;
 const f=item?.fields??draft??{},ops=MOVEMENTS.operations,accounts=[['','Non associato'],...MOVEMENTS.accounts.map(i=>[i.id,i.name])],instruments=[['','Seleziona strumento'],...MOVEMENTS.instruments.map(i=>[i.id,i.ticker+' — '+i.name])];
 const op=f.operation??'Acquisto';
 view('<p class="back"><a href="'+movementHref(item?.id)+'">Annulla e torna indietro</a></p><h1 class="page">'+(item?'Rettifica movimento':'Nuovo movimento')+'</h1><section class="block"><p class="note">Registra esclusivamente dati di eseguito o documentati. Il campo imposta vuoto significa non nota; zero significa confermata assente. I salvataggi sono locali al database SQLite: la persistenza remota patrimoniale sarà collaudata nella fase 10.</p>'+(draft?'<p class="note">Bozza dalla simulazione: verifica ogni dato con l’eseguito reale. Date e imposta effettiva non trasferite.</p>':'')+(item?.imported?'<p class="note">La rettifica conserva il riferimento originale nell’audit e non riutilizza le stime Excel. Verifica costi, cambio e coefficiente contro la documentazione dell’intermediario.</p>':'')+'<form id="movement-form" class="catalogue-form"><div class="catalogue-form-grid">'+movementOptions('operation',op,ops.map(o=>[o,o]),true)+movementInput('operation_date',f.operation_date,true)+movementInput('settlement_date',f.settlement_date)+movementOptions('instrument_id',f.instrument_id,instruments)+movementOptions('account_id',f.account_id,accounts)+[...movementNumbers].map(k=>movementInput(k,f[k])).join('')+movementInput('sequence',item?.sequence)+movementInput('notes',f.notes)+movementInput('reason',null,!!item)+'</div><p class="note">Sequenza vuota: inserimento in coda alla giornata. In rettifica, la sequenza originale è mantenuta se la data non cambia; per una nuova data lascia vuoto per accodare.</p><label class="movement-check"><input type="checkbox" name="confirmDuplicate"> Confermo un possibile duplicato, motivandolo</label>'+(draft?'<label class="movement-check"><input type="checkbox" name="confirmSimulation" required> Confermo che i valori sono stati verificati sull’eseguito effettivo.</label>':'')+(item?.imported?'<label class="movement-check"><input type="checkbox" name="confirmImported" required> Confermo di aver verificato i valori importati</label>':'')+'<div class="actions"><button class="btn primary" type="submit">Salva '+(item?'rettifica':'movimento')+'</button><a class="btn" href="'+movementHref(item?.id)+'">Annulla</a></div></form></section>');
 refreshMovementFields();
}
function refreshMovementFields(){
 const form=document.getElementById('movement-form');if(!form)return;
 const op=form.elements.operation.value,i=movementInstrument(Number(form.elements.instrument_id.value)),trade=mvTrade(op),income=mvIncome(op),split=op==='Frazionamento';
 const allowed=new Set(trade?['quantity','price','commission_eur','tobin_eur','actual_tax_eur',...(i?.quotation==='% nominale'?['accrued_eur',...(op==='Acquisto'?[]:['issue_discount_eur'])]:[]),...(i?.currency&&i.currency!=='EUR'?['fx_rate']:[]),...(i?.indexed?['index_ratio']:[])]:split?['quantity']:income?['amount_eur','actual_tax_eur']:['amount_eur']);
 const required=new Set(trade?['quantity','price','commission_eur','tobin_eur',...(i?.quotation==='% nominale'?['accrued_eur']:[]),...(i?.currency&&i.currency!=='EUR'?['fx_rate']:[]),...(i?.indexed?['index_ratio']:[])]:split?['quantity']:['amount_eur']);
 for(const k of movementNumbers){const input=form.elements.namedItem(k);input.disabled=!allowed.has(k);input.required=required.has(k);input.closest('label').hidden=!allowed.has(k);}
 form.elements.instrument_id.required=trade||income||split;
}
function movementValue(raw,k){
 const v=String(raw??'').trim();if(!v)return null;
 if(['operation_date','settlement_date','from','to'].includes(k)){const d=PortfolioControls.isoDate(v);if(!d)throw Error('Data non valida: '+v);return d;}
 if(['instrument_id','account_id','sequence'].includes(k)){if(!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v)))throw Error('Identificativo o sequenza non validi.');return Number(v);}
 if(movementNumbers.has(k)){if(!/^-?\d+(?:,\d+)?$/.test(v))throw Error('Usa la virgola come separatore decimale: '+movementFields[k]);return v.replace(',','.');}
 return v;
}
async function saveMovement(form){
 const done=PortfolioUI.busy('movement-save','Verifica e salvataggio movimento…',form.querySelector('[type=submit]'));if(!done)return;
 const hash=location.hash,item=MOVEMENTS.items.find(i=>String(i.id)===hash.split('/')[2]);
 const controls=[...form.querySelectorAll('input,select,button')].filter(el=>!el.disabled);
 try{
  const fields={};for(const k of Object.keys(movementFields)){const el=form.elements.namedItem(k);if(el&&!el.disabled)fields[k]=movementValue(el.value,k);}
  const body={id:item?.id??null,revision:item?.revision??null,fields,reason:movementValue(form.elements.reason.value,'reason'),confirmDuplicate:form.elements.confirmDuplicate.checked,sequence:movementValue(form.elements.sequence.value,'sequence')};
  controls.forEach(el=>el.disabled=true);form.setAttribute('aria-busy','true');
  const result=await postJ('/api/movements',body);if(result.ok!==true||result.storage!=='sqlite_local')throw Error('Salvataggio non confermato.');
  SUMMARY=null;CATALOGUE=null;MOVEMENTS=null;CASH=null;CALENDAR=null;SIMULATION=null;FISCAL=null;HISTORY=null;SETTINGS=null;simulationResult=null;simulationDraft=null;
  PortfolioUI.notify('Movimento salvato nel database locale.','success');
  if(location.hash===hash){location.hash=movementHref(result.id);await loadMovements(false,true);}
 }catch(e){PortfolioUI.notify('Salvataggio non riuscito: '+e.message,'error');}
 finally{controls.forEach(el=>el.disabled=false);form.removeAttribute('aria-busy');done();}
}


let CASH=null,cashFilter='',cashLimit=60;
const cashRoute=()=>currentSection()==='liquidita';
const cashHref=(type='',id='')=>'#/liquidita'+(type?'/'+type:'')+(id?'/'+id:'');
const cashAccount=id=>CASH?.liquidity?.accounts?.find(a=>a.id===id);
const cashLabels={name:'Nome conto',intermediary:'Intermediario',openingBalance:'Saldo iniziale (EUR)',openingDate:'Data saldo iniziale',notes:'Note',reason:'Motivazione',operation:'Operazione',date:'Data effettiva di regolamento',accountId:'Conto di origine',destinationId:'Conto di destinazione',amount:'Importo lordo (EUR)',tax:'Imposta effettiva (EUR; vuoto = non nota)'};
function cashInput(k,v,required=false){
 const isDate=['openingDate','date'].includes(k),numeric=['openingBalance','amount','tax'].includes(k);
 return '<label data-cash-field="'+k+'">'+esc(cashLabels[k]??k)+'<input name="'+k+'" value="'+esc(v==null?'':isDate?PortfolioControls.displayDate(v):numeric?String(v).replace('.',','):v)+'" '+(required?'required ':'')+(isDate?'data-picker="date" ':numeric?'inputmode="decimal" ':'')+'maxlength="'+(['notes','reason'].includes(k)?500:k==='name'?100:160)+'" autocomplete="off"></label>';
}
function cashSelect(k,v,options,required=false){
 return '<label data-cash-field="'+k+'">'+esc(cashLabels[k]??k)+'<select name="'+k+'" '+(required?'required':'')+'>'+options.map(([a,b])=>'<option value="'+esc(a)+'"'+(String(v??'')===String(a)?' selected':'')+'>'+esc(b)+'</option>').join('')+'</select></label>';
}
async function loadCash(force=false,keep=false,button=null){
 const done=PortfolioUI.busy('cash',force?'Aggiornamento liquidità…':'Caricamento conti e liquidità…',button);if(!done)return false;
 const a=document.getElementById('app');a.setAttribute('aria-busy','true');
 if(!CASH&&cashRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Caricamento liquidità…</p>');
 try{CASH=await PortfolioUI.request('/api/liquidity');if(cashRoute()){a.dataset.view='liquidita';setTab('liquidita');renderCash();if(!keep)window.scrollTo(0,0);}if(force)PortfolioUI.notify(CASH.status==='ready'?'Liquidità aggiornata.':'Archivio gestionale non collegato.',CASH.status==='ready'?'success':'info');return CASH.status==='ready';}
 catch(e){if(cashRoute()&&!CASH)view('<h1 class="page">Liquidità</h1><section class="block"><p>Archivio non disponibile.</p><button class="btn" data-act="reload">Riprova</button></section>');PortfolioUI.notify('Caricamento non riuscito: '+e.message,'error');return false;}
 finally{a.removeAttribute('aria-busy');done();}
}
function renderCash(){
 if(!CASH)return;
 if(CASH.status!=='ready'){view('<h1 class="page">Liquidità</h1><section class="block"><h2>Archivio gestionale non collegato</h2><p>Nessun saldo è stato inventato o salvato.</p><button class="btn" data-act="reload">Riprova</button></section>');return;}
 const [,type,key]=location.hash.replace(/^#\/?/,'').split('/'),li=CASH.liquidity;
 if(type==='conto'){const a=key==='nuovo'?null:cashAccount(Number(key));if(key==='nuovo'||a?.currency==='EUR'){renderCashAccount(a);return;}}
 if(type==='movimento'){const e=key==='nuovo'?null:CASH.events.find(x=>String(x.id)===key);if(key==='nuovo'||e?.editable){renderCashEvent(e);return;}}
 if(type){view('<h1 class="page">Elemento non modificabile</h1><a class="btn" href="'+cashHref()+'">Torna a Liquidità</a>');return;}
 const rows=li.accounts.map(a=>'<details class="summary-position summary-details cash-account"><summary><span><strong>'+esc(a.name)+'</strong><small>'+esc(a.intermediary??a.currency)+'</small></span><span class="summary-position-value"><strong>'+summaryDecimal(a.value)+'</strong><small>'+esc(summaryStatus(a.status))+'</small></span>'+summaryIcon('chevron-down')+'</summary><dl class="kv"><dt>Saldo iniziale</dt><dd>'+summaryDecimal(a.openingBalance)+'</dd><dt>Data saldo iniziale</dt><dd>'+dt(a.openingDate)+'</dd><dt>Data riferimento</dt><dd>'+dt(a.date)+'</dd><dt>Fonte</dt><dd>'+esc(a.source??'–')+'</dd>'+(a.value==null&&a.partial!=null?'<dt>Saldo parziale noto</dt><dd>'+summaryDecimal(a.partial)+'</dd>':'')+(a.observation?'<dt>Ultimo saldo osservato</dt><dd>'+summaryDecimal(a.observation.balance)+' · '+dt(a.observation.as_of_date)+'</dd>':'')+'</dl>'+(a.issues.length?'<ul class="note">'+a.issues.map(i=>'<li>'+esc(i)+'</li>').join('')+'</ul>':'')+(a.notes?'<p class="note">'+esc(a.notes)+'</p>':'')+(a.currency==='EUR'?'<a class="btn" href="'+cashHref('conto',a.id)+'">Modifica conto</a>':'<p class="note">Conto non EUR: sola consultazione; conversione non supportata.</p>')+'</details>').join('');
 const events=CASH.events.filter(e=>!cashFilter||String(e.accountId)===cashFilter||String(e.destinationId)===cashFilter);
 const ev=events.slice(0,cashLimit).map(e=>{const desc=esc(cashAccount(e.accountId)?.name??'Conto non trovato')+(e.destinationId?' → '+esc(cashAccount(e.destinationId)?.name??'Conto non trovato'):'');const body='<span><strong>'+esc(e.operation)+'</strong><small>'+dt(e.date)+' · '+desc+'</small><small>'+esc(e.valid?(e.tax!=null?'Imposta effettiva '+summaryDecimal(e.tax):e.operation==='Interessi conto'?'Imposta non nota':e.notes??''):'Da riconciliare')+'</small></span><span class="catalogue-value"><strong>'+summaryDecimal(e.amount)+'</strong><small>'+esc(e.operation==='Trasferimento interno'?'Giroconto':'Importo registrato')+'</small></span>';
 return e.editable?'<a class="catalogue-row cash-event" href="'+cashHref('movimento',e.id)+'">'+body+summaryIcon('chevron-right')+'</a>':'<div class="catalogue-row cash-event">'+body+'</div>';}).join('');
 view('<h1 class="page">Liquidità</h1><header class="hero"><p class="label">Saldo complessivo registrato</p><p class="total num">'+summaryDecimal(li.value)+'</p><p class="meta">'+dt(CASH.asOf)+' · '+summaryStatus(li.status)+'</p><p class="note">Importi riferiti ai soli conti registrati. I saldi ricostruiti devono essere confrontati con gli estratti conto.</p></header><div class="catalogue-toolbar"><a class="btn primary" href="'+cashHref('conto','nuovo')+'">Nuovo conto</a>'+(li.accounts.some(a=>a.currency==='EUR')?'<a class="btn" href="'+cashHref('movimento','nuovo')+'">Registra movimento</a>':'')+'<button class="btn" data-act="reload">'+summaryIcon('refresh')+' Aggiorna</button></div><section class="block"><h2>Conti · '+li.accounts.length+'</h2>'+(rows||'<p class="note">Nessun conto registrato.</p>')+(li.unassigned?'<p class="note" role="status">Movimenti senza conto associato dopo il saldo iniziale: '+li.unassigned+'. Totale non riconciliabile.</p>':'')+'</section><section class="block"><h2>Movimenti di liquidità · '+events.length+'</h2><div class="catalogue-form">'+cashSelect('accountFilter',cashFilter,[['','Tutti i conti'],...li.accounts.map(a=>[a.id,a.name])]).replace('name="accountFilter"','name="accountFilter" id="cash-filter"')+'</div>'+(ev||'<p class="note">Nessun movimento di liquidità.</p>')+(events.length>cashLimit?'<button class="btn" data-act="cash-more">Mostra altri</button>':'')+'<p class="note">Gli acquisti, vendite e proventi associati ai conti restano consultabili nel <a href="#/movimenti">registro movimenti</a>.</p></section>');
 const lab=document.querySelector('[data-cash-field=accountFilter]');if(lab&&lab.firstChild.nodeType===3)lab.firstChild.textContent='Filtra per conto';
}
function renderCashAccount(a){
 view('<p class="back"><a href="'+cashHref()+'">Liquidità</a></p><h1 class="page">'+(a?'Modifica conto':'Nuovo conto')+'</h1><section class="block"><p class="note">Conto in EUR. Il saldo iniziale è il saldo di chiusura della data indicata, già comprensivo dei movimenti regolati fino a quel giorno. Non costituisce un versamento. Lascia entrambi i campi vuoti se non lo conosci.</p><form id="cash-account-form" class="catalogue-form"><div class="catalogue-form-grid">'+cashInput('name',a?.name,true)+cashInput('intermediary',a?.intermediary)+cashInput('openingBalance',a?.openingBalance)+cashInput('openingDate',a?.openingDate)+cashInput('notes',a?.notes)+(a?cashInput('reason',null):'')+'</div>'+(a?'<p class="note">Se cambi il saldo iniziale o la relativa data, indica il motivo. Lo storico non viene cancellato.</p>':'')+'<div class="actions"><button type="submit" class="btn primary">Salva conto</button><a class="btn" href="'+cashHref()+'">Annulla</a></div></form></section>');
}
function renderCashEvent(e){
 const accounts=[['','Seleziona conto'],...CASH.liquidity.accounts.filter(a=>a.currency==='EUR').map(a=>[a.id,a.name])];
 const ops=e?(e.operation==='Trasferimento interno'?['Trasferimento interno']:CASH.operations.filter(o=>o!=='Trasferimento interno')):CASH.operations;
 view('<p class="back"><a href="'+cashHref()+'">Liquidità</a></p><h1 class="page">'+(e?'Rettifica movimento di liquidità':'Nuovo movimento di liquidità')+'</h1><section class="block"><p class="note">Registra dati effettivi. Per un trasferimento interno entrambi i conti devono aver regolato l’operazione alla stessa data; i due movimenti saranno salvati insieme. Le commissioni del giroconto si registrano separatamente.</p><form id="cash-event-form" class="catalogue-form"><div class="catalogue-form-grid">'+cashSelect('operation',e?.operation??'Versamento',ops.map(o=>[o,o]),true)+cashInput('date',e?.date,true)+cashSelect('accountId',e?.accountId,accounts,true)+cashSelect('destinationId',e?.destinationId,accounts)+cashInput('amount',e?.amount,true)+cashInput('tax',e?.tax)+cashInput('notes',e?.notes)+cashInput('reason',null,!!e)+'</div><label class="movement-check"><input type="checkbox" name="confirmDuplicate"> Confermo un possibile duplicato, motivandolo</label><p class="note">Il saldo iniziale di chiusura include già i movimenti regolati entro quella data. I salvataggi sono locali al database SQLite.</p><div class="actions"><button type="submit" class="btn primary">Salva '+(e?'rettifica':'movimento')+'</button><a class="btn" href="'+cashHref()+'">Annulla</a></div></form></section>');
 refreshCashFields();
}
function refreshCashFields(){
 const f=document.getElementById('cash-event-form');if(!f)return;
 for(const [k,show] of [['destinationId',f.elements.operation.value==='Trasferimento interno'],['tax',f.elements.operation.value==='Interessi conto']]){
 const el=f.elements.namedItem(k);el.disabled=!show;el.required=show&&k==='destinationId';el.closest('label').hidden=!show;
 // Custom select trigger is a sibling of the select and must mirror disabled.
 const trigger=el.nextElementSibling;if(trigger?.tagName==='BUTTON')trigger.disabled=!show;
 }
}
function cashValue(v,k){
 v=String(v??'').trim();if(!v)return null;
 if(['date','openingDate'].includes(k)){const d=PortfolioControls.isoDate(v);if(!d)throw Error('Data non valida: '+v);return d;}
 if(['accountId','destinationId'].includes(k)){if(!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v)))throw Error('Conto non valido.');return Number(v);}
 if(['amount','tax','openingBalance'].includes(k)){if(!/^-?\d+(?:,\d+)?$/.test(v))throw Error('Usa la virgola come separatore decimale: '+cashLabels[k]);return v.replace(',','.');}return v;
}
async function saveCash(form,action){
 const done=PortfolioUI.busy('cash-save','Verifica e salvataggio…',form.querySelector('[type=submit]'));if(!done)return;
 const hash=location.hash,key=Number(hash.split('/')[3]),old=action==='account'?cashAccount(key):CASH.events.find(e=>e.id===key);
 const controls=[...form.querySelectorAll('input,select,button')].filter(el=>!el.disabled);
 try{const b={action,id:old?.id??null,revision:old?.revision??null};
 const keys=action==='account'?['name','intermediary','openingBalance','openingDate','notes','reason']:['operation','date','accountId','destinationId','amount','tax','notes','reason'];
 for(const k of keys){const el=form.elements.namedItem(k);if(el&&!el.disabled)b[k]=cashValue(el.value,k);}
 if(action==='event')b.confirmDuplicate=form.elements.confirmDuplicate.checked;
 controls.forEach(el=>el.disabled=true);form.setAttribute('aria-busy','true');
 const r=await postJ('/api/liquidity',b);if(r.ok!==true||r.storage!=='sqlite_local')throw Error('Salvataggio non confermato.');
 CASH=null;SUMMARY=null;CATALOGUE=null;MOVEMENTS=null;CALENDAR=null;SIMULATION=null;FISCAL=null;HISTORY=null;SETTINGS=null;simulationResult=null;simulationDraft=null;
 PortfolioUI.notify('Dati di liquidità salvati nel database locale.','success');
 if(location.hash===hash){location.hash=cashHref();await loadCash(false,true);}
 }catch(e){PortfolioUI.notify('Salvataggio non riuscito: '+e.message,'error');}
 finally{controls.forEach(el=>el.disabled=false);form.removeAttribute('aria-busy');done();}
}


let CALENDAR=null,calendarFilter={},calendarPeriod={},calendarLimit=60;
const calendarRoute=()=>currentSection()==='calendario';
const calendarHref=(key='')=>'#/calendario'+(key?'/'+key:'');
const calendarNames={from:'Dal',to:'Al',instrumentId:'Strumento',type:'Tipo evento',date:'Data prevista',notes:'Fonte / note',reason:'Motivazione della rettifica',status:'Stato'};
const calendarStatuses={contractual:'Lordo contrattuale teorico',estimated:'Da stimare',conditional:'Condizionato',past_due:'Previsione passata',not_held:'Non detenuto oggi',reconcile:'Da riconciliare',recorded:'Registrato · valuta nota',unconfirmed_date:'Data valuta non confermata',pending_settlement:'Regolamento futuro'};
const calendarInstrument=id=>CALENDAR?.instruments?.find(i=>i.id===id);
function calInput(k,v,required=false){
 const isDate=['from','to','date'].includes(k);
 return '<label>'+esc(calendarNames[k])+'<input name="'+k+'" value="'+esc(v==null?'':isDate?PortfolioControls.displayDate(v):v)+'" '+(required?'required ':'')+(isDate?'data-picker="date" ':'')+'maxlength="'+(isDate?10:500)+'" autocomplete="off"></label>';
}
function calSelect(k,v,options,required=false){
 return '<label>'+esc(calendarNames[k])+'<select name="'+k+'" '+(required?'required ':'')+'>'+options.map(([a,b])=>'<option value="'+esc(a)+'"'+(String(v??'')===String(a)?' selected':'')+'>'+esc(b)+'</option>').join('')+'</select></label>';
}
async function loadCalendar(force=false,keep=false,button=null,period=calendarPeriod){
 const done=PortfolioUI.busy('calendar',force?'Aggiornamento calendario…':'Caricamento calendario finanziario…',button);if(!done)return false;
 const a=document.getElementById('app');a.setAttribute('aria-busy','true');
 if(!CALENDAR&&calendarRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Caricamento calendario…</p>');
 try{
  const q=new URLSearchParams();if(period.from)q.set('from',period.from);if(period.to)q.set('to',period.to);
  const next=await PortfolioUI.request('/api/calendar'+(q.size?'?'+q.toString():''));
  CALENDAR=next;calendarPeriod={from:next.from??period.from,to:next.to??period.to};
  if(calendarRoute()){a.dataset.view='calendario';setTab('calendario');renderCalendar();if(!keep)window.scrollTo(0,0);}
  if(force)PortfolioUI.notify(CALENDAR.status==='ready'?'Calendario aggiornato.':'Archivio gestionale non collegato.',CALENDAR.status==='ready'?'success':'info');
  return CALENDAR.status==='ready';
 }catch(e){if(calendarRoute()&&!CALENDAR)view('<h1 class="page">Calendario</h1><section class="block"><p>Calendario non disponibile.</p><button class="btn" data-act="reload">Riprova</button></section>');PortfolioUI.notify('Caricamento non riuscito: '+e.message,'error');return false;}
 finally{a.removeAttribute('aria-busy');done();}
}
function calendarMatches(e){
 const f=calendarFilter;return (!f.instrumentId||String(e.instrumentId)===f.instrumentId)&&(!f.type||e.type===f.type)&&(!f.status||e.status===f.status);
}
function calendarTitle(e){const i=calendarInstrument(e.instrumentId);return esc(e.type)+(i?' · '+esc(i.ticker):'');}
function renderCalendar(){
 if(!CALENDAR)return;
 if(CALENDAR.status!=='ready'){view('<h1 class="page">Calendario</h1><section class="block"><h2>Archivio gestionale non collegato</h2><p>Le previsioni Excel non vengono usate come incassi effettivi.</p><button class="btn" data-act="reload">Riprova</button></section>');return;}
 const arg=location.hash.replace(/^#\/?/,'').split('/')[1];
 if(arg==='nuovo'){renderCalendarForm(null,null);return;}
 if(arg&&/^\d+$/.test(arg)){
  const id=Number(arg),e=CALENDAR.forecasts.find(x=>x.imported.some(z=>z.id===id&&z.manual)),z=e?.imported.find(x=>x.id===id&&x.manual);
  if(e&&z&&z.date>=CALENDAR.asOf){renderCalendarForm(e,z);return;}
 }
 if(arg){view('<h1 class="page">Evento non modificabile</h1><a class="btn" href="'+calendarHref()+'">Torna al calendario</a>');return;}
 const d=CALENDAR,t=d.totals,f=calendarFilter;
 const future=d.forecasts.filter(calendarMatches),actual=d.actual.filter(calendarMatches);
 const forecastRows=future.slice(0,calendarLimit).map(e=>{
  const sources=e.imported.map(z=>'<li>'+esc(z.source)+' · '+dt(z.date)+(z.notes?' · '+esc(z.notes):'')+(z.manual&&z.date>=d.asOf?' <a href="'+calendarHref(z.id)+'">Modifica evento manuale</a>':'')+'</li>').join('');
  return '<details class="summary-position summary-details cal-forecast"><summary><span><strong>'+calendarTitle(e)+'</strong><small>'+dt(e.date)+' · '+esc(calendarStatuses[e.status]??e.status)+'</small></span><span class="summary-position-value"><strong>'+summaryDecimal(e.gross)+'</strong><small>Lordo previsto</small></span>'+summaryIcon('chevron-down')+'</summary><dl class="kv"><dt>Data contrattuale</dt><dd>'+dt(e.contractDate)+'</dd><dt>Nominale / quantità oggi</dt><dd>'+esc(e.quantity??'–').replace('.',',')+'</dd><dt>Netto previsto</dt><dd>–</dd><dt>Fonte</dt><dd>'+esc(e.source)+'</dd></dl><p class="note">'+esc(e.reason)+'</p>'+(e.conditional?'<p class="note">Evento condizionato: escluso dai totali previsionali.</p>':'')+(sources?'<ul class="note">'+sources+'</ul>':'')+(e.candidateIds.length?'<p class="note">Movimenti candidati: '+e.candidateIds.map(id=>'<a href="#/movimenti/'+id+'">#'+id+'</a>').join(' · ')+' (corrispondenza non confermata)</p>':'')+'</details>';
 }).join('');
 const actualRows=actual.slice(0,calendarLimit).map(e=>'<a class="catalogue-row cal-actual" href="#/movimenti/'+e.id+'"><span><strong>'+calendarTitle(e)+'</strong><small>'+dt(e.date)+' · '+esc(calendarStatuses[e.status]??e.status)+'</small><small>'+esc(e.source)+'</small></span><span class="catalogue-value"><strong>'+summaryDecimal(e.net)+'</strong><small>Netto effettivo · lordo '+summaryDecimal(e.gross)+'</small></span>'+summaryIcon('chevron-right')+'</a>').join('');
 const instrumentOptions=[['','Tutti'],...d.instruments.map(i=>[i.id,i.ticker+' — '+i.name])];
 const typeOptions=[['','Tutti'],...[...new Set([...d.types,...d.forecasts.map(e=>e.type),...d.actual.map(e=>e.type)])].map(x=>[x,x])];
 const statusOptions=[['','Tutti'],...Object.entries(calendarStatuses)];
 view('<h1 class="page">Calendario finanziario</h1><div class="catalogue-toolbar"><a class="btn primary" href="'+calendarHref('nuovo')+'">Nuovo evento previsto</a><button class="btn" data-act="reload">'+summaryIcon('refresh')+' Aggiorna</button></div><section class="block"><form id="calendar-filters" class="catalogue-form"><div class="catalogue-form-grid">'+calInput('from',d.from,true)+calInput('to',d.to,true)+calSelect('instrumentId',f.instrumentId,instrumentOptions)+calSelect('type',f.type,typeOptions)+calSelect('status',f.status,statusOptions)+'</div><div class="actions"><button type="submit" class="btn">Applica filtri</button><button type="button" class="btn" data-act="calendar-reset">Azzera filtri</button></div></form></section><section class="block"><h2>Riepilogo del periodo</h2><p class="note">Totali dell’intero intervallo, indipendenti dai filtri delle righe. Previsioni e movimenti registrati non si sommano.</p><div class="summary-kpis"><div><small>Lordo previsto</small><strong>'+summaryDecimal(t.forecastGross)+'</strong><small>'+t.forecastKnown+'/'+t.forecastCount+' importi noti · parziale '+summaryDecimal(t.forecastPartial)+'</small></div><div><small>Lordo registrato con valuta nota</small><strong>'+summaryDecimal(t.recordedGross)+'</strong><small>'+t.recordedCount+' movimenti</small></div><div><small>Netto effettivo registrato</small><strong>'+summaryDecimal(t.recordedNet)+'</strong><small>'+t.unconfirmedCount+' movimenti con valuta incerta o futura, esclusi</small></div></div><p class="note">Previsioni sul nominale detenuto al '+dt(d.asOf)+'. Non sono garanzia di incasso; nessuna imposta stimata viene spacciata per effettiva.</p>'+(d.warnings.length?'<details class="summary-details"><summary>Condizioni da verificare ('+d.warnings.length+')</summary><ul>'+d.warnings.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>':'')+'</section><section class="block"><h2>Eventi previsti · '+future.length+'</h2>'+(forecastRows||'<p class="note">Nessun evento corrispondente.</p>')+'</section><section class="block"><h2>Movimenti registrati · '+actual.length+'</h2><p class="note">Per registrare un incasso, usa <a href="#/movimenti/nuovo">Nuovo movimento</a>; il calendario non crea operazioni contabili.</p>'+(actualRows||'<p class="note">Nessun movimento corrispondente.</p>')+'</section>'+(future.length>calendarLimit||actual.length>calendarLimit?'<button class="btn" data-act="calendar-more">Mostra altri eventi</button>':''));
}
function renderCalendarForm(e,z){
 const instruments=[['','Seleziona strumento'],...CALENDAR.instruments.map(i=>[i.id,i.ticker+' — '+i.name])];
 view('<p class="back"><a href="'+calendarHref()+'">Calendario</a></p><h1 class="page">'+(z?'Rettifica evento previsto':'Nuovo evento previsto')+'</h1><section class="block"><p class="note">Inserisci una data documentata o indicativa e la relativa fonte. Questo evento è solo una previsione, non un incasso. Gli importi non documentati non vengono inventati.</p><form id="calendar-event-form" class="catalogue-form"><div class="catalogue-form-grid">'+calSelect('instrumentId',e?.instrumentId,instruments,true)+calSelect('type',z?.type??'Dividendo',CALENDAR.types.map(t=>[t,t]),true)+calInput('date',z?.date,true)+calInput('notes',z?.notes,true)+(z?calInput('reason',null,true):'')+'</div><div class="actions"><button type="submit" class="btn primary">Salva evento</button><a class="btn" href="'+calendarHref()+'">Annulla</a></div></form></section>');
}
function calendarDate(v){const d=PortfolioControls.isoDate(String(v??'').trim());if(!d)throw Error('Data non valida.');return d;}
async function saveCalendar(form){
 const done=PortfolioUI.busy('calendar-save','Salvataggio evento previsto…',form.querySelector('[type=submit]'));if(!done)return;
 const hash=location.hash,id=Number(hash.split('/')[2]),z=CALENDAR.forecasts.flatMap(e=>e.imported).find(x=>x.id===id&&x.manual);
 const controls=[...form.querySelectorAll('input,select,button')].filter(el=>!el.disabled);
 try{
  const f=form.elements,b={id:z?.id??null,revision:z?.revision??null,instrumentId:Number(f.instrumentId.value),type:f.type.value,date:calendarDate(f.date.value),notes:f.notes.value.trim(),reason:f.reason?.value.trim()??null};
  controls.forEach(el=>el.disabled=true);form.setAttribute('aria-busy','true');
  const r=await postJ('/api/calendar',b);if(r.ok!==true||r.storage!=='sqlite_local')throw Error('Salvataggio non confermato.');
  CALENDAR=null;CATALOGUE=null;PortfolioUI.notify('Evento previsto salvato nel database locale. Nessun movimento creato.','success');
  if(location.hash===hash){location.hash=calendarHref();await loadCalendar(false,true);}
 }catch(e){PortfolioUI.notify('Salvataggio non riuscito: '+e.message,'error');}
 finally{controls.forEach(el=>el.disabled=false);form.removeAttribute('aria-busy');done();}
}


let SIMULATION=null,simulationResult=null,simulationDraft=null;
const simulationRoute=()=>currentSection()==='simula';
const simNames={operation:'Operazione',instrumentId:'Strumento',accountId:'Conto EUR',settlementDate:'Data valuta ipotizzata',mode:'Metodo di inserimento',quantity:'Quantità / nominale',budget:'Budget complessivo (EUR)',lot:'Passo quantità / lotto (facoltativo)',price:'Prezzo ipotizzato (vuoto = chiusura verificata)',fx:'Cambio: valuta per 1 EUR',coefficient:'Coefficiente di indicizzazione',accrued:'Rateo totale EUR (anche zero)',commission:'Commissione EUR',tobin:'Tobin tax ipotizzata EUR',issueDiscount:'Disaggio EUR (facoltativo)',fiscalMode:'Ipotesi fiscale',tax:'Imposta / conguaglio ipotizzato EUR',basis:'Base fiscale EUR (per natura scelta)',kind:'Natura fiscale',treatment:'Trattamento fiscale',whiteListShare:'Quota white list (0–1)',losses:'Minus normalizzate ipotizzate (EUR)',source:'Fonte delle ipotesi'};
function simInput(k,v=null,required=false){
 const isDate=k==='settlementDate',numeric=!isDate&&k!=='source';
 return '<label data-sim-field="'+k+'">'+esc(simNames[k])+'<input name="'+k+'" value="'+esc(v==null?'':isDate?PortfolioControls.displayDate(v):numeric?String(v).replace('.',','):v)+'" '+(required?'required ':'')+(isDate?'data-picker="date" ':numeric?'inputmode="decimal" ':'')+'maxlength="'+(isDate?10:k==='source'?300:80)+'" autocomplete="off"></label>';
}
function simSelect(k,v,options,required=false){
 return '<label data-sim-field="'+k+'">'+esc(simNames[k])+'<select name="'+k+'" '+(required?'required':'')+'>'+options.map(([a,b])=>'<option value="'+esc(a)+'"'+(String(v??'')===String(a)?' selected':'')+'>'+esc(b)+'</option>').join('')+'</select></label>';
}
async function loadSimulation(force=false,keep=false,button=null){
 const done=PortfolioUI.busy('simulation-load','Caricamento simulatore…',button);if(!done)return false;
 const a=document.getElementById('app');a.setAttribute('aria-busy','true');
 if(!SIMULATION&&simulationRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Caricamento dati…</p>');
 try{SIMULATION=await PortfolioUI.request('/api/simulation');simulationResult=null;if(simulationRoute()){a.dataset.view='simula';setTab('simula');renderSimulation();if(!keep)window.scrollTo(0,0);}return SIMULATION.status==='ready';}
 catch(e){if(simulationRoute()&&!SIMULATION)view('<h1 class="page">Simulazioni</h1><section class="block"><p>Simulatore non disponibile.</p><button class="btn" data-act="reload">Riprova</button></section>');PortfolioUI.notify(e.message,'error');return false;}
 finally{a.removeAttribute('aria-busy');done();}
}
function renderSimulation(){
 if(!SIMULATION)return;
 if(SIMULATION.status!=='ready'){view('<h1 class="page">Simulazioni</h1><section class="block"><h2>Archivio gestionale non collegato</h2><p>Nessun valore di ripiego da Excel.</p><button class="btn" data-act="reload">Riprova</button></section>');return;}
 const [,op,arg]=location.hash.replace(/^#\/?/,'').split('/'),operation=op==='vendita'?'Vendita':'Acquisto',list=SIMULATION.instruments;
 let selected=list.find(i=>String(i.id)===arg||i.ticker===arg)??null;
 const options=[['','Seleziona strumento'],...list.map(i=>[i.id,i.ticker+' — '+i.name])];
 if(!selected)selected=list.find(i=>operation==='Acquisto'||i.quantity!=='0')??null;
 simulationResult=null;
 view('<h1 class="page">Simulazioni</h1><p class="intro">Scenari in sola lettura: nessun ordine, movimento o modifica fiscale viene eseguito.</p><div class="catalogue-toolbar"><button class="btn" data-act="reload">'+summaryIcon('refresh')+' Aggiorna dati</button><a class="btn" href="#/strumenti">Anagrafica strumenti</a></div><section class="block"><form id="simulation-form" class="catalogue-form"><div class="catalogue-form-grid">'+simSelect('operation',operation,[['Acquisto','Acquisto'],['Vendita','Vendita']],true)+simSelect('instrumentId',selected?.id,options,true)+simSelect('accountId',selected?.accountId,[['','Non associato'],...SIMULATION.accounts.filter(a=>a.currency==='EUR').map(a=>[a.id,a.name])])+simInput('settlementDate',SIMULATION.asOf,true)+simSelect('mode','quantity',[['quantity','Quantità / nominale'],['budget','Budget (strumenti a unità)']],true)+simInput('quantity',null,true)+simInput('budget')+simInput('lot')+simInput('price')+simInput('fx')+simInput('coefficient')+simInput('accrued')+simInput('commission',operation==='Acquisto'?selected?.buyCommission:selected?.sellCommission,true)+simInput('tobin',operation==='Vendita'?'0':null,true)+simInput('issueDiscount')+'</div><p class="note" id="simulation-context"></p><h2>Fiscalità dello scenario</h2><div class="catalogue-form-grid">'+simSelect('fiscalMode','none',[['none','Non determinata'],['amount','Imposta ipotizzata esplicitamente'],['basis','Base fiscale e trattamento ipotizzati']])+simInput('tax')+simInput('basis')+simSelect('kind','other',[['other','Redditi diversi'],['capital','Redditi di capitale'],['adjustment','Conguaglio rateo/scarto']])+simSelect('treatment','ordinary',[['ordinary','Ordinario'],['public','Titoli di Stato'],['fund','Fondo / ETF']])+simInput('whiteListShare')+simInput('losses')+simInput('source')+'</div><p class="note">Zero significa ipotesi esplicita, non valore sconosciuto. Le minusvalenze eventualmente inserite sono unicamente ipotetiche e normalizzate: non vengono lette come disponibilità fiscale reale. Per titoli non presenti, completa prima l’anagrafica.</p><div class="actions"><button type="submit" class="btn primary">Calcola scenario</button></div></form></section><div id="simulation-output" aria-live="polite"></div>');
 refreshSimulationFields();
}
function refreshSimulationFields(){
 const f=document.getElementById('simulation-form');if(!f)return;
 const i=SIMULATION.instruments.find(x=>x.id===Number(f.elements.instrumentId.value)),buy=f.elements.operation.value==='Acquisto',bond=i?.quotation==='% nominale',budget=buy&&!bond&&f.elements.mode.value==='budget',mode=f.elements.fiscalMode.value,basis=mode==='basis';
 const vis={quantity:!budget,budget,lot:true,fx:!!i&&i.currency!=='EUR',coefficient:!!i?.indexed,accrued:!!bond,issueDiscount:!!bond&&!buy,tax:mode==='amount',basis,kind:basis,treatment:basis,whiteListShare:basis&&f.elements.treatment.value==='fund',losses:basis&&f.elements.kind.value==='other',source:mode!=='none'};
 const req=new Set(['quantity','budget','fx','coefficient','accrued','tax','basis','kind','treatment','whiteListShare','source']);
 for(const [k,show] of Object.entries(vis)){const el=f.elements.namedItem(k);el.disabled=!show;el.required=show&&req.has(k);el.closest('label').hidden=!show;const trigger=el.nextElementSibling;if(trigger?.tagName==='BUTTON')trigger.disabled=!show;}
 f.elements.mode.disabled=!buy||!!bond;f.elements.mode.closest('label').hidden=!buy||!!bond;
 if(f.elements.mode.disabled)f.elements.mode.value='quantity';
 if(budget)f.elements.lot.required=true;
 if(i?.hasHistory){f.elements.accountId.value=i.accountId??'';f.elements.accountId.disabled=true;}else f.elements.accountId.disabled=false;
 const q=i?.quote?.price,fx=i?.quote?.fx;
 document.getElementById('simulation-context').textContent=i?'Quantità registrata: '+String(i.quantity).replace('.',',')+' · '+i.quotation+' · '+i.currency+(q?' · Ultima chiusura verificata: '+String(q.value).replace('.',',')+' ('+dt(q.date)+')':' · Chiusura verificata non disponibile')+(fx&&i.currency!=='EUR'?' · Cambio di riferimento '+fx.value.replace('.',',')+' ('+dt(fx.date)+'), da confermare':'')+(i.hasHistory?' · Conto vincolato allo storico':''):'Seleziona uno strumento.';
}
function simNumber(f,k){const el=f.elements.namedItem(k);if(!el||el.disabled||!el.value.trim())return null;const v=el.value.trim();if(!/^-?\d+(?:,\d+)?$/.test(v))throw Error('Usa la virgola come separatore decimale: '+simNames[k]);return v.replace(',','.');}
function simInvalidate(){simulationResult=null;const out=document.getElementById('simulation-output');if(out)out.textContent='';}
async function calculateSimulation(form){
 const done=PortfolioUI.busy('simulation-calc','Calcolo scenario…',form.querySelector('[type=submit]'));if(!done)return;
 const hash=location.hash,controls=[...form.querySelectorAll('input,select,button')].filter(el=>!el.disabled);
 simInvalidate();
 try{
  const f=form.elements,mode=f.fiscalMode.value,b={instrumentId:Number(f.instrumentId.value),accountId:f.accountId.value?Number(f.accountId.value):null,operation:f.operation.value,settlementDate:calendarDate(f.settlementDate.value)};
  for(const k of ['quantity','budget','lot','price','fx','coefficient','accrued','commission','tobin','issueDiscount'])b[k]=simNumber(form,k);
  if(mode==='amount')b.fiscal={mode,tax:simNumber(form,'tax'),source:f.source.value.trim()};
  else if(mode==='basis')b.fiscal={mode,basis:simNumber(form,'basis'),kind:f.kind.value,treatment:f.treatment.value,whiteListShare:simNumber(form,'whiteListShare'),losses:simNumber(form,'losses'),source:f.source.value.trim()};
  controls.forEach(el=>el.disabled=true);form.setAttribute('aria-busy','true');
  const r=await postJ('/api/simulation',b);
  if(r.status!=='scenario')throw Error('Risultato non confermato.');
  if(location.hash===hash&&form.isConnected){simulationResult=r;renderSimulationResult(r);}
 }catch(e){PortfolioUI.notify('Simulazione non riuscita: '+e.message,'error');}
 finally{controls.forEach(el=>el.disabled=false);form.removeAttribute('aria-busy');done();if(form.isConnected)refreshSimulationFields();}
}
function renderSimulationResult(r){
 const a=r.calculation,f=r.fiscal,al=r.allocation,m=r.maturity,q=v=>esc(String(v??'–').replace('.',',')),row=(k,v)=>'<dt>'+esc(k)+'</dt><dd>'+summaryDecimal(v)+'</dd>',rate=(k,v)=>'<dt>'+esc(k)+'</dt><dd>'+summaryDecimal(v,true)+'</dd>';
 const output=document.getElementById('simulation-output');
 output.innerHTML='<section class="block"><h2>Risultato ipotetico · '+esc(r.instrument.ticker)+'</h2><p class="note">Non salvato. Prezzo: '+q(r.price)+' · '+esc(r.priceSource)+' · valuta '+dt(r.settlementDate)+'</p><dl class="kv"><dt>Quantità simulata</dt><dd>'+q(r.quantity)+'</dd>'+row('Controvalore',a.ctv)+row('Commissioni',r.commission)+row('Tobin tax',r.tobin)+row('Rateo',r.accrued)+row('Flusso lordo di imposte',a.gross)+row('Imposta ipotizzata',f.tax)+row('Flusso netto ipotetico',r.net)+(r.operation==='Vendita'?row('Risultato contabile realizzato',a.realized):'')+'</dl><h3>Posizione</h3><dl class="kv"><dt>Quantità prima / dopo</dt><dd>'+q(r.positionBefore.qty)+' / '+q(r.positionAfter.qty)+'</dd>'+row('Costo di carico prima',r.positionBefore.cost)+row('Costo di carico dopo',r.positionAfter.cost)+'<dt>PMC dopo</dt><dd>'+q(r.positionAfter.pmc)+'</dd>'+row('Liquidità conto prima',r.cash.before)+row('Liquidità conto dopo (ipotetica)',r.cash.after)+'</dl><h3>Fiscalità ipotetica</h3><p class="note">'+esc(f.reason)+'</p><dl class="kv">'+row('Minus utilizzate',f.used)+row('Minus create',f.created)+'</dl>'+(m?'<h3>Rendimento a scadenza</h3><p class="note">'+esc(m.reason)+'</p><dl class="kv">'+rate('XIRR lordo di imposte',m.grossYield)+rate('XIRR netto',m.netYield)+row('Risultato lordo a scadenza',m.profit)+'</dl>':'')+'</section><section class="block"><h2>Allocazione ipotetica</h2><p class="note">Perimetro: soli strumenti. Prezzo dello scenario sul titolo selezionato, ultima sessione '+dt(al?.marketDate)+' per gli altri.</p>'+(al?al.groups.map(g=>'<div class="summary-allocation-row"><span>'+esc(g.key)+'</span><strong>'+summaryDecimal(g.weightBefore,true)+' → '+summaryDecimal(g.weightAfter,true)+'</strong><small>'+summaryDecimal(g.after)+'</small></div>').join(''):'<p class="note">Non disponibile: dati insufficienti.</p>')+'</section>'+(r.warnings.length?'<section class="block"><h2>Avvisi</h2><ul>'+r.warnings.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></section>':'')+'<section class="block"><h2>Passaggio al registro</h2><p class="note">Solo dopo un’operazione realmente eseguita: apri una bozza da verificare. Date e imposte simulate non sono trasferite; nessun salvataggio automatico.</p><button class="btn" data-act="simulation-draft">Apri bozza movimento</button></section>';
}


let FISCAL=null,fiscalFilter={},fiscalLimit=60;
const fiscalRoute=()=>currentSection()==='fisco';
const fiscalHref=(type='',id='')=>'#/fisco'+(type?'/'+type:'')+(id?'/'+id:'');
const fiscalLabels={date:'Data fiscale documentata',sequence:'Ordine nel rapporto alla stessa data',treatment:'Trattamento fiscale',capital:'Reddito di capitale (EUR)',other:'Reddito diverso con segno (EUR)',adjustment:'Conguaglio con segno (EUR)',whiteListShare:'Quota white list storica (0–1)',source:'Fonte documentale',reason:'Motivazione della revisione',asOf:'Data di chiusura del saldo certificato',year:'Anno origine',remaining:'Residuo normalizzato al 26% (EUR)',status:'Stato',instrument:'Strumento',account:'Conto / rapporto',filterYear:'Anno fiscale'};
const fiscalStates={calculated:'Calcolato',provisional:'Indicativo',pending:'Da riconciliare',reconcile:'Differenza da riconciliare',documented:'Documentato',stale:'Da riconfermare',missing:'Non documentato',blocked:'Bloccato',outside_period:'Fuori periodo verificato'};
const fiscalState=s=>fiscalStates[s]??s;
const fiscalInstrument=id=>FISCAL.instruments.find(i=>i.id===id);
const fiscalAccount=id=>FISCAL.accounts.find(a=>a.id===id);
const fiscalCanWrite=()=>FISCAL.asOf>= '2021-01-01'&&FISCAL.asOf<='2026-12-31';
function fiscalInput(k,v=null,required=false,name=k){
 const isDate=['date','asOf'].includes(k),numeric=['sequence','capital','other','adjustment','whiteListShare','year','remaining'].includes(k);
 return '<label>'+esc(fiscalLabels[k])+'<input name="'+esc(name)+'" value="'+esc(v==null?'':isDate?PortfolioControls.displayDate(v):numeric?String(v).replace('.',','):v)+'" '+(required?'required ':'')+(isDate?'data-picker="date" ':numeric?'inputmode="'+(['year','sequence'].includes(k)?'numeric':'decimal')+'" ':'')+'maxlength="'+(isDate?10:numeric?80:500)+'" autocomplete="off"></label>';
}
function fiscalSelect(k,v,options){
 return '<label>'+esc(fiscalLabels[k])+'<select name="'+k+'">'+options.map(([a,b])=>'<option value="'+esc(a)+'"'+(String(v??'')===String(a)?' selected':'')+'>'+esc(b)+'</option>').join('')+'</select></label>';
}
async function loadFiscal(force=false,keep=false,button=null){
 const done=PortfolioUI.busy('fiscal-load','Caricamento fiscalità…',button);if(!done)return false;
 const a=document.getElementById('app');a.setAttribute('aria-busy','true');
 if(!FISCAL&&fiscalRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Caricamento fiscalità…</p>');
 try{FISCAL=await PortfolioUI.request('/api/fiscal');if(fiscalRoute()){a.dataset.view='fisco';setTab('fisco');renderFiscal();if(!keep)window.scrollTo(0,0);}if(force)PortfolioUI.notify(FISCAL.status==='ready'?'Fiscalità aggiornata.':'Archivio non collegato.',FISCAL.status==='ready'?'success':'info');return FISCAL.status==='ready';}
 catch(e){if(fiscalRoute()&&!FISCAL)view('<h1 class="page">Fisco</h1><section class="block"><p>Registro fiscale non disponibile.</p><button class="btn" data-act="reload">Riprova</button></section>');PortfolioUI.notify(e.message,'error');return false;}
 finally{a.removeAttribute('aria-busy');done();}
}
function renderFiscal(){
 if(!FISCAL)return;
 if(FISCAL.status!=='ready'){view('<h1 class="page">Fisco</h1><section class="block"><h2>Archivio gestionale non collegato</h2><p>Nessun saldo fiscale viene ricavato automaticamente dalle stime Excel.</p><button class="btn" data-act="reload">Riprova</button></section>');return;}
 const [,type,key]=location.hash.replace(/^#\/?/,'').split('/'),d=FISCAL;
 if(type==='evidenza'){const r=d.rows.find(x=>String(x.movementId)===key);if(r&&r.editable&&fiscalCanWrite()&&r.sourceDate<=d.asOf){renderFiscalEvidence(r);return;}}
 if(type==='rapporto'){const c=d.certificates.find(x=>String(x.accountId)===key);if(c&&fiscalAccount(c.accountId)?.currency==='EUR'&&fiscalCanWrite()){renderFiscalScope(c);return;}}
 if(type){view('<h1 class="page">Elemento non modificabile</h1><a class="btn" href="'+fiscalHref()+'">Torna al fisco</a>');return;}
 const years=[...new Set([d.asOf.slice(0,4),...d.annual.map(y=>y.year),...d.rows.map(r=>r.fiscalDate.slice(0,4))])].sort().reverse();
 const y=fiscalFilter.filterYear??d.asOf.slice(0,4),a=d.annual.find(x=>x.year===y),cost=d.costs.find(x=>x.year===y);
 const cert=d.certificates.map(c=>{
  const z=c.certificate,items=c.losses??[];
  return '<details class="summary-position summary-details fiscal-scope"><summary><span><strong>'+esc(c.name)+'</strong><small>'+esc(fiscalState(c.status))+'</small></span><span class="summary-position-value"><strong>'+ (c.losses==null?'–':c.losses.length+' annualità')+'</strong></span>'+summaryIcon('chevron-down')+'</summary>'+(z?'<p class="note">Documento: '+esc(z.source)+' · saldo di chiusura al '+dt(z.asOf)+'</p>':'<p class="note">Saldo iniziale documentato assente.</p>')+(c.losses==null?'<p class="note">Residuo utilizzabile non determinabile.</p>':items.length?'<dl class="kv">'+items.map(l=>'<dt>Origine '+l.year+' · scadenza 31/12/'+l.expires+'</dt><dd>'+summaryDecimal(l.remaining)+'</dd>').join('')+'</dl>':'<p class="note">Nessun residuo calcolato.</p>')+(z&&c.status!=='calculated'?'<h3>Saldo documentale iniziale (non residuo attuale)</h3><dl class="kv">'+z.losses.map(l=>'<dt>'+l.year+'</dt><dd>'+summaryDecimal(l.remaining)+'</dd>').join('')+'</dl>':'')+(fiscalCanWrite()&&fiscalAccount(c.accountId)?.currency==='EUR'?'<a class="btn" href="'+fiscalHref('rapporto',c.accountId)+'">'+(z?'Aggiorna certificazione':'Inserisci saldo documentato')+'</a>':'')+'</details>';
 }).join('');
 const rows=d.rows.filter(r=>r.fiscalDate.startsWith(y+'-')&&(!fiscalFilter.status||r.status===fiscalFilter.status)&&(!fiscalFilter.instrument||String(r.instrumentId)===fiscalFilter.instrument)&&(!fiscalFilter.account||String(r.accountId)===fiscalFilter.account));
 const entries=rows.slice(0,fiscalLimit).map(r=>'<details class="summary-position summary-details fiscal-row"><summary><span><strong>'+esc(r.operation)+' · '+esc(fiscalInstrument(r.instrumentId)?.ticker??fiscalAccount(r.accountId)?.name??'Non associato')+'</strong><small>'+dt(r.fiscalDate)+' · '+esc(fiscalState(r.status))+'</small></span><span class="summary-position-value"><strong>'+summaryDecimal(r.actual)+'</strong><small>Imposta registrata</small></span>'+summaryIcon('chevron-down')+'</summary><dl class="kv">'+summaryRow('Imposta registrata',r.actual)+summaryRow('Imposta calcolata',r.estimated)+summaryRow('Formula storica Excel',r.original)+summaryRow('Tobin registrata',r.fttActual)+summaryRow('Tobin storica Excel',r.fttLegacy)+summaryRow('Minus utilizzate',r.used)+summaryRow('Minus create',r.created)+'<dt>Data movimento</dt><dd>'+dt(r.sourceDate)+'</dd><dt>Data valuta</dt><dd>'+ (r.cashDateConfirmed?dt(r.cashDate):'Non confermata')+'</dd><dt>Evidenza fiscale</dt><dd>'+esc(fiscalState(r.evidenceStatus))+'</dd></dl>'+(r.reason?'<p class="note">'+esc(fiscalReason(r.reason))+'</p>':'')+(r.flags.length?'<ul class="note">'+r.flags.map(x=>'<li>'+esc(fiscalReason(x))+'</li>').join('')+'</ul>':'')+(r.evidence?'<p class="note">Fonte: '+esc(r.evidence.source)+'</p>':'')+'<div class="actions"><a class="btn" href="#/movimenti/'+r.movementId+'">Movimento</a>'+(r.editable&&!r.deferred&&fiscalCanWrite()?'<a class="btn" href="'+fiscalHref('evidenza',r.movementId)+'">'+(r.evidence?'Rivedi evidenza':'Documenta basi fiscali')+'</a>':'')+'</div></details>').join('');
 const observed=d.imported.length?'<details class="summary-details"><summary>Saldi storici importati da Excel ('+d.imported.length+')</summary><p class="note">Non certificati: non utilizzati per compensare plusvalenze.</p><dl class="kv">'+d.imported.map(l=>'<dt>'+esc(l.intermediary??'Intermediario non noto')+' · '+l.origin_year+' → '+l.expiry_year+' · '+dt(l.as_of_date)+'</dt><dd>'+summaryDecimal(l.residual)+'</dd>').join('')+'</dl></details>':'';
 view('<h1 class="page">Fisco e costi</h1><p class="intro">Regime amministrato, regole verificate nel progetto per 2021–2026. Non è una certificazione dell’intermediario.</p><div class="catalogue-toolbar"><button class="btn" data-act="reload">'+summaryIcon('refresh')+' Aggiorna</button></div><section class="block"><h2>Rapporti e minusvalenze</h2><p class="note">Un conto può essere usato come rapporto fiscale solo se corrisponde a un rapporto amministrato autonomo. Non sommare residui di intermediari o rapporti differenti. Valori calcolati subordinati alla completezza del registro.</p>'+(cert||'<p class="note">Nessun conto. Crea un conto in Liquidità.</p>')+observed+'</section><section class="block"><h2>Riepilogo annuale</h2><form id="fiscal-filters" class="catalogue-form"><div class="catalogue-form-grid">'+fiscalSelect('filterYear',y,years.map(x=>[x,x]))+fiscalSelect('status',fiscalFilter.status,[['','Tutti'],...['calculated','provisional','pending','reconcile'].map(x=>[x,fiscalState(x)])])+fiscalSelect('instrument',fiscalFilter.instrument,[['','Tutti'],...d.instruments.map(i=>[i.id,i.ticker+' — '+i.name])])+fiscalSelect('account',fiscalFilter.account,[['','Tutti'],...d.accounts.map(a=>[a.id,a.name])])+'</div><div class="actions"><button type="submit" class="btn">Applica filtri</button></div></form><p class="note">Totali dell’anno, indipendenti dai filtri delle righe; somme parziali sui soli importi noti, non imposte complessive certificate.</p><dl class="kv">'+summaryRow('Imposte registrate note',a?.actualCount?a.actual:null)+summaryRow('Imposte calcolate note',a?.estimatedCount?a.estimated:null)+summaryRow('Tobin registrata nota',cost?.ftt)+summaryRow('Tobin storica Excel',cost?.fttLegacy)+summaryRow('Bollo registrato noto',cost?.stamp)+'<dt>Copertura imposte registrate / calcolate</dt><dd>'+ (a?a.actualCount+' / '+a.estimatedCount+' su '+a.count:'–')+'</dd><dt>Da riconciliare / differenze</dt><dd>'+ (a?a.pendingCount+' / '+a.reconcileCount:'–')+'</dd></dl></section><section class="block"><h2>Registro fiscale · '+rows.length+'</h2>'+(entries||'<p class="note">Nessun evento corrispondente.</p>')+(rows.length>fiscalLimit?'<button class="btn" data-act="fiscal-more">Mostra altri eventi</button>':'')+'</section>');
}
function fiscalReason(s){return String(s??'').replace(/_/g,' ').toLowerCase().replace(/^./,x=>x.toUpperCase());}
function renderFiscalEvidence(r){
 const i=fiscalInstrument(r.instrumentId),z=r.evidence,b=z?.bases??{},kind=i.kind,bond=kind==='bond',fund=kind==='fund',sale=['Vendita','Rimborso'].includes(r.operation),buy=r.operation==='Acquisto';
 const treatments=fund?[['fund','Fondo / ETF']]:bond&&i.type==='Titolo di Stato'?[['public','Titoli pubblici agevolati'],['ordinary','Ordinario']]:[['ordinary','Ordinario']];
 const capital=!buy&&(kind!=='derivative'&&!sale||sale&&(fund||bond)),other=sale||kind==='derivative'&&!buy,adjustment=bond&&(buy||sale);
 view('<p class="back"><a href="'+fiscalHref()+'">Fisco</a></p><h1 class="page">Evidenza fiscale</h1><section class="block"><p><strong>'+esc(i.ticker)+' · '+esc(r.operation)+'</strong> · '+dt(r.sourceDate)+'</p><p class="note">Inserisci soltanto basi fiscali documentate dal tuo intermediario. Non copiare il P/L contabile come base fiscale senza verificarlo. Non modifica l’imposta effettiva del movimento.</p>'+(fund&&sale?'<p class="note">OICR: guadagno di capitale oppure perdita diversa; compila un solo campo. Quota white list del periodo di realizzo.</p>':'')+(bond&&sale?'<p class="note">Indica componente diversa e capitale o conguaglio, incluso zero esplicito quando assente. Non duplicare ratei e scarti.</p>':'')+'<form id="fiscal-evidence-form" class="catalogue-form"><div class="catalogue-form-grid">'+fiscalInput('date',z?.date??(r.cashDateConfirmed?r.cashDate:null),true)+fiscalInput('sequence',z?.sequence,true)+fiscalSelect('treatment',z?.treatment??treatments[0][0],treatments)+(capital?fiscalInput('capital',b.capital):'')+(other?fiscalInput('other',b.other):'')+(adjustment?fiscalInput('adjustment',b.adjustment):'')+(fund?fiscalInput('whiteListShare',z?.whiteListShare,true):'')+fiscalInput('source',z?.source,true)+(z?fiscalInput('reason',null,true):'')+'</div><label class="movement-check"><input type="checkbox" name="confirm" required> Confermo che basi, data, ordine e trattamento sono documentati.</label><div class="actions"><button type="submit" class="btn primary">Salva evidenza</button><a class="btn" href="'+fiscalHref()+'">Annulla</a></div></form></section>');
}
function renderFiscalScope(c){
 const z=c.certificate;
 view('<p class="back"><a href="'+fiscalHref()+'">Fisco</a></p><h1 class="page">Saldo fiscale documentato</h1><section class="block"><h2>'+esc(c.name)+'</h2><p class="note">Indica il saldo di chiusura riportato nel documento dell’intermediario, normalizzato al 26%. Inserisci un importo per ogni anno di origine; lascia le righe non pertinenti vuote. Nessuna riga significa saldo zero solo con conferma esplicita. Un rapporto condiviso tra più conti non è supportato.</p><form id="fiscal-scope-form" class="catalogue-form"><div class="catalogue-form-grid">'+fiscalInput('asOf',z?.asOf,true)+fiscalInput('source',z?.source,true)+(z?fiscalInput('reason',null,true):'')+'</div><h3>Annualità residue</h3>'+Array.from({length:5},(_,j)=>'<div class="catalogue-form-grid fiscal-loss-row">'+fiscalInput('year',z?.losses[j]?.year,false,'year'+j)+fiscalInput('remaining',z?.losses[j]?.remaining,false,'remaining'+j)+'</div>').join('')+'<label class="movement-check"><input type="checkbox" name="confirm" required> Confermo saldo completo, annualità e rapporto fiscale autonomo dal documento.</label><div class="actions"><button type="submit" class="btn primary">Salva saldo documentato</button><a class="btn" href="'+fiscalHref()+'">Annulla</a></div></form></section>');
}
function fiscalNumber(f,k,integer=false){const el=f.elements.namedItem(k);if(!el||!el.value.trim())return null;const v=el.value.trim();if(integer){if(!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v)))throw Error('Intero non valido.');return Number(v);}if(!/^-?\d+(?:,\d+)?$/.test(v))throw Error('Usa la virgola come separatore decimale.');return v.replace(',','.');}
async function saveFiscal(form,action){
 const done=PortfolioUI.busy('fiscal-save','Verifica e salvataggio fiscale…',form.querySelector('[type=submit]'));if(!done)return;
 const hash=location.hash,id=Number(hash.split('/')[3]),controls=[...form.querySelectorAll('input,select,button')].filter(el=>!el.disabled);
 try{const f=form.elements;let b;
  if(!f.confirm.checked)throw Error('Conferma documentale obbligatoria.');
  if(action==='scope'){const c=FISCAL.certificates.find(x=>x.accountId===id);const losses=[];for(let j=0;j<5;j++){const year=fiscalNumber(form,'year'+j,true),remaining=fiscalNumber(form,'remaining'+j);if(year==null&&remaining==null)continue;if(year==null||remaining==null)throw Error('Compila anno e residuo insieme.');losses.push({year,remaining});}b={action,id,revision:c.certificate?.revision??null,accountFingerprint:c.accountFingerprint,asOf:calendarDate(f.asOf.value),losses};}
  else {const r=FISCAL.rows.find(x=>x.movementId===id),i=fiscalInstrument(r.instrumentId);b={action,id,revision:r.evidence?.revision??null,movementFingerprint:r.movementFingerprint,date:calendarDate(f.date.value),sequence:fiscalNumber(form,'sequence',true),kind:i.kind,treatment:f.treatment.value};for(const k of ['capital','other','adjustment','whiteListShare'])b[k]=fiscalNumber(form,k);}
  b.source=f.source.value.trim();b.reason=f.reason?.value.trim()??null;
  controls.forEach(el=>el.disabled=true);form.setAttribute('aria-busy','true');
  const r=await postJ('/api/fiscal',b);if(r.ok!==true||r.storage!=='sqlite_local')throw Error('Salvataggio non confermato.');
  FISCAL=null;HISTORY=null;SETTINGS=null;SUMMARY=null;CATALOGUE=null;SIMULATION=null;simulationResult=null;
  PortfolioUI.notify('Dato fiscale documentato salvato. Movimenti effettivi invariati.','success');
  if(location.hash===hash){location.hash=fiscalHref();await loadFiscal(false,true);}
 }catch(e){PortfolioUI.notify('Salvataggio non riuscito: '+e.message,'error');}
 finally{controls.forEach(el=>el.disabled=false);form.removeAttribute('aria-busy');done();}
}


let HISTORY=null,historyQuery={},historyMode='net',historyPoint=null;
const historyRoute=()=>currentSection()==='storico';
const historyReason=s=>({STORICO_FLUSSI_NON_COMPLETO:'Storico dei flussi non completo',VALUTAZIONI_ESTREME_MANCANTI:'Valorizzazioni iniziale o finale mancanti',VALUTAZIONE_PRE_FLUSSO_MANCANTE:'Valorizzazione immediatamente precedente al flusso mancante',ORDINE_INTRAGIORNALIERO_NON_CONFERMATO:'Ordine dei flussi nella giornata non confermato',PATRIMONIO_LORDO_DISTINTO_MANCANTE:'Serie patrimoniale ante imposte e bollo mancante',FLUSSO_MANCANTE:'Importo effettivo di un flusso mancante',PRICE_MISSING:'Chiusura verificata mancante',FX_MISSING:'Cambio verificato mancante',ACCRUAL_MISSING:'Rateo non disponibile',INDEXATION_MISSING:'Coefficiente non verificato',NO_VERIFIED_SESSION:'Sessione di mercato non verificata',CONDITIONS_MISSING:'Condizioni non disponibili',RADICI_MULTIPLE:'Radici multiple',UNICITA_NON_DIMOSTRATA:'Unicità della radice non dimostrata'})[s]??String(s??'').replace(/_/g,' ').toLowerCase();
function historySelect(k,label,value,opts){
 return '<label>'+esc(label)+'<select name="'+k+'">'+opts.map(([a,b])=>'<option value="'+esc(a)+'"'+(String(a)===String(value??'')?' selected':'')+'>'+esc(b)+'</option>').join('')+'</select></label>';
}
function historyDate(k,label,v){
 return '<label>'+esc(label)+'<input name="'+k+'" data-picker="date" value="'+esc(PortfolioControls.displayDate(v))+'" required maxlength="10" autocomplete="off"></label>';
}
async function loadPortfolioHistory(force=false,keep=false,button=null,query=historyQuery){
 const done=PortfolioUI.busy('history-load','Ricostruzione storico…',button);if(!done)return false;
 const a=document.getElementById('app');a.setAttribute('aria-busy','true');
 if(!HISTORY&&historyRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Ricostruzione storico…</p>');
 try{
  const q=new URLSearchParams(Object.entries({frequency:devicePreferences().frequency,...query}).filter(([,v])=>v!=null&&v!==''));
  const next=await PortfolioUI.request('/api/portfolio-history'+(q.size?'?'+q.toString():''));
  HISTORY=next;historyQuery=next.status==='ready'?{from:next.from,to:next.to,scope:next.scope,frequency:next.frequency,reference:next.reference}:query;historyPoint=null;
  if(historyRoute()){a.dataset.view='storico';setTab('storico');renderPortfolioHistory();if(!keep)window.scrollTo(0,0);}
  if(force)PortfolioUI.notify(next.status==='ready'?'Storico aggiornato.':'Archivio non collegato.',next.status==='ready'?'success':'info');
  return next.status==='ready';
 }catch(e){if(historyRoute()&&!HISTORY)view('<h1 class="page">Storico e rendimenti</h1><section class="block"><p>Storico non disponibile.</p><button class="btn" data-act="reload">Riprova</button></section>');PortfolioUI.notify('Ricostruzione non riuscita: '+e.message,'error');return false;}
 finally{a.removeAttribute('aria-busy');done();}
}
function historyGraph(points,field,percent=false){
 const finite=points.filter(p=>p[field]!=null&&Number.isFinite(Number(p[field])));if(!finite.length)return '<p class="note">Nessun punto disponibile per questa serie.</p>';
 const numbers=finite.map(p=>Number(p[field])),lo=Math.min(...numbers),hi=Math.max(...numbers),min=lo===hi?lo-Math.max(1,Math.abs(lo)*.01):lo,max=lo===hi?hi+Math.max(1,Math.abs(hi)*.01):hi;
 const w=640,h=220,pad=14,first=Date.parse(points[0].date),span=Math.max(1,Date.parse(points.at(-1).date)-first);
 const x=p=>pad+(w-pad*2)*(Date.parse(p.date)-first)/span,y=p=>h-pad-(h-pad*2)*(Number(p[field])-min)/(max-min);
 let prev=false,path='',dots='';
 for(const p of points){if(p[field]==null||!Number.isFinite(Number(p[field]))){prev=false;continue;}const px=x(p).toFixed(2),py=y(p).toFixed(2);path+=(prev?'L':'M')+px+' '+py+' ';prev=true;dots+='<circle cx="'+px+'" cy="'+py+'" r="2.8" fill="currentColor"/>';}
 return '<div class="history-range"><span>'+summaryDecimal(String(hi),percent)+'</span><span>'+summaryDecimal(String(lo),percent)+'</span></div><svg class="history-graph" viewBox="0 0 '+w+' '+h+'" role="img" aria-label="Grafico dei punti disponibili; i dati mancanti interrompono la linea"><path d="'+path+'" stroke="currentColor" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/>'+dots+'</svg><div class="history-axis"><span>'+dt(points[0].date)+'</span><span>'+dt(points.at(-1).date)+'</span></div>';
}
function historyDetail(){
 const d=HISTORY,point=d.points.find(p=>p.date===historyPoint)??d.points.at(-1),box=document.getElementById('history-point-detail');if(!box)return;
 box.innerHTML='<dl class="kv"><dt>Data</dt><dd>'+dt(point.date)+'</dd>'+summaryRow('Valore del perimetro',point.value)+summaryRow('Titoli noti (parziale)',point.partial)+(d.scope==='portfolio'?summaryRow('Liquidità',point.cash)+summaryRow('Apporti netti registrati dal giorno iniziale',point.external):'')+'<dt>Copertura titoli</dt><dd>'+point.coverage.known+' / '+point.coverage.total+'</dd></dl>'+(point.pending?'<p class="note">Regolamento pendente: quantità e cassa non temporalmente omogenee.</p>':'')+(point.missing.length?'<ul class="note">'+point.missing.map(m=>'<li>'+esc(m.ticker)+' · '+esc(historyReason(m.reason))+'</li>').join('')+'</ul>':'');
}
function renderPortfolioHistory(){
 if(!HISTORY)return;
 if(HISTORY.status!=='ready'){view('<h1 class="page">Storico e rendimenti</h1><section class="block"><h2>Archivio gestionale non collegato</h2><p>Nessun valore storico inventato o recuperato da stime Excel.</p><button class="btn" data-act="reload">Riprova</button></section>');return;}
 const d=HISTORY,p=d.performance[historyMode]??{},isPortfolio=d.scope==='portfolio',point=historyPoint??d.points.at(-1).date;
 const modeLabel=historyMode==='net'?'Netto effettivo':historyMode==='estimated'?'Netto stimato (scenario)':'Lordo di imposte e bollo';
 const reason=r=>r?.reason?'<small>'+esc(historyReason(r.reason))+'</small>':'';
 const closed=d.closed.map(c=>'<details class="summary-position summary-details"><summary><span><strong>'+esc(c.ticker)+'</strong><small>'+dt(c.first)+' – '+dt(c.last)+'</small></span><span class="summary-position-value"><strong>'+summaryDecimal(c.net)+'</strong><small>Flusso netto cumulato</small></span>'+summaryIcon('chevron-down')+'</summary><dl class="kv">'+summaryRow('Esborsi acquisti',c.invested)+summaryRow('Risultato contabile vendite/rimborsi',c.realized)+summaryRow('Proventi lordi',c.proceedsGross)+summaryRow('Proventi netti effettivi',c.proceedsNet)+summaryRow('Flusso lordo cumulato',c.gross)+'</dl><a class="btn" href="#/strumenti/'+c.id+'">Scheda strumento</a></details>').join('');
 const archive=d.archived.map(c=>'<div class="summary-allocation-row"><span>'+esc(c.name)+'<small>'+dt(c.closing_date)+'</small></span><strong>'+summaryDecimal(c.net_result)+'</strong><small>Archivio Excel</small></div>').join('');
 const obs=d.observed.map(o=>'<div class="summary-allocation-row"><span>'+dt(o.as_of_date)+'<small>'+esc(o.source)+'</small></span><strong>'+summaryDecimal(o.securities_value)+'</strong><small>Liquidità '+summaryDecimal(o.cash_value)+'</small></div>').join('');
 view('<h1 class="page">Storico e rendimenti</h1><div class="catalogue-toolbar"><button class="btn" data-act="reload">'+summaryIcon('refresh')+' Aggiorna</button></div><section class="block"><form id="history-filters" class="catalogue-form"><div class="catalogue-form-grid">'+historyDate('from','Chiusura iniziale',d.from)+historyDate('to','Chiusura finale',d.to)+historySelect('scope','Perimetro',d.scope,d.choices.map(x=>[x.key,x.name]))+historySelect('frequency','Frequenza',d.frequency,[['daily','Giornaliera'],['weekly','Settimanale'],['monthly','Mensile']])+historySelect('reference','Prezzo di riferimento',d.reference,[['','Nessuno'],...d.refOptions.map(x=>[x.id,x.name])])+'</div><div class="actions"><button type="submit" class="btn primary">Calcola periodo</button></div></form><p class="note">Ultima sessione disponibile: '+dt(d.last)+'. Le date degli estremi non sono sostituite da quotazioni di altri giorni.</p></section><section class="block"><h2>Andamento del valore</h2><p class="note">'+esc(d.basis)+' Non è un grafico del rendimento; le lacune interrompono la linea. Copertura: '+d.coverage.known+'/'+d.coverage.total+' punti.</p>'+historyGraph(d.points,'value')+'<div class="catalogue-form">'+historySelect('point','Dettaglio data',point,d.points.map(p=>[p.date,dt(p.date)]))+'</div><div id="history-point-detail"></div></section><section class="block"><h2>Rendimenti del periodo</h2><div class="summary-mode" role="group" aria-label="Criterio">'+['net','estimated','gross'].map(m=>'<button class="chip" data-act="history-mode" data-k="'+m+'" aria-pressed="'+(m===historyMode)+'">'+(m==='net'?'Netto effettivo':m==='estimated'?'Netto stimato':'Lordo')+'</button>').join('')+'</div><p class="note">'+modeLabel+'. Valore a mercato, non di liquidazione. Risultati subordinati alla completezza del registro.</p><div class="summary-rates"><div><small>XIRR annualizzato</small>'+summaryRate(p.xirr)+reason(p.xirr)+'</div><div><small>TWR cumulato</small>'+summaryRate(p.twr)+reason(p.twr)+'</div></div><dl class="kv">'+summaryRow('Risultato economico del periodo',p.profit)+(isPortfolio?summaryRow('Apporti meno prelievi registrati',d.flows.externalNet):summaryRow('Esborsi per acquisti',d.flows.invested)+summaryRow('Incassi lordi registrati',d.flows.received))+'<dt>Movimenti nel perimetro</dt><dd>'+d.flows.count+'</dd></dl><p class="note">Netto effettivo: nessuna sostituzione con imposte stimate. Netto stimato: usa le stime fiscali quando manca l’imposta registrata; non rappresenta incassi effettivi. TWR con flussi richiede dati pre-flusso documentati, non semplici chiusure giornaliere.</p>'+(p.warnings?.length?'<ul class="note">'+p.warnings.map(x=>'<li>'+esc(historyReason(x))+'</li>').join('')+'</ul>':'')+(d.issues.length?'<ul class="note">'+d.issues.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'')+'</section>'+(d.reference?'<section class="block"><h2>Serie di riferimento: solo prezzo</h2><p class="note">Variazione del prezzo in EUR dalla chiusura iniziale, senza dividendi reinvestiti; non è un benchmark total return e non è direttamente confrontabile con XIRR o TWR. Eventi societari non certificati.</p>'+historyGraph(d.points,'referenceChange',true)+'</section>':'')+'<section class="block"><h2>Strumenti chiusi alla data finale</h2><p class="note">Risultati cumulati del registro per strumento, non del singolo ciclo di investimento. Nessuna posizione aperta riceve un valore finale zero per prezzo mancante.</p>'+(closed||'<p class="note">Nessuno strumento chiuso nel registro.</p>')+(archive?'<details class="summary-details"><summary>Archivio Excel separato</summary><p class="note">Osservazioni non riconciliate; non sommate ai movimenti o ai rendimenti.</p>'+archive+'</details>':'')+'</section>'+(obs?'<section class="block"><h2>Osservazioni patrimoniali archiviate</h2><p class="note">Non utilizzate come chiusure ricostruite o checkpoint TWR.</p>'+obs+'</section>':''));
 historyDetail();
}


let SETTINGS=null;
const settingsRoute=()=>currentSection()==='impostazioni';
function devicePreferences(){
 const defaults={refresh:'5',mode:'net',frequency:'monthly'};
 try{const v=JSON.parse(localStorage.getItem('portafoglio.display.v1')||'{}');return {refresh:['0','1','5','15'].includes(v?.refresh)?v.refresh:defaults.refresh,mode:['net','gross'].includes(v?.mode)?v.mode:defaults.mode,frequency:['daily','weekly','monthly'].includes(v?.frequency)?v.frequency:defaults.frequency};}catch{return defaults;}
}
function settingsInput(k,label,v,required=false,date=false){
 return '<label>'+esc(label)+'<input name="'+esc(k)+'" value="'+esc(v==null?'':date?PortfolioControls.displayDate(v):v)+'" '+(required?'required ':'')+(date?'data-picker="date" maxlength="10" ':'maxlength="500" ')+'autocomplete="off"></label>';
}
function settingsPercent(v){if(v==null||!/^\d+(?:\.\d{1,18})?$/.test(v))return '';const [a,b='']=v.split('.'),n=BigInt(a+b.padEnd(18,'0'))*100n,u=n/10n**18n,f=(n%10n**18n).toString().padStart(18,'0').replace(/0+$/,'');return u+(f?','+f:'');}
function settingsNumber(v,{optional=false,percent=false}={}){
 v=v.trim();if(!v&&optional)return null;
 if(!/^\d{1,15}(?:,\d{1,18})?$/.test(v))throw Error('Indicare un numero con virgola decimale, senza separatori delle migliaia.');
 const [a,b='']=v.split(','),scale=10n**18n,n=BigInt(a+b.padEnd(18,'0'));if(percent&&(n>100n*scale||n%100n!==0n))throw Error('Peso tra 0 e 100%, con precisione massima di 16 decimali.');
 const value=percent?n/100n:n,f=(value%scale).toString().padStart(18,'0').replace(/0+$/,'');return value/scale+(f?'.'+f:'');
}
function settingsDecimalInput(name,label,v,percent=false,required=false){
 return '<label>'+esc(label)+'<input name="'+esc(name)+'" value="'+esc(percent?settingsPercent(v):String(v??'').replace('.',','))+'" inputmode="decimal" maxlength="40" autocomplete="off" '+(required?'required':'')+'></label>';
}
async function loadSettings(force=false,keep=false,button=null){
 const done=PortfolioUI.busy('settings-load','Caricamento impostazioni…',button);if(!done)return false;
 const a=document.getElementById('app');a.setAttribute('aria-busy','true');
 if(!SETTINGS&&settingsRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Caricamento impostazioni…</p>');
 try{SETTINGS=await PortfolioUI.request('/api/settings');if(settingsRoute()){a.dataset.view='impostazioni';setTab('impostazioni');renderSettings();if(!keep)window.scrollTo(0,0);}if(force)PortfolioUI.notify(SETTINGS.status==='ready'?'Impostazioni aggiornate.':'Archivio non collegato.',SETTINGS.status==='ready'?'success':'info');return SETTINGS.status==='ready';}
 catch(e){if(settingsRoute()&&!SETTINGS)view('<h1 class="page">Impostazioni</h1><section class="block"><p>Impostazioni non disponibili.</p><button class="btn" data-act="reload">Riprova</button></section>');PortfolioUI.notify(e.message,'error');return false;}
 finally{a.removeAttribute('aria-busy');done();}
}
function settingsDevice(){
 const p=devicePreferences();
 return '<section class="block"><h2>Preferenze di questo dispositivo</h2><form id="device-settings-form" class="catalogue-form"><div class="catalogue-form-grid">'+historySelect('theme','Tema',document.documentElement.dataset.themeChoice??'auto',[['auto','Automatico'],['light','Chiaro'],['dark','Scuro']])+historySelect('refresh','Aggiornamento automatico della sintesi',p.refresh,[['0','Disattivato'],['1','Ogni minuto'],['5','Ogni 5 minuti'],['15','Ogni 15 minuti']])+historySelect('mode','Rendimenti iniziali',p.mode,[['net','Netto'],['gross','Lordo']])+historySelect('frequency','Frequenza iniziale dello storico',p.frequency,[['daily','Giornaliera'],['weekly','Settimanale'],['monthly','Mensile']])+'</div><div class="actions"><button type="submit" class="btn primary">Salva preferenze locali</button></div></form><p class="note">Solo preferenze grafiche del browser; nessun dato patrimoniale salvato nel dispositivo. Aggiorna la vista, non avvia acquisizioni di mercato.</p></section>';
}
function settingsVersions(v){
 return '<p class="note">Versione attiva: '+(v.active?dt(v.active.valid_from)+' · '+esc(v.active.source):'Non configurata')+'</p>'+(v.versions.length?'<details class="summary-details"><summary>Versioni ('+v.versions.length+')</summary>'+v.versions.map(x=>'<div class="summary-allocation-row"><span>'+dt(x.valid_from)+' – '+(x.valid_to?dt(x.valid_to)+' (esclusa)':'senza scadenza')+'</span><small>'+esc(x.source)+'</small><small>'+ (x.policy.basis?esc(x.policy.basis==='portfolio'?'Patrimonio':'Soli titoli'):'Commissioni EUR')+'</small></div>').join('')+'</details>':'');
}
function settingsEditor(v,action,content){
 const latest=v.latest,from=latest&&latest.valid_from>SETTINGS.asOf?latest.valid_from:SETTINGS.asOf;
 return '<form id="settings-'+action+'-form" class="catalogue-form">'+content+'<div class="catalogue-form-grid">'+settingsInput('validFrom','Decorrenza',from,true,true)+settingsInput('source','Fonte / criterio documentato',latest?.source,true)+settingsInput('reason','Motivazione della modifica',null,true)+'</div><label class="movement-check"><input type="checkbox" name="confirm" required> Confermo la nuova versione e il suo perimetro; i dati storici restano invariati.</label><div class="actions"><button type="submit" class="btn primary">Salva versione</button></div></form>';
}
function renderSettings(){
 if(!SETTINGS)return;
 if(SETTINGS.status!=='ready'){view('<h1 class="page">Impostazioni</h1>'+settingsDevice()+'<section class="block"><h2>Archivio gestionale non collegato</h2><p>Le impostazioni finanziarie richiedono SQLite.</p><button class="btn" data-act="reload">Riprova</button></section>');return;}
 const d=SETTINGS,a=d.settings.allocation,c=d.settings.commission,ap=a.latest?.policy,cp=c.latest?.policy;
 const allocation=settingsEditor(a,'allocation',historySelect('basis','Perimetro obiettivi',ap?.basis??'securities',[['securities','Soli titoli'],['portfolio','Patrimonio con liquidità']])+'<div class="catalogue-form-grid">'+d.classes.map((x,j)=>settingsDecimalInput('weight'+j,x.name+' (%)',ap?.weights.find(y=>y.key===x.key)?.weight,true,true)+(x.imported!=null?'<small class="note">Valore Excel non confermato: '+summaryDecimal(x.imported,true)+'</small>':'')).join('')+'<div id="settings-cash-weight">'+settingsDecimalInput('cashWeight','Liquidità (%)',ap?.cashWeight,true,true)+'</div></div><p id="settings-weight-total" class="note" role="status"></p>');
 const commission=settingsEditor(c,'commission','<div class="catalogue-form-grid">'+settingsDecimalInput('buy','Acquisto predefinito (€)',cp?.buy)+settingsDecimalInput('sell','Vendita predefinita (€)',cp?.sell)+'</div><details class="summary-details"><summary>Importi specifici per strumento</summary>'+d.instruments.map((i,j)=>{const o=cp?.overrides.find(x=>x.id===i.id);return '<h3>'+esc(i.ticker)+' — '+esc(i.name)+'</h3><div class="catalogue-form-grid">'+settingsDecimalInput('buy'+j,'Acquisto (€)',o?.buy)+settingsDecimalInput('sell'+j,'Vendita (€)',o?.sell)+'</div><p class="note">Valori anagrafici precedenti: '+esc(i.buy_commission??'–')+' / '+esc(i.sell_commission??'–')+' (unità da confermare; non utilizzati automaticamente).</p>';}).join('')+'</details>');
 const market=d.market.map(m=>'<div class="summary-allocation-row"><span>'+esc(m.kind)+' · '+esc(m.source)+'<small>'+esc(m.quality)+'</small></span><strong>'+m.count+' dati</strong><small>'+esc(m.first)+' → '+esc(m.last)+'</small></div>').join('');
 const tax=d.fiscal.map(r=>'<div class="summary-allocation-row"><span>'+esc(r.subject)+'<small>'+esc(r.rule_type)+' · '+esc(r.income_nature??'')+'</small></span><strong>'+summaryDecimal(r.rate,true)+'</strong><small>'+dt(r.valid_from)+' – '+dt(r.valid_to)+' · '+esc(r.source??'Fonte non nota')+'</small></div>').join('');
 const imported=d.imported.map(r=>'<div class="summary-allocation-row"><span>'+esc(r.key)+'</span><strong>'+esc(r.value)+'</strong><small>'+esc(r.source??'Fonte non nota')+' · '+dt(r.valid_from)+'</small></div>').join('');
 view('<h1 class="page">Impostazioni</h1><div class="catalogue-toolbar"><button class="btn" data-act="reload">'+summaryIcon('refresh')+' Aggiorna</button></div>'+settingsDevice()+'<section class="block"><h2>Obiettivi di allocazione</h2><p class="note">I pesi devono sommare esattamente al 100%. La sintesi applica la versione vigente alla data della valorizzazione, non retroattivamente. La liquidità è una voce distinta dalle classi dei titoli.</p>'+settingsVersions(a)+allocation+'</section><section class="block"><h2>Commissioni per simulazioni</h2><p class="note">Importi fissi EUR per operazione, da confermare nello scenario. Campo vuoto = non configurato; zero = gratuito esplicitamente. Una commissione specifica prevale sul valore generale. Le commissioni effettive dei movimenti non cambiano.</p>'+settingsVersions(c)+commission+'</section><section class="block"><h2>Fonti di mercato</h2><p class="note">Stato della cache locale; non certifica che una singola quotazione sia aggiornata. Configurazione acquisizioni e credenziali gestita lato server; nessuna chiave esposta.</p>'+(market||'<p class="note">Nessuna osservazione in cache.</p>')+(d.truncated.market?'<p class="note">Elenco limitato.</p>':'')+'</section><section class="block"><h2>Regole fiscali e parametri storici</h2><p class="note">Motore del progetto: '+dt(d.limits.fiscalFrom)+' – '+dt(d.limits.fiscalTo)+'. Il 2027 richiede verifica normativa. Le righe importate sono archivio, non regole operative modificabili dall’interfaccia.</p><details class="summary-details"><summary>Regole importate ('+d.fiscal.length+')</summary>'+tax+'</details><details class="summary-details"><summary>Parametri importati ('+d.imported.length+')</summary>'+imported+'</details></section>');
 updateSettingsWeights();
}
function updateSettingsWeights(){
 const f=document.getElementById('settings-allocation-form');if(!f)return;
 const cash=f.elements.basis.value==='portfolio',box=document.getElementById('settings-cash-weight'),el=f.elements.cashWeight;
 box.hidden=!cash;el.disabled=!cash;el.required=cash;
 const total=document.getElementById('settings-weight-total');
 try{const fields=SETTINGS.classes.map((_,j)=>f.elements.namedItem('weight'+j));if(cash)fields.push(el);const n=fields.reduce((n,x)=>{const [a,b='']=settingsNumber(x.value,{percent:true}).split('.');return n+BigInt(a+b.padEnd(18,'0'));},0n);const s=(n/10n**18n)+'.'+(n%10n**18n).toString().padStart(18,'0');total.textContent='Totale: '+settingsPercent(s)+'%'+(n===10n**18n?' · coerente':' · deve essere 100%');}catch{total.textContent='Completa tutti i pesi, incluso zero per quelli non previsti.';}
}
async function saveSettings(form,action){
 const done=PortfolioUI.busy('settings-save','Verifica e salvataggio impostazioni…',form.querySelector('[type=submit]'));if(!done)return;
 const controls=[...form.querySelectorAll('input,select,button')].filter(el=>!el.disabled);
 try{const f=form.elements;let policy;
  if(!f.confirm.checked)throw Error('Conferma obbligatoria.');
  if(action==='allocation')policy={basis:f.basis.value,weights:SETTINGS.classes.map((x,j)=>({key:x.key,weight:settingsNumber(f.namedItem('weight'+j).value,{percent:true})})),cashWeight:f.basis.value==='portfolio'?settingsNumber(f.cashWeight.value,{percent:true}):null};
  else policy={buy:settingsNumber(f.buy.value,{optional:true}),sell:settingsNumber(f.sell.value,{optional:true}),overrides:SETTINGS.instruments.map((i,j)=>({id:i.id,buy:settingsNumber(f.namedItem('buy'+j).value,{optional:true}),sell:settingsNumber(f.namedItem('sell'+j).value,{optional:true})})).filter(x=>x.buy!=null||x.sell!=null)};
  const b={action,revision:SETTINGS.settings[action].latest?.revision??null,validFrom:calendarDate(f.validFrom.value),source:f.source.value.trim(),reason:f.reason.value.trim(),policy};
  controls.forEach(el=>el.disabled=true);form.setAttribute('aria-busy','true');
  const r=await postJ('/api/settings',b);if(r.ok!==true||r.storage!=='sqlite_local')throw Error('Salvataggio non confermato.');
  SETTINGS=null;SUMMARY=null;CATALOGUE=null;SIMULATION=null;simulationResult=null;HISTORY=null;
  PortfolioUI.notify('Versione salvata nel database locale. Storico invariato.','success');
  if(settingsRoute())await loadSettings(false,true);
 }catch(e){PortfolioUI.notify('Salvataggio non riuscito: '+e.message,'error');}
 finally{controls.forEach(el=>el.disabled=false);form.removeAttribute('aria-busy');done();}
}
function saveDeviceSettings(form){
 try{const f=form.elements,p={refresh:f.refresh.value,mode:f.mode.value,frequency:f.frequency.value};
  localStorage.setItem('portafoglio.display.v1',JSON.stringify(p));window.PortfolioTheme.set(f.theme.value);
  summaryMode=p.mode;historyMode=p.mode;historyQuery={...historyQuery,frequency:p.frequency};HISTORY=null;
  lastAutoRefresh=Date.now();PortfolioUI.notify('Preferenze del dispositivo salvate.','success');
 }catch(e){PortfolioUI.notify('Preferenze non salvate: '+e.message,'error');}
}


let EXCHANGE=null,exchangeFile=null,exchangePreview=null;
const exchangeRoute=()=>currentSection()==='scambio';
async function loadExchange(force=false,keep=false,button=null){
 const done=PortfolioUI.busy('exchange-load','Caricamento import/export…',button);if(!done)return false;
 const a=document.getElementById('app');a.setAttribute('aria-busy','true');
 if(!EXCHANGE&&exchangeRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Caricamento import/export…</p>');
 try{EXCHANGE=await PortfolioUI.request('/api/exchange');exchangePreview=null;if(exchangeRoute()){a.dataset.view='scambio';setTab('scambio');renderExchange();if(!keep)window.scrollTo(0,0);}return EXCHANGE.status==='ready';}
 catch(e){if(exchangeRoute()&&!EXCHANGE)view('<h1 class="page">Import / export</h1><section class="block"><p>Archivio non disponibile.</p><button class="btn" data-act="reload">Riprova</button></section>');PortfolioUI.notify(e.message,'error');return false;}
 finally{a.removeAttribute('aria-busy');done();}
}
function exchangeLink(k,label){return '<a class="btn" href="/api/exchange/export/'+k+'" download>'+esc(label)+'</a>';}
function renderExchange(){
 if(!EXCHANGE)return;
 if(EXCHANGE.status!=='ready'){view('<h1 class="page">Import / export</h1><section class="block"><h2>Archivio gestionale non collegato</h2><p>Nessun dato importato o esportato.</p><button class="btn" data-act="reload">Riprova</button></section>');return;}
 const d=EXCHANGE,p=exchangePreview;
 const rows=p?.items.map(x=>{const f=x.fields,i=d.instruments.find(z=>z.id===f.instrument_id);return '<details class="summary-position summary-details"><summary><span><strong>Riga '+x.row+' · '+esc(f.operation)+'</strong><small>'+dt(f.operation_date)+' · sequenza '+f.sequence_no+'</small></span><span class="summary-position-value"><strong>'+esc(String(f.quantity??f.amount_eur??'–').replace('.',','))+'</strong><small>Quantità / importo</small></span>'+summaryIcon('chevron-down')+'</summary><dl class="kv">'+Object.entries(f).filter(([k])=>!['operation','operation_date','sequence_no'].includes(k)).map(([k,v])=>'<dt>'+esc(movementFields[k]??k)+'</dt><dd>'+esc(k.endsWith('_date')?dt(v):String(v??'–').replace(/^(-?\d+)\.(\d+)$/,'$1,$2'))+'</dd>').join('')+'</dl></details>';}).join('')??'';
 view('<h1 class="page">Import / export</h1><section class="block"><h2>Importa movimenti</h2><p class="note">Usa il modello dedicato. Massimo '+d.maxRows+' righe e '+Math.floor(d.limit/1024)+' KiB per file. CSV UTF-8 con separatore punto e virgola, decimali con virgola e date gg/mm/aaaa. XLSX: celle testuali, nessuna formula. Sequenza esplicita nella giornata. Ticker e conti devono esistere. I movimenti di sola liquidità e i trasferimenti restano nel relativo modulo.</p><div class="actions">'+exchangeLink('template','Modello CSV')+exchangeLink('template-xlsx','Modello Excel')+'</div><details class="summary-details"><summary>Conti disponibili e istruzioni</summary><dl class="kv">'+d.accounts.map(a=>'<dt>'+a.id+'</dt><dd>'+esc(a.name)+' · '+esc(a.currency)+'</dd>').join('')+'</dl><p class="note">Lascia il conto vuoto solo se realmente non associato. Non riutilizzare report esportati come file di importazione. Per la migrazione iniziale di Investimenti_Pro.xlsx usa il processo dedicato fuori dalla PWA.</p></details><form id="exchange-file-form" class="catalogue-form"><label>File CSV o XLSX<input id="exchange-file" type="file" accept=".csv,.xlsx" required></label><p class="note" id="exchange-file-name">'+(exchangeFile?esc(exchangeFile.name):'Nessun file selezionato')+'</p><div class="actions"><button type="submit" class="btn primary">Verifica anteprima</button></div></form><div id="exchange-preview">'+(p?'<h3>Anteprima · '+p.count+' righe</h3><p class="note">'+(p.status==='ready'?'Verifica tecnica superata. Nessun movimento ancora scritto.':'Importazione bloccata. Correggi il file e ripeti la verifica.')+'</p>'+(p.errors.length?'<ul class="note">'+p.errors.map(e=>'<li>'+(e.row?'Riga '+e.row+': ':'')+esc(e.message)+'</li>').join('')+'</ul>':'')+rows+(p.status==='ready'?'<details class="summary-details"><summary>Posizioni risultanti dopo il lotto</summary><dl class="kv">'+p.positions.map(x=>'<dt>Strumento '+x.id+'</dt><dd>'+esc(x.quantity.replace('.',','))+' · costo '+summaryDecimal(x.cost)+'</dd>').join('')+'</dl></details><form id="exchange-confirm-form" class="catalogue-form"><label class="movement-check"><input name="confirm" type="checkbox" required> Confermo di aver verificato tutte le righe con gli eseguiti. Importa l’intero lotto senza modificare i movimenti esistenti.</label><button type="submit" class="btn primary">Conferma importazione</button></form>':''):'')+'</div></section><section class="block"><h2>Esportazioni CSV</h2><p class="note">Report consultabili in Excel; non sono backup ripristinabili e non sono modelli di reimportazione. Gli importi mancanti restano vuoti.</p><div class="actions">'+[['movements','Movimenti'],['positions','Posizioni aperte'],['fiscal','Registro fiscale'],['settings','Impostazioni versionate']].map(([k,v])=>exchangeLink(k,v)).join('')+'</div></section><section class="block"><h2>Ultimi lotti importati</h2>'+(d.batches.length?d.batches.map(b=>'<div class="summary-allocation-row"><span>'+dt(b.time.slice(0,10))+' · '+tm(b.time)+'</span><strong>'+b.count+' righe</strong><small>'+esc(b.sha.slice(0,12))+'…</small></div>').join(''):'<p class="note">Nessun lotto incrementale registrato.</p>')+'</section>');
 // A browser file input cannot be restored programmatically; cached bytes are
 // session-memory only, with the original name displayed.
 if(exchangeFile)document.getElementById('exchange-file').required=false;
}
async function previewExchange(form){
 const done=PortfolioUI.busy('exchange-preview','Verifica file e storico…',form.querySelector('[type=submit]'));if(!done)return;
 const input=form.querySelector('input[type=file]'),chosen=input.files[0],hash=location.hash;input.disabled=true;
 try{
  exchangePreview=null;document.getElementById('exchange-preview').textContent='';
  if(chosen){
   if(chosen.size>EXCHANGE.limit||!chosen.size)throw Error('Dimensione file non valida.');
   const format=chosen.name.toLowerCase().split('.').at(-1);if(!['csv','xlsx'].includes(format))throw Error('Formato non valido.');
   const bytes=new Uint8Array(await chosen.arrayBuffer());let text='';for(let j=0;j<bytes.length;j+=8192)text+=String.fromCharCode(...bytes.subarray(j,j+8192));
   if(location.hash!==hash||!form.isConnected)return;
   exchangeFile={name:chosen.name,format,data:btoa(text)};
  }
  if(!exchangeFile)throw Error('Seleziona un file.');
  const r=await postJ('/api/exchange/preview',{format:exchangeFile.format,data:exchangeFile.data});
  if(location.hash===hash&&form.isConnected){exchangePreview=r;renderExchange();}
 }catch(e){if(form.isConnected)PortfolioUI.notify('Verifica non riuscita: '+e.message,'error');}
 finally{input.disabled=false;done();}
}
async function confirmExchange(form){
 if(!exchangeFile||exchangePreview?.status!=='ready'||!form.elements.confirm.checked)return;
 const done=PortfolioUI.busy('exchange-commit','Importazione atomica…',form.querySelector('[type=submit]'));if(!done)return;
 const file=exchangeFile,revision=exchangePreview.revision;form.elements.confirm.disabled=true;
 try{
  const r=await postJ('/api/exchange/commit',{format:file.format,data:file.data,revision,confirm:true});
  if(r.ok!==true||r.storage!=='sqlite_local')throw Error('Salvataggio non confermato.');
  SUMMARY=null;CATALOGUE=null;MOVEMENTS=null;CASH=null;CALENDAR=null;SIMULATION=null;FISCAL=null;HISTORY=null;SETTINGS=null;simulationResult=null;simulationDraft=null;EXCHANGE=null;exchangePreview=null;exchangeFile=null;
  PortfolioUI.notify('Importati '+r.count+' movimenti nel database locale.','success');if(exchangeRoute())await loadExchange(false,true);
 }catch(e){PortfolioUI.notify('Importazione non riuscita: '+e.message,'error');if(exchangeRoute()&&form.isConnected){exchangePreview=null;renderExchange();}}
 finally{form.elements.confirm.disabled=false;done();}
}


let QUALITY=null,qualityFilters={};
const qualityRoute=()=>currentSection()==='qualita';
const qualitySeverities={blocking:'Bloccanti',warning:'Da verificare',info:'Informazioni'};
const qualityStates={checked:'Eseguito · nessuna anomalia rilevata',attention:'Eseguito · segnalazioni',unavailable:'Non completato'};
const qualityState=s=>qualityStates[s]??'Non verificato';
const qualityRouteSafe=s=>typeof s==='string'&&/^#\/(?:movimenti|strumenti|liquidita|fisco|calendario|storico|impostazioni|scambio)(?:\/(?:rapporto\/)?\d+)?$/.test(s)?s:'#/qualita';
const qualityArea=k=>QUALITY?.areas.find(a=>a.id===k)?.label??k;
async function loadQuality(force=false,keep=false,button=null){
 const done=PortfolioUI.busy('quality-load','Verifica qualità dei dati…',button);if(!done)return false;
 const a=document.getElementById('app');a.setAttribute('aria-busy','true');
 if(!QUALITY&&qualityRoute())view('<p class="skeleton" role="status">'+summaryIcon('loading')+' Verifica qualità dei dati…</p>');
 try{
  const result=await PortfolioUI.request('/api/quality');
  if(qualityRoute()){QUALITY=result;a.dataset.view='qualita';setTab('qualita');renderQuality();if(!keep)window.scrollTo(0,0);}
  if(force)PortfolioUI.notify(result.status==='ready'?'Diagnostica aggiornata.':'Archivio non collegato.',result.status==='ready'?'success':'info');
  return result.status==='ready';
 }catch(e){if(qualityRoute()){QUALITY=null;view('<h1 class="page">Qualità dei dati</h1><section class="block"><h2>Controllo non disponibile</h2><p>Nessun esito precedente viene presentato come attuale.</p><button class="btn" data-act="reload">Riprova</button></section>');}PortfolioUI.notify(e.message,'error');return false;}
 finally{a.removeAttribute('aria-busy');done();}
}
function qualityNumber(n){return Number.isSafeInteger(n)?n.toLocaleString('it-IT'):'–';}
function qualityCoverage(r){
 return '<div class="quality-coverage"><div><strong>'+esc(r.description)+'</strong><span class="num">'+qualityNumber(r.known)+' / '+qualityNumber(r.total)+'</span></div>'+(r.total>0?'<progress max="'+r.total+'" value="'+r.known+'" aria-label="'+esc(r.description)+'"></progress>':'<small class="note">Nessun elemento nel perimetro del controllo</small>')+'</div>';
}
function renderQuality(){
 if(!QUALITY)return;
 if(QUALITY.status!=='ready'){view('<h1 class="page">Qualità dei dati</h1><section class="block"><h2>Archivio gestionale non collegato</h2><p>Non è possibile verificare l’integrità o la completezza del patrimonio.</p><button class="btn" data-act="reload">Riprova</button></section>');return;}
 const d=QUALITY,rows=d.issues.filter(i=>(!qualityFilters.area||i.area===qualityFilters.area)&&(!qualityFilters.severity||i.severity===qualityFilters.severity));
 const cards=Object.entries(qualitySeverities).map(([k,label])=>'<button class="quality-kpi" data-act="quality-severity" data-k="'+k+'" aria-pressed="'+(qualityFilters.severity===k)+'"><span class="quality-'+k+'">'+esc(label)+'</span><strong class="num">'+qualityNumber(d.counts[k])+'</strong><small>Tipi di segnalazione</small></button>').join('');
 const checks=d.areas.map(a=>{const c=d.checks.find(x=>x.area===a.id);return '<div class="summary-allocation-row"><span>'+esc(a.label)+'</span><strong>'+esc(qualityState(c?.status))+'</strong><small><a href="'+esc(qualityRouteSafe(a.route))+'">Apri sezione</a></small></div>';}).join('');
 const findings=rows.map(i=>'<details class="summary-details quality-issue"><summary><span class="quality-'+esc(i.severity)+'">'+summaryIcon(i.severity==='info'?'info':'alert')+'</span><span class="quality-issue-title"><strong>'+esc(i.title)+'</strong><small>'+esc(qualityArea(i.area))+' · '+esc(qualitySeverities[i.severity])+(i.count!=null?' · '+qualityNumber(i.count)+' elementi':'')+'</small></span>'+summaryIcon('chevron-down')+'</summary><p>'+esc(i.detail)+'</p>'+(i.examples.length?'<ul class="quality-examples">'+i.examples.map(e=>'<li>'+(e.route?'<a href="'+esc(qualityRouteSafe(e.route))+'">'+esc(e.label)+'</a>':esc(e.label))+(e.date?' · '+dt(e.date):'')+'</li>').join('')+'</ul>':'')+(i.count!=null&&i.count>i.examples.length&&i.examples.length?'<p class="note">Mostrati '+i.examples.length+' esempi su '+qualityNumber(i.count)+'.</p>':'')+'<a class="btn" href="'+esc(qualityRouteSafe(i.route))+'">Vai alla sezione '+summaryIcon('chevron-right')+'</a></details>').join('');
 const limits=d.limits.map(l=>'<details class="summary-details"><summary><span class="quality-issue-title"><strong>'+esc(l.title)+'</strong><small>Fase '+esc(l.phase)+'</small></span>'+summaryIcon('chevron-down')+'</summary><p>'+esc(l.action)+'</p><a class="btn" href="'+esc(qualityRouteSafe(l.route))+'">Apri sezione</a></details>').join('');
 view('<h1 class="page">Qualità dei dati</h1><div class="catalogue-toolbar"><button class="btn primary" data-act="reload">'+summaryIcon('refresh')+' Ripeti controlli</button><a class="btn" href="#/">Sintesi</a></div><section class="block"><h2>Esito della diagnostica</h2><p class="note">Controllo del '+dt(d.asOf)+' · '+tm(d.generatedAt)+' · sessione di mercato '+dt(d.marketDate)+'. Sola lettura. Non è una certificazione del patrimonio né un controllo in tempo reale dei servizi esterni.</p><div class="quality-kpis">'+cards+'</div><p class="note">I conteggi riguardano tipi di anomalie, non movimenti univoci; una stessa operazione può comparire in più controlli.</p></section><section class="block"><h2>Copertura per area</h2>'+Object.values(d.coverage).map(qualityCoverage).join('')+(d.metrics.historyFrom?'<p class="note">Campione storico '+dt(d.metrics.historyFrom)+' – '+dt(d.metrics.historyTo)+', non tutte le sedute.</p>':'')+'<dl class="kv"><dt>Versione archivio</dt><dd>'+qualityNumber(d.metrics.schema)+'</dd><dt>Movimenti</dt><dd>'+qualityNumber(d.metrics.movements)+'</dd><dt>Strumenti</dt><dd>'+qualityNumber(d.metrics.instruments)+'</dd><dt>Conti</dt><dd>'+qualityNumber(d.metrics.accounts)+'</dd><dt>Osservazioni mercato</dt><dd>'+qualityNumber(d.metrics.marketObservations)+'</dd></dl></section><section class="block"><h2>Segnalazioni</h2><form id="quality-filters" class="catalogue-form"><div class="catalogue-form-grid">'+historySelect('severity','Priorità',qualityFilters.severity,[['','Tutte'],...Object.entries(qualitySeverities)])+historySelect('area','Area',qualityFilters.area,[['','Tutte'],...d.areas.map(a=>[a.id,a.label])])+'</div><div class="actions"><button type="submit" class="btn">Applica filtri</button></div></form><p class="note">'+qualityNumber(rows.length)+' tipi di segnalazione visualizzati.</p>'+ (findings||'<p class="note">Nessuna segnalazione corrispondente ai filtri. Non implica completezza del patrimonio.</p>')+'</section><section class="block"><h2>Controlli eseguiti</h2>'+checks+'</section><section class="block"><h2>Limiti residui della roadmap</h2><p class="note">Interventi ancora aperti indipendentemente dai dati di questa sessione. Non sono anomalie misurate.</p>'+limits+'</section>');
}

// ---------------------------------------------------------------- eventi
async function uiAction(key,label,button,fn){const done=PortfolioUI.busy(key,label,button);if(!done)return;try{await fn();}catch(e){PortfolioUI.notify(e.message||'Operazione non riuscita.','error');}finally{done();}}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'SELECT') return;
  const a = b.dataset.act;
  if(a==='quality-severity'){qualityFilters={...qualityFilters,severity:qualityFilters.severity===b.dataset.k?'':b.dataset.k};const y=window.scrollY;renderQuality();window.scrollTo(0,y);return;}
  if(a==='history-mode'){historyMode=b.dataset.k;const y=window.scrollY;renderPortfolioHistory();window.scrollTo(0,y);return;}
  if(a==='fiscal-more'){fiscalLimit+=60;const y=window.scrollY;renderFiscal();window.scrollTo(0,y);return;}
  if(a==='simulation-draft'){if(!simulationResult)return;simulationDraft={...simulationResult.draft};location.hash='#/movimenti/nuovo';return;}
  if(a==='calendar-reset'){calendarFilter={};calendarPeriod={};calendarLimit=60;loadCalendar(false,true,b,{});return;}
  if(a==='calendar-more'){calendarLimit+=60;const y=window.scrollY;renderCalendar();window.scrollTo(0,y);return;}
  if(a==='cash-more'){cashLimit+=60;const y=window.scrollY;renderCash();window.scrollTo(0,y);return;}
  if(a==='movement-reset'){movementFilters={};movementLimit=60;renderMovementRegister();return;}
  if(a==='movement-more'){movementLimit+=60;const y=window.scrollY;renderMovementRegister();window.scrollTo(0,y);return;}
  if(a==='catalogue-filter'){catalogueFilter=b.dataset.k;document.querySelectorAll('[data-act=catalogue-filter]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));listCatalogue();return;}
  if(a==='catalogue-add-plan'){const box=document.getElementById('catalogue-plans');if(box.children.length<60){box.insertAdjacentHTML('beforeend',planRow());PortfolioControls.mount(box);box.lastElementChild.querySelector('input').focus();}return;}
  if(a==='catalogue-remove-plan'){b.closest('.catalogue-plan')?.remove();return;}
  if (a === 'reload') load(true,false,b);
  else if(a==='summarymode'){summaryMode=b.dataset.k;const y=window.scrollY;renderHome();window.scrollTo(0,y);document.querySelector('[data-act=summarymode][aria-pressed=true]')?.focus();}
  if (a === 'pkshow') uiAction('passkeys','Caricamento…',b,showPasskeys);
  if (a === 'pkcopy') uiAction('copy','Copia…',b,async()=>{const t=document.getElementById('pkval2');if(!t)return;try{await navigator.clipboard.writeText(t.value);PortfolioUI.notify('Valore copiato.');}catch{t.select();PortfolioUI.notify('Copia automatica non disponibile. Copia il testo selezionato.','info');}});
  else if (a === 'upload') document.getElementById('file').click();
  else if (a === 'invite') uiAction('invite','Generazione invito…',b,invite);
  else if (a === 'rm') uiAction('remove-device','Preparazione rimozione…',b,()=>removeDev(+b.dataset.i));
  else if (a === 'quote') lookupIsin(b);
  else if (a === 'mvtipo') { UI.mvTipo = b.dataset.k; UI.mvShow = 60; renderMovimenti(); }
  else if (a === 'more') { UI.mvShow += 60; const y = window.scrollY; renderMovimenti(); window.scrollTo(0, y); }
  else if (a === 'fanno') { UI.fiscoAnno = +b.dataset.y; const y = window.scrollY; renderFisco(); window.scrollTo(0, y); }
  else if (a === 'range') {
    UI.range = +b.dataset.d;
    document.querySelectorAll('[data-act=range]').forEach((c) => c.setAttribute('aria-pressed', String(+c.dataset.d === UI.range)));
    const tk = decodeURIComponent(location.hash.split('/')[2] || '');
    const p = DATA.posizioni.find((x) => x.tk === tk);
    if (p) drawChart(tk, p);
  }
});
document.addEventListener('submit', (e) => {
  if(e.target.id==='quality-filters'){e.preventDefault();const f=e.target.elements;qualityFilters={severity:f.severity.value,area:f.area.value};renderQuality();return;}
  if(e.target.id==='exchange-file-form'){e.preventDefault();previewExchange(e.target);return;}
  if(e.target.id==='exchange-confirm-form'){e.preventDefault();confirmExchange(e.target);return;}
  if(e.target.id==='device-settings-form'){e.preventDefault();saveDeviceSettings(e.target);return;}
  if(e.target.id==='settings-allocation-form'||e.target.id==='settings-commission-form'){e.preventDefault();saveSettings(e.target,e.target.id==='settings-allocation-form'?'allocation':'commission');return;}
  if(e.target.id==='history-filters'){e.preventDefault();try{const f=e.target.elements,from=calendarDate(f.from.value),to=calendarDate(f.to.value);if(from>=to)throw Error('Intervallo non valido.');loadPortfolioHistory(false,true,e.target.querySelector('[type=submit]'),{from,to,scope:f.scope.value,frequency:f.frequency.value,reference:f.reference.value||null});}catch(err){PortfolioUI.notify(err.message,'error');}return;}
  if(e.target.id==='fiscal-scope-form'||e.target.id==='fiscal-evidence-form'){e.preventDefault();saveFiscal(e.target,e.target.id==='fiscal-scope-form'?'scope':'evidence');return;}
  if(e.target.id==='fiscal-filters'){e.preventDefault();const f=e.target.elements;fiscalFilter={filterYear:f.filterYear.value,status:f.status.value,instrument:f.instrument.value,account:f.account.value};fiscalLimit=60;renderFiscal();return;}
  if(e.target.id==='simulation-form'){e.preventDefault();calculateSimulation(e.target);return;}
  if(e.target.id==='calendar-event-form'){e.preventDefault();saveCalendar(e.target);return;}
  if(e.target.id==='calendar-filters'){e.preventDefault();try{const f=e.target.elements,from=calendarDate(f.from.value),to=calendarDate(f.to.value);if(from>to)throw Error('Intervallo date non valido.');calendarFilter={instrumentId:f.instrumentId.value,type:f.type.value,status:f.status.value};calendarLimit=60;if(from===CALENDAR.from&&to===CALENDAR.to)renderCalendar();else loadCalendar(false,true,e.target.querySelector('[type=submit]'),{from,to});}catch(err){PortfolioUI.notify(err.message,'error');}return;}
  if(e.target.id==='cash-account-form'||e.target.id==='cash-event-form'){e.preventDefault();saveCash(e.target,e.target.id==='cash-account-form'?'account':'event');return;}
  if(e.target.id==='movement-form'){e.preventDefault();saveMovement(e.target);return;}
  if(e.target.id==='movement-filters'){e.preventDefault();try{const f=e.target.elements,from=movementValue(f.from.value,'from'),to=movementValue(f.to.value,'to');if(from&&to&&from>to)throw Error('Intervallo date non valido.');movementFilters={operation:f.operation.value,instrument_id:f.instrument_id.value,from,to};movementLimit=60;renderMovementRegister();}catch(err){PortfolioUI.notify(err.message,'error');}return;}
  if(e.target.id==='catalogue-form'){e.preventDefault();saveCatalogue(e.target);return;}
  if (e.target.id === 'simform') { e.preventDefault(); runSim(e.target); }
});
document.addEventListener('change', (e) => {
  if(e.target.id==='exchange-file'){exchangeFile=null;exchangePreview=null;document.getElementById('exchange-preview').textContent='';document.getElementById('exchange-file-name').textContent=e.target.files[0]?.name??'Nessun file selezionato';e.target.required=true;return;}
  if(e.target.closest('#settings-allocation-form')){updateSettingsWeights();return;}
  if(e.target.name==='point'&&historyRoute()){historyPoint=e.target.value;historyDetail();return;}
  if(e.target.closest('#simulation-form')){simInvalidate();if(['instrumentId','operation'].includes(e.target.name)){const f=e.target.form,i=SIMULATION.instruments.find(x=>x.id===Number(f.elements.instrumentId.value)),buy=f.elements.operation.value==='Acquisto';for(const k of ['quantity','budget','lot','price','fx','coefficient','accrued','issueDiscount','tax','basis','whiteListShare','losses','source'])f.elements.namedItem(k).value='';f.elements.commission.value=String((buy?i?.buyCommission:i?.sellCommission)??'').replace('.',',');f.elements.tobin.value=buy?'':'0';f.elements.fiscalMode.value='none';f.elements.accountId.value=i?.accountId??'';for(const k of ['fiscalMode','accountId']){const el=f.elements.namedItem(k);for(const opt of el.options)opt.toggleAttribute('selected',opt.value===el.value);}}refreshSimulationFields();return;}
  if(e.target.id==='cash-filter'){cashFilter=e.target.value;cashLimit=60;renderCash();return;}
  if(e.target.closest('#cash-event-form')&&e.target.name==='operation'){refreshCashFields();return;}
  if(e.target.closest('#movement-form')&&['operation','instrument_id'].includes(e.target.name)){refreshMovementFields();return;}
  const s = e.target.closest('select[data-act]');
  if (!s) return;
  if(s.dataset.act==='summaryscope'){summaryScope=s.value;const y=window.scrollY;renderHome();window.scrollTo(0,y);document.querySelector('[data-act=summaryscope]')?.focus();return;}
  if (s.dataset.act === 'simtk') { UI.sim.tk = s.value; UI.sim.res = null; UI.sim.quote = null; UI.sim.err = ''; renderSimula(); return; }
  if (s.dataset.act === 'mvtk') UI.mvTk = s.value;
  if (s.dataset.act === 'mvanno') UI.mvAnno = s.value;
  UI.mvShow = 60;
  renderMovimenti();
});
const moreNav=document.querySelector('.nav-more');
function closeMore(restore=false){if(moreNav?.open){moreNav.open=false;if(restore)moreNav.querySelector('summary')?.focus();}}
document.addEventListener('click',e=>{if(moreNav?.open&&(!moreNav.contains(e.target)||e.target.closest('a[data-tab]')))closeMore();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMore(true);});
window.addEventListener('hashchange', () => {closeMore();route();});
window.matchMedia('(min-width:600px)').addEventListener('change',e=>{if(e.matches)closeMore();});
document.querySelector('.skip-link')?.addEventListener('click',e=>{e.preventDefault();document.getElementById('app').focus();});
document.getElementById('file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  const done=PortfolioUI.busy('upload','Caricamento e verifica del file…',document.querySelector('[data-act=upload]'));
  if(!done){e.target.value='';return;}
  try{const j=await PortfolioUI.request('/api/upload',{method:'POST',body:f});
   if(j.ok!==true)throw Error('Caricamento non confermato.');
   done();const refreshed=await load(true);PortfolioUI.notify(refreshed?'File acquisito e dati aggiornati. Salvataggio temporaneo.':'File acquisito temporaneamente; aggiornamento dei dati non riuscito.', 'info');
  }catch(e){PortfolioUI.notify('Caricamento non riuscito: '+e.message,'error');}finally{done();e.target.value='';}
});
// blocco automatico: dopo 5 minuti in background la pagina si svuota e ricarica
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 5 * 60 * 1000) { clearAll(); location.reload(); }
});
window.addEventListener('pagehide', clearAll);
let lastAutoRefresh=Date.now();
setInterval(()=>{const minutes=Number(devicePreferences().refresh);if(minutes>0&&homeRoute()&&document.visibilityState==='visible'&&Date.now()-lastAutoRefresh>=minutes*60000&&!PortfolioUI.isBusy('summary')){lastAutoRefresh=Date.now();const y=window.scrollY;load(false,true).then(()=>{if(homeRoute())window.scrollTo(0,y);});}},60000);
load();

document.addEventListener('input',e=>{if(e.target.closest('#simulation-form'))simInvalidate();});

document.addEventListener('input',e=>{if(e.target.closest('#settings-allocation-form'))updateSettingsWeights();});
