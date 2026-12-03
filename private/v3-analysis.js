'use strict';
// Analysis views use server-authoritative amounts; display-only chart geometry.
window.PortfolioV3Analysis=H=>{
 const {E,date,money,number,status,valuationReason,lookup,dl,block,record,btn,title,empty,field,select,opts,view,get,post,app}=H;
 const endpoints={fisco:'/fiscal',calendario:'/calendar',storico:'/portfolio-history'},sections=Object.keys(endpoints);
 let data=null,mode=null,editing=null,page=0;
 const inv=()=>H.inventory(),instrument=id=>inv().instruments.find(x=>x.id===id)?.ticker??'Non documentato';
 const deposit=id=>lookup(inv().deposits,id),relationship=id=>lookup(inv().relationships,id);
 const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const dv=v=>v==null?'':String(v).replace('.',',');
 const num=(v,k)=>{if(!v)return null;if(!/^-?\d{1,15}(?:,\d{1,18})?$/.test(v))throw Error(k+': usare il formato italiano senza separatori delle migliaia.');return v.replace(',','.');};
 const civil=(v,k)=>{const a=PortfolioControls.isoDate(v);if(!a)throw Error(k+': data non valida.');return a;};
 const df=(l,k,v,req=true)=>field(l,k,v??'',req,'data-picker="date"');
 const nf=(l,k,v,req=false)=>field(l,k,dv(v),req,'inputmode="decimal" maxlength="35"');
 const tf=(l,k,v='',req=true)=>field(l,k,v??'',req,'maxlength="500"');
 const check=(l,k='confirm')=>'<label class="stage-check"><input name="'+E(k)+'" type="checkbox" required>'+E(l)+'</label>';
 const docs=(v={})=>tf('Fonte documentale','source',v?.source)+tf('Motivazione','reason','');
 const confirm=()=>check('Confermo di aver verificato i dati e i documenti.');
 const form=(body,label='Salva nella copia v3',id='stage-analysis-form')=>'<form id="'+id+'" class="stage-form"><div class="stage-fields">'+body+'</div><div class="actions"><button type="submit" class="btn primary">'+E(label)+'</button>'+btn('Annulla','cancel')+'</div></form>';
 const add=(k,l,id=null)=>btn(l,'analysis-edit','data-kind="'+k+'"'+(id==null?'':' data-id="'+id+'"'));
 const options=(label,key,values,v=null,req=true)=>select(label,key,values,v,req);
 const labelStatus=s=>({documented:'Documentato',missing:'Non documentato',stale:'Da riconfermare',outside_period:'Fuori periodo',unsupported:'Non supportato',received:'Ricevuto',in_transit:'In transito',pending:'In attesa',reconcile:'Da riconciliare',recorded:'Registrato',pending_settlement:'Regolamento pendente',unconfirmed_date:'Data valuta ignota',contractual:'Contrattuale',estimated:'Indicativo',linked:'Collegato',date_conflict:'Data discordante',past_due:'Data trascorsa',not_held:'Non detenuto',unallocated:'Non attribuito'})[s]??status(s);
 const rate=v=>v==null?'Non disponibile':new Intl.NumberFormat('it-IT',{style:'percent',maximumFractionDigits:2}).format(Number(v));
 function reset(){data=null;mode=null;editing=null;page=0;}
 function render(s,r){data=r;mode=null;editing=null;return s==='fisco'?fiscal():s==='calendario'?calendar():history();}
 function paginated(rows,renderer){const size=40,n=Math.max(1,Math.ceil(rows.length/size));page=Math.min(page,n-1);return rows.slice(page*size,(page+1)*size).map(renderer).join('')+(n>1?'<div class="stage-pagination">'+(page?btn('Precedente','analysis-page','data-id="'+(page-1)+'"'):'')+'<span>Pagina '+(page+1)+' di '+n+'</span>'+(page<n-1?btn('Successiva','analysis-page','data-id="'+(page+1)+'"'):'')+'</div>':'');}
 const lossRows=rows=>rows==null?empty('Residuo non determinabile.'):rows.length?rows.map(l=>dl([['Annualità',l.year],['Scadenza','31/12/'+(l.expires??l.year+4)],['Residuo normalizzato',money(l.remaining)]])).join(''):empty('Nessuna minusvalenza residua registrata.');
 function fiscal(){
  return title('Fiscalità')+'<p class="muted">Situazione al '+E(date(data.asOf))+' · calcolo supportato fino al 31/12/2026.</p>'+
  block('Rapporti fiscali',data.certificates.map(c=>record(c.name,dl([['Intermediario',lookup(inv().intermediaries,c.intermediaryId)],['Regime',c.regime],['Stato',labelStatus(c.status)],['Saldo documentato al',date(c.certificate?.asOf)]])+lossRows(c.losses)+(c.regime==='amministrato'&&!data.transfers.some(t=>t.from===c.relationshipId||t.to===c.relationshipId)?add('scope','Documenta saldo',c.relationshipId):''))).join('')||empty('Nessun rapporto fiscale.'))+
  block('Trasferimenti minusvalenze',add('transfer','Registra trasferimento')+'<p>Solo chiusure e ricezioni integrali documentate. Le annualità non vengono rinnovate.</p>'+data.transfers.map(t=>record(relationship(t.from)+' → '+relationship(t.to),dl([['Chiusura',date(t.closedOn)],['Ricezione',date(t.receivedOn)],['Stato',labelStatus(t.status)]])+lossRows(t.losses)+(t.status==='blocked'?add('transfer','Riconferma documenti',t.id):''))).join(''))+
  block('Riepiloghi annuali (somme parziali documentate)',data.annual.map(y=>record(y.year,dl([['Imposte registrate',y.actualCount?money(y.actual):'Non disponibile'],['Movimenti con imposta registrata',y.actualCount+' / '+y.count],['Imposte calcolate',y.estimatedCount?money(y.estimated):'Non disponibile'],['Movimenti con imposta calcolata',y.estimatedCount+' / '+y.count],['In attesa',y.pendingCount],['Da riconciliare',y.reconcileCount]]))).join('')||empty('Nessun evento fiscale nel periodo verificato.'))+
  block('Basi fiscali separate documentate',(data.fiscalPositions??[]).map(p=>record(instrument(p.instrumentId)+' · '+deposit(p.depositId),dl([['Quantità residua',number(p.quantity)],['Costo fiscale residuo',money(p.cost)],['Documento',p.documentRef],['Trasferimento',p.transferId]]))).join('')||empty('Nessuna posizione con base fiscale separata.'))+
  block('Evidenze dei movimenti',paginated(data.rows,r=>record(date(r.fiscalDate)+' · '+r.operation+' · '+instrument(r.instrumentId),dl([['Deposito',deposit(r.depositId)],['Rapporto',relationship(r.relationshipId)],['Imposta registrata',money(r.actual)],['Imposta calcolata',money(r.estimated)],['Minusvalenze usate',money(r.used)],['Minusvalenze generate',money(r.created)],['Evidenza',labelStatus(r.evidenceStatus)],['Stato',r.deferred?'Fuori periodo':labelStatus(r.status)],...(r.fiscalDisposal?[['Costo economico ceduto',money(r.fiscalDisposal.economicCost)],['Costo fiscale ceduto',money(r.fiscalDisposal.removedFiscalCost)],['Risultato economico',money(r.fiscalDisposal.economicResult)],['Imponibile da riconciliare',money(r.fiscalDisposal.expectedOther)]]:[])])+(r.reason?'<p>'+E(r.reason)+'</p>':'')+(r.instrumentId!=null&&data.certificates.some(c=>c.relationshipId===r.relationshipId&&c.regime==='amministrato')&&!r.deferred&&!['Frazionamento','Commissione/Spesa','Imposta di bollo','Trasferimento titoli uscita','Trasferimento titoli entrata','Concambio titoli uscita','Concambio titoli entrata','Scissione costo uscita','Scissione titoli entrata','Rimborso parziale capitale','Assegnazione diritti costo uscita','Assegnazione diritti entrata','Esercizio diritti uscita','Esercizio azioni entrata','Vendita diritti','Scadenza diritti','Frazionamento con liquidazione frazione','Concambio con conguaglio uscita','Concambio con conguaglio entrata'].includes(r.operation)?add('evidence','Documenta evidenza',r.movementId):'')))||empty('Nessun movimento fiscale.'));
 }
 function lossInputs(rows){return '<div class="stage-record"><h3>Minusvalenze normalizzate al 26%</h3><p>Compilare al massimo cinque annualità. Lasciare entrambe le celle vuote per annualità assenti. Nessuna riga significa saldo zero esplicitamente documentato.</p><div class="stage-fields">'+Array.from({length:5},(_,i)=>tf('Anno origine','year_'+i,rows?.[i]?.year,false)+nf('Residuo EUR','loss_'+i,rows?.[i]?.remaining)).join('')+'</div></div>';}
 function editor(){
  let body='',label='';
  if(mode==='scope'){
   const c=editing;label='Saldo documentato · '+c.name;
   body=df('Data di chiusura del saldo','asOf',c.certificate?.asOf)+lossInputs(c.certificate?.losses)+docs(c.certificate)+confirm();
  }else if(mode==='evidence'){
   const r=editing,e=r.evidence??{},b=e.bases??{};label='Evidenza fiscale · '+instrument(r.instrumentId);
   body=dl([['Movimento',r.movementId],['Operazione',r.operation],['Rapporto',relationship(r.relationshipId)],['Imposta effettiva già registrata',money(r.actual)],...(r.fiscalDisposal?[['Costo fiscale ceduto',money(r.fiscalDisposal.removedFiscalCost)],['Imponibile da riconciliare',money(r.fiscalDisposal.expectedOther)],['Documento base',r.fiscalDisposal.source]]:[])])+df('Data fiscale documentata','date',e.date??r.fiscalDate)+tf('Ordine fiscale documentato','sequence',e.sequence??'')+options('Tipologia','kind',[['equity','Azione'],['fund','OICR'],['etc','ETC'],['bond','Obbligazione'],['derivative','Derivato / certificato']],e.kind)+options('Trattamento','treatment',[['ordinary','Ordinario'],['public','Titoli di Stato'],['fund','OICR']],e.treatment)+nf('Base reddito di capitale','capital',b.capital)+nf('Base reddito diverso (con segno)','other',b.other)+nf('Conguaglio (con segno)','adjustment',b.adjustment)+nf('Quota white list (frazione)','whiteListShare',e.whiteListShare)+docs(e)+confirm();
  }else if(mode==='transfer'){
   const t=editing??{},eligible=data.certificates.filter(c=>c.regime==='amministrato').map(c=>[c.relationshipId,c.name]);label=editing?'Riconferma trasferimento':'Nuovo trasferimento documentato';
   body=options('Rapporto di provenienza','from',eligible,t.from)+options('Rapporto destinatario','to',eligible,t.to)+df('Data chiusura','closedOn',t.closedOn)+df('Data ricezione','receivedOn',t.receivedOn)+lossInputs(t.losses)+tf('Riferimento certificazione','certificateRef',t.certificateRef)+tf('Riferimento chiusura','closureRef',t.closureRef)+tf('Riferimento ricezione','receiptRef',t.receiptRef)+tf('Motivazione','reason')+check('Confermo che gli intestatari sono i medesimi','sameHolders')+confirm();
  }else if(mode==='announcement'){
   const a=editing?.announcement,e=editing?.evidence;label=e?'Rettifica annuncio':'Nuovo annuncio';
   body=options('Strumento','instrumentId',inv().instruments.map(i=>[i.id,i.ticker+' · '+i.name]),a?.instrumentId)+df('Data prevista','date',a?.date)+options('Tipo evento','type',data.types.map(x=>[x,x]),a?.type)+tf('Fonte o note','notes',e?.notes)+tf('Motivazione','reason')+confirm();
  }
  view(title(label)+block('Dati documentali',form(body)));
 }
 function calendar(){
  const t=data.totals;
  return title('Calendario finanziario')+block('Periodo',form(df('Dal','from',data.from)+df('Al','to',data.to),'Applica periodo','stage-analysis-filter'))+
  block('Riepilogo',dl([['Incassi lordi registrati',money(t.recordedGross)],['Incassi netti effettivi',money(t.recordedNet)],['Previsioni lorde',money(t.forecastGross)],['Previsioni parziali note',money(t.forecastPartial)],['Copertura previsioni',t.forecastKnown+' / '+t.forecastCount],['Incassi non confermati',t.unconfirmedCount]])+'<p>Le previsioni non sono accrediti e non certificano il diritto ai proventi.</p>')+
  block('Incassi registrati',data.actual.map(x=>record(date(x.date)+' · '+x.type+' · '+instrument(x.instrumentId),dl([['Deposito',deposit(x.depositId)],['Lordo',money(x.gross)],['Netto effettivo',money(x.net)],['Stato',labelStatus(x.status)]]))).join('')||empty('Nessun incasso nel periodo.'))+
  block('Previsioni per deposito',paginated(data.forecasts,x=>record(date(x.date)+' · '+x.type+' · '+instrument(x.instrumentId),dl([['Deposito',deposit(x.depositId)],['Lordo previsto',money(x.gross)],['Stato',labelStatus(x.status)],['Condizionale',x.conditional?'Sì':'No']])+(x.reason?'<p>'+E(x.reason)+'</p>':'')))||empty('Nessuna previsione nel periodo.'))+
  block('Annunci per strumento',add('announcement','Nuovo annuncio')+data.announcements.map(a=>record(date(a.date)+' · '+a.type+' · '+instrument(a.instrumentId),dl([['Stato',labelStatus(a.status)],['Previsioni collegate',a.forecastKeys.length]])+a.evidence.map(e=>'<div class="stage-record">'+dl([['Fonte',e.source],['Note',e.notes??'—'],['Tasso originale',e.rawRate==null?'Non disponibile':number(e.rawRate)]])+(e.manual?add('announcement','Rettifica',e.id):'')+'</div>').join(''))).join(''))+
  (data.warnings.length?block('Avvisi','<ul class="stage-list">'+data.warnings.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>'):'');
 }
 function chart(points){
  const values=points.map(p=>p.value==null?null:Number(p.value)),finite=values.filter(x=>x!=null&&Number.isFinite(x));if(!finite.length)return empty('Nessuna valorizzazione disponibile nel periodo.');
  const min=Math.min(...finite),max=Math.max(...finite),span=max-min||Math.max(1,Math.abs(max)*.01),x=i=>28+i*294/Math.max(1,points.length-1),y=v=>132-110*(v-min)/span;
  let path='',dots='',previous=false;
  values.forEach((v,i)=>{if(v==null||!Number.isFinite(v)){previous=false;return;}const px=x(i).toFixed(2),py=y(v).toFixed(2);path+=(previous?' L':' M')+px+' '+py;dots+='<circle class="stage-dot" cx="'+px+'" cy="'+py+'" r="2.5"/>';previous=true;});
  return '<svg class="stage-chart" viewBox="0 0 350 165" role="img" aria-label="Valori patrimoniali; interruzioni indicano dati mancanti"><path class="stage-axis" d="M28 12 V132 H322" fill="none"/><path class="stage-line" d="'+path+'"/>'+dots+'<text x="28" y="12">'+E(money(String(max)))+'</text><text x="28" y="149">'+E(date(points[0].date))+'</text><text x="322" y="149" text-anchor="end">'+E(date(points.at(-1).date))+'</text></svg><p class="muted">Le lacune interrompono la linea. Valori min/max: '+E(money(String(min)))+' / '+E(money(String(max)))+'.</p>';
 }
 function history(){
  return title('Storico e rendimenti')+block('Perimetro e periodo',form(options('Perimetro','scope',data.choices.map(o=>[o.key,o.name]),data.scope)+df('Dal','from',data.from)+df('Al','to',data.to)+options('Frequenza','frequency',[['daily','Giornaliera'],['weekly','Settimanale'],['monthly','Mensile']],data.frequency)+options('Riferimento (prezzo unitario, non total return)','reference',data.refOptions.map(x=>[x.id,x.name]),data.reference,false),'Applica periodo','stage-analysis-filter'))+
  block('Andamento',dl([['Copertura',data.coverage.known+' / '+data.coverage.total],['Valore iniziale',money(data.points[0]?.value)],['Valore finale',money(data.points.at(-1)?.value)]])+chart(data.points)+'<p>'+E(data.basis)+'</p>')+
  block('Rendimenti',Object.entries({net:'Netto effettivo',estimated:'Netto stimato',gross:'Lordo'}).map(([k,l])=>{const p=data.performance?.[k];return record(l,dl([['Risultato economico',money(p?.profit)],['XIRR annualizzato',rate(p?.xirr?.value)],['Stato XIRR',labelStatus(p?.xirr?.status)],['TWR del periodo',rate(p?.twr?.value)],['Stato TWR',labelStatus(p?.twr?.status)]])+((p?.warnings?.length||p?.xirr?.value==null||p?.twr?.value==null)?'<p class="muted">Verificare basi, flussi e checkpoint documentati; risultato non certificato.</p>':''));}).join(''))+
  block('Flussi',dl([['Flussi considerati',data.flows.count],['Apporti netti esterni',money(data.flows.externalNet)],['Investito',money(data.flows.invested)],['Incassi lordi',money(data.flows.received)]]))+
  block('Valori alla chiusura',paginated(data.points,p=>record(date(p.date),dl([['Valore',money(p.value)],['Titoli',money(p.securities)],['Cassa',money(p.cash)],['Prezzo riferimento',money(p.referenceValue)],['Stato',labelStatus(p.status)]])+((p.missing??[]).length?'<details><summary>Motivi delle valorizzazioni mancanti ('+E(p.missing.length)+')</summary><ul class="stage-list">'+p.missing.map(m=>'<li>'+E((m.ticker??('Strumento '+m.id))+(m.depositId==null?'':' · '+deposit(m.depositId))+': '+valuationReason(m.reason))+'</li>').join('')+'</ul></details>':''))))+
  block('Posizioni chiuse per deposito',data.closed.map(p=>record(p.ticker+' · '+deposit(p.depositId),dl([['Prima operazione',date(p.first)],['Ultima operazione',date(p.last)],['Investito',money(p.invested)],['Risultato realizzato',money(p.realized)],['Netto',money(p.net)]]))).join('')||empty('Nessuna posizione chiusa.'))+
  block('Archivio storico importato da Excel','<p class="muted">Dati originali non ricalcolati, non attribuiti al deposito o allo strumento selezionato. Non inclusi nei rendimenti ricostruiti e non certificati dagli estratti.</p>'+
   '<details data-legacy-history="closed"><summary>Posizioni archiviate fino alla data finale ('+E(data.archived.length)+')</summary>'+(data.archived.map(p=>record(p.name,dl([['ISIN',p.isin??'Non disponibile'],['Apertura',date(p.opening_date)],['Chiusura',date(p.closing_date)],['Investito',money(p.invested)],['Incassato alla chiusura',money(p.proceeds)],['Risultato netto storico',money(p.net_result)],['Rendimento totale storico',rate(p.total_return)],['TIR storico',rate(p.irr)]]))).join('')||empty('Nessuna posizione archiviata.'))+'</details>'+
   '<details data-legacy-history="observed"><summary>Fotografie patrimoniali nel periodo ('+E(data.observed.length)+')</summary>'+(data.observed.map(p=>record(date(p.as_of_date),dl([['Valore titoli',money(p.securities_value)],['Liquidità',money(p.cash_value)],['Fonte',p.source],['Note',p.notes??'—']]))).join('')||empty('Nessuna fotografia nel periodo.'))+'</details>')+
  block('Limiti e dati storici separati','<p>Le osservazioni patrimoniali e le posizioni archiviate non confermano i valori ricostruiti.</p>'+(data.issues.length?'<ul class="stage-list">'+data.issues.map(x=>'<li>'+E(x)+'</li>').join('')+'</ul>':''));
 }
 function click(b){
  if(b.dataset.stageAction==='analysis-page'){page=Number(b.dataset.id);view(render(H.current(),data));return;}
  if(b.dataset.stageAction!=='analysis-edit')return;
  mode=b.dataset.kind;const id=Number(b.dataset.id);editing=null;
  if(mode==='scope')editing=data.certificates.find(c=>c.relationshipId===id);
  else if(mode==='evidence')editing=data.rows.find(r=>r.movementId===id);
  else if(mode==='transfer')editing=data.transfers.find(t=>t.id===id)??null;
  else if(mode==='announcement')for(const a of data.announcements){const e=a.evidence.find(x=>x.id===id&&x.manual);if(e){editing={announcement:a,evidence:e};break;}}
  if(['scope','evidence'].includes(mode)&&!editing)return;editor();
 }
 function payload(form){
  const d=new FormData(form),v=k=>String(d.get(k)??'').trim(),n=k=>num(v(k),k),day=k=>civil(v(k),k),id=k=>{if(!/^\d+$/.test(v(k)))throw Error(k+': valore intero obbligatorio.');return Number(v(k));};
  function losses(){const out=[];for(let i=0;i<5;i++){if(!v('year_'+i)&&!v('loss_'+i))continue;const y=id('year_'+i),remaining=n('loss_'+i);if(remaining==null)throw Error('Residuo obbligatorio per l’annualità indicata.');out.push({year:y,remaining});}return out;}
  if(!d.has('confirm'))throw Error('Conferma documentale obbligatoria.');
  const base={reason:v('reason'),confirm:true};
  if(mode==='scope')return {...base,action:'scope',id:editing.relationshipId,relationshipFingerprint:editing.relationshipFingerprint,snapshotFingerprint:editing.snapshotFingerprint,revision:editing.certificate?.revision??null,asOf:day('asOf'),losses:losses(),source:v('source')};
  if(mode==='evidence')return {...base,action:'evidence',id:editing.movementId,movementFingerprint:editing.movementFingerprint,revision:editing.evidence?.revision??null,date:day('date'),sequence:id('sequence'),kind:v('kind'),treatment:v('treatment'),capital:n('capital'),other:n('other'),adjustment:n('adjustment'),whiteListShare:n('whiteListShare'),source:v('source')};
  if(mode==='transfer')return {...base,fingerprint:data.transferFingerprint,from:id('from'),to:id('to'),closedOn:day('closedOn'),receivedOn:day('receivedOn'),losses:losses(),certificateRef:v('certificateRef'),receiptRef:v('receiptRef'),closureRef:v('closureRef'),sameHolders:d.has('sameHolders'),...(editing?{transferId:editing.id,revision:editing.revision}:{})};
  return {...base,instrumentId:id('instrumentId'),date:day('date'),type:v('type'),notes:v('notes'),...(editing?{id:editing.evidence.id,revision:editing.evidence.revision}:{})};
 }
 async function submit(f){
  if(H.isLocked()||!['stage-analysis-form','stage-analysis-filter'].includes(f.id))return;
  const filter=f.id==='stage-analysis-filter',current=H.current();let p,url;
  try{
   if(filter){const d=new FormData(f),q=new URLSearchParams();for(const k of ['from','to'])q.set(k,civil(String(d.get(k)??''),k));if(current==='storico')for(const k of ['scope','frequency','reference']){const v=d.get(k);if(v)q.set(k,v);}url=endpoints[current]+'?'+q;}
   else{p=payload(f);url=mode==='transfer'?'/fiscal/transfer':mode==='announcement'?'/calendar':'/fiscal';}
  }catch(e){PortfolioUI.notify(e.message,'error');return;}
  H.setLocked(true);app.setAttribute('aria-busy','true');
  try{
   if(filter){const r=await get(url);page=0;view(render(current,r));}
   else{const r=await post(url,p);if(!r.ok||r.status!=='staged')throw Error('Esito non verificabile.');PortfolioUI.notify('Documento salvato nella copia v3.');H.setLocked(false);await H.load();}
  }catch(e){if(!filter){H.uncertain();view(title('Conferma non verificata')+'<p role="alert">'+E(e.message)+'</p><p>Verificare l’archivio prima di ripetere una scrittura.</p>');}PortfolioUI.notify(e.message,'error');}
  finally{H.setLocked(false);app.removeAttribute('aria-busy');if((location.hash.replace(/^#\/?/,'')||'home')!==H.current())H.load();}
 }
 return {sections,endpoint:s=>endpoints[s],reset,render,click,change:()=>{},submit};
};
