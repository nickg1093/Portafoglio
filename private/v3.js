'use strict';
// A separate staging shell, never reuses a v2 endpoint or persists financial data.
(()=>{
const app=document.getElementById('app'),API='/api/v3';
let section='',generation=0,controller=null,inventory=null,editor=null,preview=null,locked=false,uncertain=false;
const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=v=>{if(!v)return 'Non disponibile';const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(v);if(m)return m[3]+'/'+m[2]+'/'+m[1];const d=new Date(v);return Number.isNaN(+d)?'Non disponibile':d.toLocaleDateString('it-IT',{timeZone:'Europe/Rome',day:'2-digit',month:'2-digit',year:'numeric'})+' '+d.toLocaleTimeString('it-IT',{timeZone:'Europe/Rome',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});};
function amount(v,money=false){
 if(v==null||! /^-?\d+(?:\.\d{1,30})?$/.test(String(v)))return 'Non disponibile';
 const [whole,f='']=String(v).replace(/^-/,'').split('.');
 if(!money)return (String(v).startsWith('-')?'−':'')+whole.replace(/\B(?=(\d{3})+(?!\d))/g,'.')+(f?','+f:'');
 const n=BigInt(whole+f),d=10n**BigInt(f.length),c=(n*100n+d/2n)/d;
 return (String(v).startsWith('-')&&c?'−':'')+(c/100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+(c%100n).toString().padStart(2,'0')+' €';
}
const money=v=>amount(v,true),number=v=>amount(v);
const status=v=>({verified:'Verificato',provisional:'Indicativo',missing:'Non disponibile',unavailable:'Non disponibile',calculated:'Calcolato',blocked:'Bloccato',attention:'Da verificare',ok:'Controllato',checked:'Controllato',stale:'Da riconfermare',ready:'Pronto',unknown:'Non documentato',closed:'Chiuso'}[v]??'Da verificare');
// Explain why a valuation is unavailable without presenting a substitute value.
const valuationReason=v=>({PRICE_CONFLICT:'Chiusure verificate discordanti tra le fonti.',PRICE_MISSING:'Chiusura verificata non disponibile per questa data.',PRICE_SPLIT_BASIS_UNCONFIRMED:'Base del prezzo dopo frazionamento non confermata.',FX_MISSING:'Cambio verificato non disponibile.',ACCRUAL_MISSING:'Rateo obbligazionario non verificato.',INDEXATION_MISSING:'Coefficiente di indicizzazione non verificato.',INDEXED_UNIT_CONTRACT_UNSUPPORTED:'Condizioni del titolo indicizzato non supportate.',CONTRACT_VERSION_PENDING:'Condizioni contrattuali da riconfermare.',CONDITIONS_MISSING:'Condizioni dello strumento non disponibili.',NO_VERIFIED_SESSION:'Seduta di negoziazione non verificata.',VALUATION_UNAVAILABLE:'Valorizzazione non determinabile con i dati disponibili.',VALUATION_MISSING:'Valorizzazione non disponibile.'}[v]??'Verificare le evidenze di mercato e le condizioni dello strumento.');
const regime=v=>({amministrato:'Amministrato',dichiarativo:'Dichiarativo',gestito:'Gestito',unknown:'Non documentato'}[v]??'Non documentato');
const lookup=(rows,id)=>rows?.find(x=>x.id===id)?.name??(id==null?'Non documentato':'#'+id);
const labelInstrument=id=>{const i=inventory?.instruments.find(x=>x.id===id);return i?i.ticker+' · '+i.name:'Strumento '+id;};
const dl=rows=>'<dl class="stage-dl">'+rows.map(([k,v])=>'<dt>'+E(k)+'</dt><dd>'+E(v)+'</dd>').join('')+'</dl>';
const block=(title,body)=>'<section class="block"><h2>'+E(title)+'</h2>'+body+'</section>';
const record=(title,body)=>'<div class="stage-record"><strong>'+E(title)+'</strong>'+body+'</div>';
const btn=(label,action,attrs='')=>'<button type="button" class="btn" data-stage-action="'+E(action)+'" '+attrs+'>'+E(label)+'</button>';
const localBanner='<div class="stage-banner"><strong>Ambiente di prova v3</strong><p>Archivio locale separato. Dati non riconciliati né certificati. Nessuna modifica al gestionale v2.</p></div>';
let banner=localBanner;
const title=s=>'<div class="stage-head"><h1>'+E(s)+'</h1>'+btn('Aggiorna','reload')+'</div>';
const get=(p,signal)=>PortfolioUI.request(API+p,{signal});
const post=(p,b)=>PortfolioUI.request(API+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
function view(html){PortfolioControls.close();app.innerHTML=banner+html;PortfolioControls.mount(app);}
function setTab(s){document.querySelectorAll('.stage-nav a').forEach(a=>{if(a.dataset.tab===s)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});app.dataset.view=s;}
function empty(s){return '<p class="muted">'+E(s)+'</p>';}
function home(r){
 const tiles=[['Patrimonio complessivo',money(r.total),status(r.totalStatus)],['Titoli',money(r.securities?.value),status(r.securities?.status)],['Liquidità',money(r.liquidity?.value),status(r.liquidity?.status)],['Costo di carico',money(r.securities?.cost),'Contabilità registrata']];
 return title('Sintesi patrimoniale')+'<p class="muted">Valorizzazione al '+E(date(r.asOf))+'</p><div class="stage-grid">'+tiles.map(([k,v,s])=>'<section class="stage-tile"><h2>'+E(k)+'</h2><div class="stage-value">'+E(v)+'</div><p class="muted">'+E(s)+'</p></section>').join('')+'</div>'+
 block('Copertura delle valorizzazioni',dl([['Posizioni valorizzate',(r.securities?.covered??0)+' / '+(r.securities?.total??0)],['Valore parziale',money(r.securities?.partial)],['Regolamenti pendenti',r.pendingSettlement?.length??0],['Date valuta mancanti',r.unknownSettlement?.length??0]])+(r.warnings?.length?'<ul class="stage-list">'+r.warnings.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':''))+
 block('Strumenti aggregati',r.aggregate?.length?r.aggregate.map(p=>record(p.ticker+' · '+p.name,dl([['Quantità',number(p.quantity)],['Costo',money(p.cost)],['Valore',money(p.value)],['Depositi',p.deposits],['Stato',status(p.status)]]))).join(''):empty('Nessuna posizione aperta.'))+
 block('Posizioni per deposito',r.positions?.length?r.positions.map(p=>record(p.ticker+' · '+p.name,dl([['Deposito',lookup(inventory?.deposits,p.depositId)],['Quantità',number(p.quantity)],['Costo',money(p.cost)],['Valore',money(p.value)],['Plus/minus latente',money(p.unrealized)],['Stato',status(p.status)],...(p.reason?[['Motivo',valuationReason(p.reason)]]:[])]))).join(''):empty('Nessuna posizione aperta.'))+
 block('Allocazione',r.allocation?.length?r.allocation.map(p=>record(p.key,dl([['Valore',money(p.value)],['Peso',p.weight==null?'Non disponibile':new Intl.NumberFormat('it-IT',{style:'percent',maximumFractionDigits:2}).format(Number(p.weight))]]))).join(''):empty('Allocazione non disponibile.'))+
 '<p class="muted">Rendimenti e imposte non sono ancora presentati in questa vista. <a href="#/custodia">Gestisci custodia</a> · <a href="#/qualita">Controlla qualità dati</a></p>';
}
function deviceView(r){
 return title('Dispositivi')+block('Accessi autorizzati',r.devices.map(d=>record(d.name,dl([['Dispositivo',d.actor===r.current?'Questo dispositivo':'Registrato']])+(d.actor===r.current?'': '<form data-device-revoke data-actor="'+E(d.actor)+'" class="stage-form"><label class="stage-check"><input type="checkbox" name="confirm" required>Confermo la revoca definitiva del dispositivo.</label><button class="btn" type="submit">Revoca accesso</button></form>'))).join(''))+block('Nuovo dispositivo',btn('Genera invito','device-invite')+'<p>Codice monouso valido dieci minuti, da inserire sulla pagina di accesso del nuovo dispositivo.</p><div id="device-invite-code" role="status"></div>');
}
async function deviceAction(action,form){
 if(locked)return;setLocked(true);app.setAttribute('aria-busy','true');
 try{
  if(action==='invite'){const r=await post('/devices/invite',{});const node=document.getElementById('device-invite-code');if(node)node.textContent='Codice: '+r.code+' · valido '+r.expiresMinutes+' minuti.';}
  else{const r=await post('/devices/revoke',{actor:form.dataset.actor,confirm:form.elements.confirm.checked});if(r.ok!==true)throw Error('Revoca non confermata.');PortfolioUI.notify('Dispositivo revocato.');setLocked(false);await load();}
 }catch(e){PortfolioUI.notify(e.message,'error');}
 finally{setLocked(false);app.removeAttribute('aria-busy');if(section!==routeSection())load();}
}
function quality(r){
 const counts=r.counts??{},issues=r.issues??[];
 return title('Qualità dati')+block('Esito dei controlli',dl([['Bloccanti',counts.blocking??0],['Avvisi',counts.warning??0],['Informazioni',counts.info??0]])+'<p>La diagnostica non certifica la completezza dell’archivio.</p>')+
 block('Aree verificate',(r.checks??[]).map(c=>record(r.areas?.find(a=>a.id===c.area)?.label??c.area,dl([['Esito',status(c.status)]]))).join(''))+
 block('Anomalie e azioni',issues.length?issues.map(i=>record(i.title,'<p>'+E(i.detail??i.action??'')+'</p>'+dl([['Gravità',({blocking:'Bloccante',warning:'Avviso',info:'Informazione'})[i.severity]??'Da verificare'],['Elementi',i.count??'Non disponibile']])+(i.area==='custody'?'<a href="#/custodia">Apri custodia</a>':''))).join(''):empty('Nessuna anomalia rilevata nei controlli eseguiti.'))+
 block('Limiti residui',(r.limits??[]).map(i=>record(i.title,'<p>'+E(i.action??'')+'</p>')).join('')||empty('Nessun limite elencato.'));
}
const kinds={intermediary:'Intermediari',relationship:'Rapporti fiscali',deposit:'Depositi titoli',account:'Collegamenti conti monetari'};
const sourceRow=(kind,r)=>dl([['Fonte documentale',r.source],...(kind==='intermediary'?[['Riferimento',r.reference??'Non indicato']]:[['Intermediario',lookup(inventory.intermediaries,r.intermediary_id)],...(kind==='relationship'?[['Regime',regime(r.regime)]]:[['Rapporto fiscale',lookup(inventory.relationships,r.fiscal_relationship_id)]])])]);
function entityRows(kind,rows){
 return rows.map(r=>record(kind==='account'?lookup(inventory.accounts,r.account_id):r.name,sourceRow(kind,r)+btn('Rettifica','edit','data-kind="'+kind+'" data-id="'+(r.id??r.account_id)+'"'))).join('')||empty('Nessun record documentato.');
}
function custody(){
 const r=inventory;
 const mapped=r.movements.filter(m=>m.depositId!=null&&!m.mappingStale).length;
 return title('Custodia e rapporti fiscali')+block('Copertura documentale',dl([['Movimenti associati',mapped+' / '+r.movements.length],['Da riconfermare',r.movements.filter(m=>m.mappingStale).length],['Conti non associati',r.accounts.filter(a=>!r.accountLinks.some(x=>x.account_id===a.id)).length]])+'<p>Associare l’intero storico del titolo nello stesso lotto. Non dedurre il deposito dalla denominazione o dal conto.</p>')+
 Object.entries(kinds).map(([k,t])=>block(t,btn(k==='account'?'Associa conto':'Nuovo','new','data-kind="'+k+'"')+entityRows(k,({intermediary:r.intermediaries,relationship:r.relationships,deposit:r.deposits,account:r.accountLinks})[k]))).join('')+
 block('Associazioni dei movimenti',r.instruments.map(i=>{const m=r.movements.filter(x=>x.instrumentId===i.id);return m.length?record(i.ticker+' · '+i.name,dl([['Movimenti',m.length],['Associati',m.filter(x=>x.depositId!=null&&!x.mappingStale).length],['Da riconfermare',m.filter(x=>x.mappingStale).length]])+btn('Gestisci storico','mapping','data-id="'+i.id+'"')):'';}).join('')||empty('Nessun movimento titoli.'));
}
const field=(label,name,val='',required=true,extra='')=>'<label>'+E(label)+'<input name="'+E(name)+'" value="'+E(val)+'" '+(required?'required ':'')+extra+'></label>';
const select=(label,name,opts,val=null,required=true)=>'<label>'+E(label)+'<select name="'+E(name)+'" '+(required?'required':'')+'><option value="">'+(required?'Seleziona':'Non documentato')+'</option>'+opts.map(([k,t])=>'<option value="'+E(k)+'" '+(String(k)===String(val)?'selected':'')+'>'+E(t)+'</option>').join('')+'</select></label>';
const opts=rows=>rows.map(x=>[x.id,x.name]);
const reason=()=>field('Motivazione della modifica','reason','',true,'maxlength="500"');
function relationOptions(intermediary){return opts(inventory.relationships.filter(x=>x.intermediary_id===intermediary));}
function renderEditor(){
 const {kind,row,id}=editor,r=inventory;
 let fields='';
 if(kind==='mapping'){
  const movements=r.movements.filter(m=>m.instrumentId===id&&!m.transferId&&!m.corporateId&&!m.mergerId&&!m.spinoffId&&!m.capitalId&&!m.rightsId&&!m.fractionId&&!m.bootId);
  fields='<p>Per ciascun movimento seleziona il deposito documentato oppure la revoca. I movimenti già associati mantengono il valore corrente finché non vengono modificati. Le associazioni obsolete richiedono una nuova fonte.</p>'+movements.map(m=>'<div class="stage-record" data-movement="'+m.id+'"><strong>'+E(date(m.date)+' · '+m.operation+' · #'+m.id)+'</strong>'+dl([['Quantità',number(m.quantity)],['Conto',lookup(r.accounts,m.accountId)],['Stato',m.mappingStale?'Da riconfermare':m.depositId!=null?'Associato':'Non associato']])+select('Deposito','deposit_'+m.id,opts(r.deposits),m.depositId,false)+field('Fonte documentale','source_'+m.id,m.mappingSource??'',false,'maxlength="500"')+'</div>').join('');
 }else{
  if(kind==='account'){
   const available=r.accounts.filter(a=>!r.accountLinks.some(x=>x.account_id===a.id));
   fields+=row?dl([['Conto',lookup(r.accounts,row.account_id)],['Intermediario',lookup(r.intermediaries,row.intermediary_id)],['Rapporto fiscale',lookup(r.relationships,row.fiscal_relationship_id)]]):select('Conto monetario','account_id',opts(available));
  }else fields+=field('Denominazione','name',row?.name??'',true,'maxlength="160"');
  if(kind==='intermediary')fields+=field('Riferimento','reference',row?.reference??'',false,'maxlength="160"');
  if(kind!=='intermediary'&&kind!=='account'&&row)fields+=dl([['Intermediario',lookup(r.intermediaries,row.intermediary_id)],...(kind==='relationship'?[['Regime',regime(row.regime)]]:[['Rapporto fiscale',lookup(r.relationships,row.fiscal_relationship_id)]])]);
  if(kind!=='intermediary'&&!row){
   fields+=select('Intermediario','intermediary_id',opts(r.intermediaries));
   if(kind==='relationship')fields+=select('Regime','regime',['amministrato','dichiarativo','gestito','unknown'].map(k=>[k,regime(k)]));
   else fields+=select('Rapporto fiscale','fiscal_relationship_id',[],null,false);
  }
  fields+=field('Fonte documentale','source',row?.source??'',true,'maxlength="500"');
 }
 view(title(kind==='mapping'?'Associazioni · '+labelInstrument(id):row?'Rettifica documentale':'Nuovo record')+block('Dati da documentare','<form id="stage-editor" class="stage-form"><div class="stage-fields">'+fields+'</div>'+reason()+'<div class="actions"><button type="submit" class="btn primary">Verifica anteprima</button>'+btn('Annulla','cancel')+'</div></form>'));
}
function makePlan(form){
 const data=new FormData(form),v=k=>String(data.get(k)??'').trim(),id=k=>v(k)?Number(v(k)):null;
 const {kind,row}=editor;let changes=[];
 if(kind==='mapping'){
  for(const m of inventory.movements.filter(m=>m.instrumentId===editor.id&&!m.transferId&&!m.corporateId&&!m.mergerId&&!m.spinoffId&&!m.capitalId&&!m.rightsId&&!m.fractionId&&!m.bootId)){
   const d=id('deposit_'+m.id),source=v('source_'+m.id);
   if(d==null&&m.depositId==null)continue;
   if(d===m.depositId&&!m.mappingStale&&source===(m.mappingSource??''))continue;
   if(!source)throw Error('Indicare la fonte per il movimento #'+m.id+'.');
   changes.push({kind:'mapping',action:d==null?'revoke':'upsert',record:{movement_id:m.id,movement_revision:m.revision,source,...(d==null?{}:{deposit_id:d})}});
  }
 }else{
  const rows=({intermediary:inventory.intermediaries,relationship:inventory.relationships,deposit:inventory.deposits,account:inventory.accountLinks})[kind];
  const key=kind==='account'?'account_id':'id',record={...row,[key]:row?.[key]??(kind==='account'?id('account_id'):Math.max(0,...rows.map(x=>x.id))+1),source:v('source')};
  if(kind!=='account')record.name=v('name');
  if(kind==='intermediary')record.reference=v('reference')||null;
  if(kind!=='intermediary'&&!row){record.intermediary_id=id('intermediary_id');if(kind==='relationship')record.regime=v('regime');else record.fiscal_relationship_id=id('fiscal_relationship_id');}
  changes=[{kind,action:'upsert',record}];
 }
 if(!changes.length)throw Error('Nessuna modifica da verificare.');
 return {revision:inventory.revision,reason:v('reason'),changes};
}
const describe=(kind,r)=>{
 if(!r)return 'Nessun record';
 const rows=kind==='mapping'?[['Movimento',r.movement_id],['Deposito',lookup(inventory.deposits,r.deposit_id)],['Fonte',r.source]]:kind==='intermediary'?[['Nome',r.name],['Riferimento',r.reference??'Non indicato'],['Fonte',r.source]]:kind==='relationship'?[['Nome',r.name],['Intermediario',lookup(inventory.intermediaries,r.intermediary_id)],['Regime',regime(r.regime)],['Fonte',r.source]]:[['Identificativo',r.id??r.account_id],['Nome',r.name??lookup(inventory.accounts,r.account_id)],['Intermediario',lookup(inventory.intermediaries,r.intermediary_id)],['Rapporto fiscale',lookup(inventory.relationships,r.fiscal_relationship_id)],['Fonte',r.source]];
 return dl(rows);
};
function renderPreview(){
 const p=preview.result;
 view(title('Anteprima documentale')+block('Modifiche da confermare','<p>Le modifiche non sono ancora salvate. Verificare attentamente i valori prima e dopo.</p><div class="stage-diff">'+p.diff.map(d=>record((kinds[d.kind]??'Associazione movimento')+' #'+d.key,'<div class="stage-grid"><div><h3>Prima</h3>'+describe(d.kind,d.before)+'</div><div><h3>Dopo</h3>'+describe(d.kind,d.after)+'</div></div>')).join('')+'</div>')+
 block('Esito contabile',dl([['Posizioni',p.positions?.length??0],['Segnalazioni',p.issues?.length??0],['Custodia completa',p.complete?'Sì, secondo i dati registrati':'No']])+'<p>Il controllo non costituisce certificazione.</p>')+
 block('Conferma','<form id="stage-confirm" class="stage-form"><label class="stage-check"><input type="checkbox" required name="confirm">Confermo di aver verificato le fonti e le modifiche.</label><div class="actions"><button class="btn primary" type="submit">Salva nella copia v3</button>'+btn('Annulla','cancel')+'</div></form>'));
}
const moduleHelpers={E,date,money,number,status,valuationReason,lookup,dl,block,record,btn,title,empty,field,select,opts,view,get,post,app,inventory:()=>inventory,load:()=>load(),setLocked:v=>setLocked(v),isLocked:()=>locked,uncertain:()=>{uncertain=true;},current:()=>section};
const operational=window.PortfolioV3Operations(moduleHelpers),analysis=window.PortfolioV3Analysis(moduleHelpers),configuration=window.PortfolioV3Settings(moduleHelpers),events=window.PortfolioV3Events(moduleHelpers);
const moduleFor=s=>events.sections.includes(s)?events:configuration.sections.includes(s)?configuration:analysis.sections.includes(s)?analysis:operational;
const operations={sections:[...operational.sections,...analysis.sections,...configuration.sections,...events.sections],reset(){operational.reset();analysis.reset();configuration.reset();events.reset();},endpoint:s=>moduleFor(s).endpoint(s),render:(s,r)=>moduleFor(s).render(s,r),click:b=>moduleFor(section).click(b),change:e=>moduleFor(section).change(e),submit:f=>moduleFor(section).submit(f)};
const routeSection=()=>{const k=location.hash.replace(/^#\/?/,'');return ['custodia','qualita','dispositivi',...operations.sections].includes(k)?k:'home';};
async function load(){
 if(locked)return;
 const token=++generation;controller?.abort();controller=new AbortController();const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(60000)]);
 editor=null;preview=null;inventory=null;
 section=routeSection();operations.reset();setTab(section);
 view('<p class="skeleton" role="status">Caricamento…</p>');app.setAttribute('aria-busy','true');
 try{
  const s=await get('/status',signal),production=s.status==='production'&&s.productionReady===true&&s.capabilities?.hostedProduction===true&&!s.capabilities?.hostedPilot;
  if(s.schema!==3||!production&&(s.status!=='staging'||s.productionReady!==false||s.capabilities?.hostedProduction))throw Error('Archivio non verificato.');
  banner=localBanner;
  if(s.capabilities?.hostedPilot||production){const m=s.market??{status:'disabled'},states={disabled:'Aggiornamento disattivato',not_started:'Aggiornamento in preparazione',ok:'Ultimo ciclo eseguito; verificare copertura e qualità',partial:'Aggiornamento o sincronizzazione della cache incompleti',unavailable:'Aggiornamento non disponibile',busy:'Aggiornamento in corso'};const observed=m.publishedAt||m.at;const at=observed&&Number.isFinite(Date.parse(observed))?new Intl.DateTimeFormat('it-IT',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Rome'}).format(new Date(observed)):null;banner='<div class="stage-banner"><strong>'+(production?'Archivio operativo':'Collaudo remoto — solo dati sintetici')+'</strong><p>'+(production?'Salvataggi cifrati. Verificare sempre gli esiti delle registrazioni e la qualità dei dati.':'Non inserire dati reali. Salvataggi cifrati su archivio separato; nessun collegamento con Excel.')+'</p><p>Dati di mercato: '+E(m.busy?'Aggiornamento in corso':states[m.status]??'Da verificare')+(at?' · '+E(at):'')+'</p></div>';}
  const ac=s.archiveCapacity;
  if(ac&&['near_limit','exceeded'].includes(ac.status)&&Number.isSafeInteger(ac.bytes)&&Number.isSafeInteger(ac.limit)&&ac.limit>0){
   const f=n=>new Intl.NumberFormat('it-IT',{maximumFractionDigits:2}).format(n/1048576);
   banner+='<div class="stage-banner" role="status" data-archive-capacity="'+E(ac.status)+'"><strong>Capacità archivio '+(ac.status==='exceeded'?'superata':'in esaurimento')+'</strong><p>'+E(f(ac.bytes))+' / '+E(f(ac.limit))+' MiB. Verificare lo spazio disponibile prima di ulteriori registrazioni. Non cancellare lo storico per liberare spazio.</p></div>';
  }
  const fv=s.fiscalValidity;
  if(fv&&['expiring','expired','unsupported'].includes(fv.status)){const through=String(fv.through).split('-').reverse().join('/');banner+='<div class="stage-banner" role="status" data-fiscal-validity="'+E(fv.status)+'"><strong>'+(fv.status==='expiring'?'Verifica fiscale in scadenza':'Periodo fiscale non verificato')+'</strong><p>Regole validate fino al '+E(through)+'. '+(fv.status==='expiring'?'È necessario aggiornare la normativa prima del nuovo anno.':'Non utilizzare stime fiscali fuori dal periodo validato; consultare le evidenze effettive.')+'</p></div>';}
  if(section==='custodia'||section==='home'||operations.sections.includes(section)){const r=await get('/custody',signal);if(token!==generation)return;inventory=r;}
  const r=section==='dispositivi'?await get('/devices',signal):section==='home'?await get('/summary',signal):section==='qualita'?await get('/quality',signal):operations.sections.includes(section)?await get(operations.endpoint(section),signal):null;
  if(token!==generation)return;
  view(section==='dispositivi'?deviceView(r):section==='home'?home(r):section==='qualita'?quality(r):section==='custodia'?custody():operations.render(section,r));
  if(uncertain){PortfolioUI.notify('Verifica l’archivio: una conferma precedente non ha restituito un esito certo.','error');uncertain=false;}
 }catch(e){if(token===generation)view(title('Dati non disponibili')+'<p role="alert">'+E(e.message)+'</p><p>Nessun passaggio automatico al gestionale v2.</p>');}
 finally{if(token===generation)app.removeAttribute('aria-busy');}
}
function setLocked(v){locked=v;app.querySelectorAll('button,input,select,textarea').forEach(x=>{if(v){x.dataset.wasDisabled=x.disabled?'1':'0';x.disabled=true;}else if(Object.hasOwn(x.dataset,'wasDisabled')){x.disabled=x.dataset.wasDisabled==='1';delete x.dataset.wasDisabled;}});}
async function submit(form){
 if(locked)return;
 const confirming=form.id==='stage-confirm';let plan;
 try{if(confirming&&(!preview||!new FormData(form).has('confirm')))throw Error('Conferma esplicita obbligatoria.');plan=confirming?preview.plan:makePlan(form);}catch(e){PortfolioUI.notify(e.message,'error');return;}
 const token=generation;setLocked(true);app.setAttribute('aria-busy','true');
 try{
  if(confirming){
   const r=await post('/custody/commit',{plan,approval:preview.result.approval,confirm:true});
   if(!r.ok||r.status!=='staged')throw Error('Esito non verificabile.');
   preview=null;editor=null;PortfolioUI.notify('Modifiche salvate nella copia v3.');
   setLocked(false);await load();
  }else{
   const r=await post('/custody/preview',{plan});
   if(r.status!=='ready'||!r.approval||!Array.isArray(r.diff))throw Error('Anteprima non disponibile.');
   preview={plan,result:r};renderPreview();
  }
 }catch(e){
  if(confirming){uncertain=true;preview=null;editor=null;view(title('Conferma non verificata')+'<p role="alert">'+E(e.message)+'</p><p>Ricaricare l’archivio e verificare lo stato prima di ripetere una scrittura.</p>');}
  PortfolioUI.notify(e.message,'error');
 }finally{
  setLocked(false);app.removeAttribute('aria-busy');
  if(token===generation&&section!==routeSection())load();
 }
}
app.addEventListener('click',e=>{
 const b=e.target.closest('[data-stage-action]');if(!b||locked)return;
 const action=b.dataset.stageAction;
 if(action==='reload'||action==='cancel'){load();return;}
 if(section==='dispositivi'&&action==='device-invite'){deviceAction('invite');return;}
 if(operations.sections.includes(section)){operations.click(b);return;}
 if(!inventory||section!=='custodia')return;
 if(action==='mapping'){editor={kind:'mapping',id:Number(b.dataset.id)};renderEditor();return;}
 if(action==='new'||action==='edit'){
  const kind=b.dataset.kind;if(!Object.hasOwn(kinds,kind))return;
  const rows=({intermediary:inventory.intermediaries,relationship:inventory.relationships,deposit:inventory.deposits,account:inventory.accountLinks})[kind];
  const row=action==='edit'?rows.find(r=>(r.id??r.account_id)===Number(b.dataset.id)):null;
  if(action==='edit'&&!row)return;
  editor={kind,row};renderEditor();
 }
});
app.addEventListener('change',e=>{
 if(operations.sections.includes(section)){operations.change(e.target);return;}
 if(e.target.name!=='intermediary_id'||!editor||locked)return;
 const select=app.querySelector('select[name=fiscal_relationship_id]');if(!select)return;
 select.replaceChildren(new Option('Non documentato',''),...relationOptions(Number(e.target.value)).map(([k,t])=>new Option(t,k)));
 select.dispatchEvent(new Event('change',{bubbles:true}));
});
app.addEventListener('submit',e=>{if(section==='dispositivi'&&e.target.hasAttribute('data-device-revoke')){e.preventDefault();deviceAction('revoke',e.target);return;}if(operations.sections.includes(section)){e.preventDefault();operations.submit(e.target);return;}if(['stage-editor','stage-confirm'].includes(e.target.id)){e.preventDefault();submit(e.target);}});
window.addEventListener('hashchange',()=>{if(!locked)load();});
window.addEventListener('pagehide',()=>{controller?.abort();inventory=null;editor=null;preview=null;operations.reset();app.replaceChildren();});
window.addEventListener('pageshow',e=>{if(e.persisted)load();});
load();
})();
