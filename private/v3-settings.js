'use strict';
// Versioned management policies and bounded file exchange, staging only.
window.PortfolioV3Settings=H=>{
 const {E,date,money,number,status,lookup,dl,block,record,btn,title,empty,field,select,view,get,post,app}=H;
 const endpoints={impostazioni:'/settings',scambio:'/exchange'},sections=Object.keys(endpoints);
 let data=null,mode=null,approval=null;
 const inv=()=>H.inventory(),dv=v=>v==null?'':String(v).replace('.',',');
 const nf=(l,k,v,req=false)=>field(l,k,dv(v),req,'inputmode="decimal" maxlength="35"');
 const df=(l,k,v)=>field(l,k,v??'',true,'data-picker="date"');
 const tf=(l,k,v='',req=true)=>field(l,k,v??'',req,'maxlength="500"');
 const check=label=>'<label class="stage-check"><input name="confirm" type="checkbox" required>'+E(label)+'</label>';
 const docs=()=>tf('Fonte documentale','source')+tf('Motivazione','reason');
 const form=(body,label,id)=>'<form id="'+id+'" class="stage-form"><div class="stage-fields">'+body+'</div><div class="actions"><button type="submit" class="btn primary">'+E(label)+'</button>'+btn('Annulla','cancel')+'</div></form>';
 const edit=(k,l)=>btn(l,'settings-edit','data-kind="'+k+'"');
 const pctx=k=>data.settings[k];
 const percent=v=>v==null?'Non disponibile':new Intl.NumberFormat('it-IT',{style:'percent',maximumFractionDigits:4}).format(Number(v));
 function reset(){data=null;mode=null;approval=null;}
 function render(s,r){data=r;mode=null;approval=null;return s==='impostazioni'?settings():exchange();}
 function policyRows(k,p){
  if(!p)return empty('Nessuna versione attiva.');
  const policy=p.policy;
  return dl([['Decorrenza',date(p.valid_from)],['Fine validità esclusa',p.valid_to?date(p.valid_to):'Non definita'],['Fonte',p.source]])+
   (k==='allocation'?dl([['Perimetro',policy.basis==='portfolio'?'Patrimonio completo':'Soli titoli'],...policy.weights.map(x=>[data.classes.find(c=>c.key===x.key)?.name??x.key,percent(x.weight)]),...(policy.basis==='portfolio'?[['Liquidità',percent(policy.cashWeight)]]:[])]):dl([['Acquisto',money(policy.buy)],['Vendita',money(policy.sell)],...policy.overrides.flatMap(x=>{const i=data.instruments.find(i=>i.id===x.id);return [[(i?.ticker??'#'+x.id)+' · acquisto',money(x.buy)],[(i?.ticker??'#'+x.id)+' · vendita',money(x.sell)]];})]));
 }
 function settings(){
  return title('Impostazioni')+'<p class="muted">Situazione al '+E(date(data.asOf))+'</p>'+
   Object.entries({allocation:'Allocazione obiettivo',commission:'Commissioni ipotizzate'}).map(([k,l])=>block(l,edit(k,'Nuova versione')+policyRows(k,pctx(k).active)+'<details><summary>Versioni documentate ('+pctx(k).versions.length+')</summary>'+pctx(k).versions.map(v=>record('Dal '+date(v.valid_from),policyRows(k,v))).join('')+'</details>')).join('')+
   block('Parametri importati (sola lettura)',data.imported.map(r=>record(r.key,dl([['Valido dal',date(r.valid_from)],['Valido fino al',date(r.valid_to)],['Valore originale',r.value],['Fonte',r.source]]))).join('')||empty('Nessun parametro importato.'))+
   block('Regole fiscali (sola lettura)',data.fiscal.map(r=>record(r.rule_type+' · '+r.subject,dl([['Aliquota',percent(r.rate)],['Dal',date(r.valid_from)],['Al',date(r.valid_to)],['Fonte',r.source]]))).join('')||empty('Nessuna regola archiviata.'))+
   block('Copertura fonti mercato',data.market.map(r=>record(r.kind+' · '+r.source,dl([['Stato',status(r.quality)],['Osservazioni',r.count],['Dal',date(r.first)],['Al',date(r.last)],['Ultimo aggiornamento',date(r.fetchedAt)]]))).join('')||empty('Nessuna osservazione.'))+
   block('Tema e limiti',select('Tema','stage-theme',[['auto','Automatico'],['light','Chiaro'],['dark','Scuro']],document.documentElement.dataset.themeChoice??'auto')+'<p>Le preferenze visive non contengono dati finanziari. Persistenza remota, backup e ripristino non ancora attivati. Le commissioni configurate sono ipotesi, non costi effettivi.</p>');
 }
 function editor(){
  const p=pctx(mode).latest,policy=p?.policy??{},from=p?.valid_from>data.asOf?p.valid_from:data.asOf;
  let fields=df('Decorrenza (non retroattiva)','validFrom',from);
  if(mode==='allocation'){
   fields+=select('Perimetro','basis',[['securities','Soli titoli'],['portfolio','Patrimonio completo']],policy.basis??'securities')+
    '<p class="stage-record">Indicare le quote come frazioni: 0,60 = 60%. La somma deve essere esattamente 1. Nessun peso viene inferito da Excel.</p>'+
    data.classes.map((c,j)=>nf('Peso · '+c.name,'weight_'+j,policy.weights?.find(x=>x.key===c.key)?.weight,true)).join('')+
    '<div id="stage-cash-weight" '+(policy.basis==='portfolio'?'':'hidden')+'>'+nf('Peso liquidità','cashWeight',policy.cashWeight)+'</div>';
  }else{
   fields+=nf('Commissione acquisto EUR','buy',policy.buy)+nf('Commissione vendita EUR','sell',policy.sell)+
    '<div class="stage-record"><h3>Eccezioni per strumento</h3><p>Campo vuoto: nessuna eccezione specifica.</p>'+data.instruments.map((i,j)=>{const p=policy.overrides?.find(x=>x.id===i.id);return record(i.ticker,nf('Acquisto EUR','buy_'+j,p?.buy)+nf('Vendita EUR','sell_'+j,p?.sell));}).join('')+'</div>';
  }
  view(title(mode==='allocation'?'Versione obiettivi':'Versione commissioni')+block('Dati da confermare',form(fields+docs()+check('Confermo i parametri e la loro decorrenza.'),'Salva nella copia v3','stage-settings-form')));
 }
 function exchange(){
  const reports=[['template','Modello CSV'],['template-xlsx','Modello XLSX'],['movements','Registro movimenti CSV'],['positions','Posizioni CSV'],['fiscal','Fiscalità CSV'],['custody','Custodia CSV'],['settings','Impostazioni CSV']];
  return title('Import/export')+block('Modelli ed esportazioni',reports.map(([k,l])=>'<p><a class="btn" href="/api/v3/exchange/export/'+k+'" download>'+E(l)+'</a></p>').join('')+'<p>I report non sono backup integrali né lotti reimportabili.</p>')+
   block('Importazione incrementale','<p>CSV con punto e virgola oppure XLSX testuale. Massimo '+E(data.maxRows)+' righe e '+E(Math.floor(data.limit/1024))+' KiB. Date gg/mm/aaaa, decimali con virgola, deposito e fonte espliciti. I movimenti di sola cassa si registrano in Liquidità.</p>'+form('<label>File CSV o XLSX<input name="file" type="file" accept=".csv,.xlsx" required></label>'+tf('Motivazione documentale','reason'),'Verifica lotto','stage-exchange-form')+'<details><summary>Intestazioni richieste</summary><p class="stage-muted">'+E(data.columns.join(' · '))+'</p></details>')+
   block('Riferimenti per compilazione',data.deposits.map(d=>record(d.name,dl([['ID deposito',d.id],['Intermediario',lookup(inv().intermediaries,d.intermediary_id)]]))).join('')+data.accounts.map(a=>record(a.name,dl([['ID conto',a.id]]))).join('')+data.instruments.map(i=>record(i.ticker+' · '+i.name,dl([['ID strumento',i.id]]))).join(''))+
   block('Ultimi lotti',data.batches.map(b=>record(date(b.time),dl([['Righe',b.count],['SHA-256',b.sha]]))).join('')||empty('Nessun lotto importato.'));
 }
 function previewView(p){
  view(title('Anteprima importazione')+block('Esito',dl([['Stato',p.status==='ready'?'Pronto':'Bloccato'],['Righe',p.count],['SHA-256',p.sha]])+(p.errors??[]).map(e=>record(e.row?'Riga '+e.row:'Lotto','<p>'+E(e.message)+'</p>')).join('')+(p.items??[]).map(x=>record('Riga '+x.row+' · '+x.movement.operation,dl([['Data',date(x.movement.operation_date)],['Strumento',inv().instruments.find(i=>i.id===x.movement.instrument_id)?.ticker],['Deposito',lookup(inv().deposits,x.mapping.deposit_id)],['Quantità',number(x.movement.quantity)],['Prezzo',number(x.movement.price)],['Fonte',x.mapping.source]]))).join('')+'<p>Nessun movimento è stato salvato.</p>')+
  (p.status==='ready'?block('Conferma',form(check('Confermo il lotto e le fonti documentali.'),'Importa nella copia v3','stage-exchange-confirm')):block('Correzione',btn('Torna alla selezione','cancel'))));
 }
 function click(b){if(b.dataset.stageAction!=='settings-edit')return;mode=b.dataset.kind;if(['allocation','commission'].includes(mode))editor();}
 function change(el){
  if(el.name==='basis'){const node=app.querySelector('#stage-cash-weight');if(node)node.hidden=el.value!=='portfolio';}
  if(el.name==='stage-theme')try{PortfolioTheme.set(el.value);}catch{PortfolioUI.notify('Preferenza tema non salvata.','error');}
 }
 function settingPayload(f){
  const d=new FormData(f),v=k=>String(d.get(k)??'').trim(),n=k=>{const x=v(k);if(!x)return null;if(!/^\d{1,15}(?:,\d{1,18})?$/.test(x))throw Error(k+': usare il formato italiano senza separatori delle migliaia.');return x.replace(',','.');};
  const validFrom=PortfolioControls.isoDate(v('validFrom'));if(!validFrom||!d.has('confirm'))throw Error('Decorrenza valida e conferma obbligatorie.');
  const policy=mode==='allocation'?{basis:v('basis'),weights:data.classes.map((c,j)=>({key:c.key,weight:n('weight_'+j)})),cashWeight:v('basis')==='portfolio'?n('cashWeight'):null}:{buy:n('buy'),sell:n('sell'),overrides:data.instruments.map((i,j)=>({id:i.id,buy:n('buy_'+j),sell:n('sell_'+j)})).filter(x=>x.buy!=null||x.sell!=null)};
  return {plan:{action:mode,revision:pctx(mode).latest?.revision??null,validFrom,policy,source:v('source'),reason:v('reason')},confirm:true};
 }
 async function filePayload(f){
  const d=new FormData(f),file=d.get('file'),reason=String(d.get('reason')??'').trim();if(!(file instanceof File)||!file.size||file.size>data.limit||!reason)throw Error('File o motivazione non validi.');
  const format=file.name.toLowerCase().endsWith('.csv')?'csv':file.name.toLowerCase().endsWith('.xlsx')?'xlsx':null;if(!format)throw Error('Formato non supportato.');
  const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let j=0;j<bytes.length;j+=8192)binary+=String.fromCharCode(...bytes.subarray(j,j+8192));return {format,data:btoa(binary),reason};
 }
 async function submit(f){
  if(H.isLocked()||!['stage-settings-form','stage-exchange-form','stage-exchange-confirm'].includes(f.id))return;
  const settings=f.id==='stage-settings-form',confirming=f.id==='stage-exchange-confirm',write=settings||confirming;let p,pendingFile;
  try{if(settings)p=settingPayload(f);else if(confirming){if(!approval||!new FormData(f).has('confirm'))throw Error('Conferma obbligatoria.');p={...approval.payload,approval:approval.digest,confirm:true};}else pendingFile=filePayload(f);}catch(e){PortfolioUI.notify(e.message,'error');return;}
  H.setLocked(true);app.setAttribute('aria-busy','true');
  try{
   if(settings||confirming){const r=await post(settings?'/settings':'/exchange/commit',p);if(!r.ok)throw Error('Esito non verificabile.');approval=null;PortfolioUI.notify(settings?'Impostazioni salvate nella copia v3.':'Lotto importato nella copia v3.');H.setLocked(false);await H.load();}
   else{
    // FormData must be read before disabling its successful controls.
    // The calling form was captured below at the start of submit.
    p=await pendingFile;
    const r=await post('/exchange/preview',p);if(!['ready','blocked'].includes(r.status))throw Error('Anteprima non disponibile.');
    approval=r.status==='ready'?{payload:p,digest:r.approval}:null;previewView(r);
   }
  }catch(e){if(write){approval=null;H.uncertain();view(title('Conferma non verificata')+'<p role="alert">'+E(e.message)+'</p><p>Ricaricare e verificare il registro prima di ripetere una scrittura.</p>');}PortfolioUI.notify(e.message,'error');}
  finally{H.setLocked(false);app.removeAttribute('aria-busy');if((location.hash.replace(/^#\/?/,'')||'home')!==H.current())H.load();}
 }
 return {sections,endpoint:s=>endpoints[s],reset,render,click,change,submit};
};
