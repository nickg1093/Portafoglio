'use strict';
// Staged operations: same validation and replay as the v3 server. No local
// financial calculations or v2 fallback; all confirmed writes go through API.
window.PortfolioV3Operations=H=>{
 const {E,date,money,number,status,lookup,dl,block,record,btn,title,empty,field,select,opts,view,get,post,app}=H;
 const endpoints={strumenti:'/instruments',movimenti:'/movements',liquidita:'/liquidity',simula:'/simulation'};
 const headings={strumenti:'Strumenti',movimenti:'Movimenti',liquidita:'Liquidità',simula:'Simulazioni'};
 const sections=Object.keys(endpoints),trades=['Acquisto','Vendita','Rimborso'],income=['Cedola','Dividendo','Premio fedeltà','Altro provento'],movementOps=[...trades,...income,'Commissione/Spesa','Imposta di bollo','Frazionamento'],cashOps=['Versamento','Prelievo','Trasferimento interno','Interessi conto','Commissione/Spesa','Imposta di bollo'];
 let data=null,mode=null,editing=null,approval=null,plans=[];
 const inv=()=>H.inventory(),name=(arr,id)=>lookup(arr,id),inst=id=>inv().instruments.find(x=>x.id===id)?.ticker??'Non documentato';
 const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const dv=v=>v==null?'':String(v).replace('.',',');
 const decimal=(v,k)=>{if(!v)return null;if(!/^-?\d{1,15}(?:,\d{1,18})?$/.test(v))throw Error(k+': usare il formato italiano, senza separatori delle migliaia.');return v.replace(',','.');};
 const civil=(v,k)=>{if(!v)return null;const iso=PortfolioControls.isoDate(v);if(!iso)throw Error(k+': data non valida.');return iso;};
 const nf=(label,key,val=null,required=false)=>field(label,key,dv(val),required,'inputmode="decimal" maxlength="35"');
 const df=(label,key,val=null,required=false)=>field(label,key,val??'',required,'data-picker="date"');
 const tf=(label,key,val='',required=false)=>field(label,key,val??'',required,'maxlength="500"');
 const sf=(label,key,values,val=null,required=true)=>select(label,key,values.map(x=>[x,x]),val,required);
 const check=(label,key)=>'<label class="stage-check"><input type="checkbox" name="'+E(key)+'">'+E(label)+'</label>';
 const docs=(source='')=>tf('Fonte documentale','source',source,true)+tf('Motivazione','reason','',true);
 const form=(body,submit='Verifica anteprima')=>'<form id="stage-op-form" class="stage-form"><div class="stage-fields">'+body+'</div><div class="actions"><button type="submit" class="btn primary">'+E(submit)+'</button>'+btn('Annulla','cancel')+'</div></form>';
 const editBtn=(kind,id)=>btn('Rettifica','op-edit','data-kind="'+kind+'" data-id="'+id+'"');
 const addBtn=(kind,label,id=null)=>btn(label,'op-new','data-kind="'+kind+'"'+(id==null?'':' data-id="'+id+'"'));
 const fmtDate=v=>date(v);
 function reset(){data=null;mode=null;editing=null;approval=null;plans=[];}
 function render(s,r){data=r;mode=null;editing=null;approval=null;return s==='strumenti'?catalogue():s==='movimenti'?movements():s==='liquidita'?liquidity():simulation();}
 function catalogue(){
  return title('Strumenti')+block('Anagrafica',addBtn('instrument','Nuovo strumento')+(data.valuationStatus==='unavailable'?'<p role="status">Valorizzazione non disponibile. L’anagrafica resta consultabile.</p>':'')+(data.items.length?data.items.map(i=>record((i.displayTicker??i.fields.ticker)+' · '+i.fields.name,dl([...(i.displayTicker&&i.displayTicker!==i.fields.ticker?[['Ticker anagrafico storico',i.fields.ticker]]:[]),['ISIN',i.fields.isin_held],['Tipologia',i.fields.instrument_type],['Valuta',i.fields.currency],['Quantità',number(i.position?.quantity)],['Valore',money(i.position?.value)],['Condizioni storiche',i.locked?'Protette':'Modificabili']])+editBtn('instrument',i.id)+(i.positions?.length?'<details><summary>Dettaglio depositi</summary>'+i.positions.map(p=>dl([['Deposito',name(inv().deposits,p.depositId)],['Quantità',number(p.quantity)],['Costo',money(p.cost)],['Valore',money(p.value)]])).join('')+'</details>':''))).join(''):empty('Nessuno strumento.')));
 }
 const masterFields={ticker:'Ticker',name:'Denominazione',isin_held:'ISIN detenuto',isin_quote:'ISIN quotazione',instrument_type:'Tipologia',asset_class:'Classe',quotation:'Quotazione',currency:'Valuta',intermediary:'Intermediario legacy (solo riferimento)',market_url:'URL mercato',structure:'Struttura cedolare',coupon_rate:'Tasso annuo (frazione, 0,04 = 4%)',coupons_per_year:'Cedole per anno',maturity_date:'Scadenza',accrual_start:'Godimento',issue_price:'Prezzo emissione',nominal_unit:'Nominale unitario',loyalty_rate:'Premio fedeltà (frazione)',early_redemption_date:'Rimborso anticipato',base_index:'Indice base',buy_commission:'Commissione acquisto',sell_commission:'Commissione vendita',whitelist_share:'Quota white list (frazione)',ter:'TER (frazione)',target_weight:'Peso obiettivo (frazione)'};
 const masterNums=new Set(['coupon_rate','issue_price','nominal_unit','loyalty_rate','base_index','buy_commission','sell_commission','whitelist_share','ter','target_weight']);
 function masterForm(){
  const f=editing?.fields??{},locked=editing?.locked;
  if(locked)return view(title('Rettifica strumento')+block('Denominazione',form(tf('Denominazione','name',f.name,true)+check('Confermo la rettifica della denominazione','confirm'),'Salva nella copia v3')+'<p>Le condizioni storiche sono protette.</p>'));
  let body=Object.entries(masterFields).map(([k,l])=>{
   const v=f[k]??null;
   if(k==='instrument_type')return sf(l,k,data.types,v);
   if(k==='asset_class'){const classes=new Map(data.classes.map(x=>[x.value,x.label]));if(v&&!classes.has(v))classes.set(v,v);return select(l,k,[...classes],v,false);}
   if(k==='quotation')return sf(l,k,['Unità','% nominale'],v??'Unità');
   if(k==='structure')return sf(l,k,data.structures,v,false);
   if(k==='coupons_per_year')return sf(l,k,['0','1','2','3','4','6','12'],v,false);
   if(k.endsWith('_date')||k==='accrual_start')return df(l,k,v);
   if(masterNums.has(k))return nf(l,k,v);
   return tf(l,k,v??(k==='currency'?'EUR':''),['ticker','name','isin_held','currency'].includes(k));
  }).join('');
  body+='<div class="stage-record"><h3>Piano cedolare Step-up</h3><div id="stage-plans">'+planRows()+'</div>'+btn('Aggiungi intervallo','plan-add')+'</div>'+check('Confermo i dati anagrafici e contrattuali','confirm');
  view(title(editing?'Rettifica strumento':'Nuovo strumento')+block('Anagrafica e condizioni',form(body,'Salva nella copia v3')));
 }
 function planRows(){return plans.map((p,j)=>'<div class="stage-record">'+df('Dal','plan_from_'+j,p.date_from,true)+df('Al','plan_to_'+j,p.date_to,true)+nf('Tasso annuo (frazione)','plan_rate_'+j,p.annual_rate,true)+tf('Note','plan_notes_'+j,p.notes)+btn('Rimuovi intervallo','plan-remove','data-id="'+j+'"')+'</div>').join('');}
 function capturePlans(){const d=new FormData(app.querySelector('#stage-op-form'));return plans.map((_,j)=>({date_from:String(d.get('plan_from_'+j)??''),date_to:String(d.get('plan_to_'+j)??''),annual_rate:String(d.get('plan_rate_'+j)??'').replace(',','.'),notes:String(d.get('plan_notes_'+j)??'')}));}
 function movements(){
  return title('Movimenti')+block('Registro titoli',addBtn('movement','Nuovo movimento')+'<p>Le operazioni di sola liquidità si registrano nella sezione dedicata.</p>'+(data.items.length?data.items.map(x=>{const m=x.movement;return record(fmtDate(m.operation_date)+' · '+m.operation+' · '+inst(m.instrument_id),dl([['Deposito',name(inv().deposits,x.mapping?.deposit_id)],['Conto',name(inv().accounts,m.account_id)],['Valuta',fmtDate(m.settlement_date)],['Quantità',number(m.quantity)],['Lordo',money(x.calculation?.gross)],['Netto effettivo',money(x.calculation?.net)]])+(m.import_batch_id!=null?'<p class="muted">Storico Excel protetto · riconciliazione documentata</p>':m.instrument_id!=null&&!x.corporateId&&!x.transferId&&!x.mergerId&&!x.spinoffId&&!x.capitalId&&!x.rightsId&&!x.fractionId&&!x.bootId&&movementOps.includes(m.operation)?editBtn('movement',m.id):''));}).join(''):empty('Nessun movimento.')));
 }
 function accountOptions(deposit){const d=inv().deposits.find(x=>x.id===deposit);return opts(inv().accounts.filter(a=>a.currency==='EUR'&&inv().accountLinks.some(l=>l.account_id===a.id&&l.intermediary_id===d?.intermediary_id)));}
 function movementFields(op,m={}){
  if(trades.includes(op))return nf('Quantità / nominale','quantity',m.quantity,true)+nf('Prezzo','price',m.price,true)+nf('Commissione EUR (anche zero)','commission_eur',m.commission_eur,true)+nf('Tobin tax EUR (anche zero)','tobin_eur',m.tobin_eur,true)+nf('Rateo EUR (obbligazioni)','accrued_eur',m.accrued_eur)+nf('Cambio (unità per EUR)','fx_rate',m.fx_rate)+nf('Coefficiente di indicizzazione','index_ratio',m.index_ratio)+nf('Disaggio EUR','issue_discount_eur',m.issue_discount_eur)+nf('Imposta effettiva EUR (vuoto se ignota)','actual_tax_eur',m.actual_tax_eur);
  if(op==='Frazionamento')return nf('Variazione quantità (con segno)','quantity',m.quantity,true);
  return nf('Importo lordo EUR','amount_eur',m.amount_eur,true)+(income.includes(op)?nf('Imposta effettiva EUR (vuoto se ignota)','actual_tax_eur',m.actual_tax_eur):'');
 }
 function movementForm(){
  const m=editing?.movement??{},dep=editing?.mapping?.deposit_id??null,op=m.operation??'Acquisto';
  view(title(editing?'Rettifica movimento':'Nuovo movimento')+block('Operazione',form(df('Data operazione','operation_date',m.operation_date??today(),true)+df('Data valuta (vuoto se ignota)','settlement_date',m.settlement_date)+select('Strumento','instrument_id',inv().instruments.map(i=>[i.id,i.ticker+' · '+i.name]),m.instrument_id)+select('Deposito','depositId',opts(inv().deposits),dep)+select('Conto monetario','account_id',accountOptions(dep),m.account_id,op!=='Frazionamento')+sf('Operazione','operation',editing&&op==='Frazionamento'?movementOps:movementOps.filter(x=>x!=='Frazionamento'),op)+'<div class="stage-record stage-fields" id="stage-op-fields">'+movementFields(op,m)+'</div>'+tf('Note','notes',m.notes)+tf('Sequenza (vuoto = automatica)','sequence',m.sequence_no??'')+docs(editing?.mapping?.source)+check('Confermo eventuale duplicato documentato','confirmDuplicate'))));
 }
 function liquidity(){
  return title('Liquidità')+block('Saldo aggregato',dl([['Disponibilità',money(data.liquidity.value)],['Stato',status(data.liquidity.status)]])+addBtn('account','Nuovo conto'))+block('Conti monetari',data.liquidity.accounts.map(a=>record(a.name,dl([['Saldo',money(a.value)],['Data saldo',fmtDate(a.date)],['Saldo osservato',money(a.observation?.balance)],['Data osservazione',fmtDate(a.observation?.as_of_date)],['Fonte osservazione',a.observation?.source??'—'],['Saldo iniziale',money(a.openingBalance)],['Data iniziale',fmtDate(a.openingDate)],['Stato',status(a.status)]])+(a.issues??[]).map(x=>'<p class="muted">'+E(x)+'</p>').join('')+(a.currency==='EUR'&&inv().accountLinks.some(l=>l.account_id===a.id)?editBtn('account',a.id)+addBtn('observation','Registra saldo documentato',a.id):'<p>Associare il conto in Custodia prima di modificarlo.</p>'))).join('')||empty('Nessun conto.'))+block('Movimenti monetari',addBtn('event','Nuovo movimento monetario')+data.events.map(x=>record(fmtDate(x.date)+' · '+x.operation,dl([['Data valuta',fmtDate(x.settlementDate)],['Data saldo contabile',fmtDate(x.cashDate)],['Conto',name(inv().accounts,x.accountId)],['Destinazione',x.destinationId==null?'—':name(inv().accounts,x.destinationId)],['Importo',money(x.amount)],['Imposta',money(x.tax)],['Stato',x.valid?'Registrato':'Da riconciliare']])+(x.editable?editBtn('event',x.id):''))).join(''));
 }
 function cashAccountForm(){
  const a=editing??{};
  view(title(editing?'Rettifica conto':'Nuovo conto')+block('Dati conto EUR',form(tf('Nome conto','name',a.name,true)+(!editing?select('Intermediario','intermediary_id',opts(inv().intermediaries))+select('Rapporto fiscale','fiscal_relationship_id',[],null,false):'')+nf('Saldo iniziale (anche negativo)','openingBalance',a.openingBalance)+df('Data saldo iniziale','openingDate',a.openingDate)+tf('Note','notes',a.notes)+docs())));
 }
 const linkedAccounts=()=>opts(inv().accounts.filter(a=>a.currency==='EUR'&&inv().accountLinks.some(l=>l.account_id===a.id)));
 function cashEventFields(op,a={}){
  return (op==='Trasferimento interno'?select('Destinazione','destinationId',linkedAccounts(),a.destinationId):'')+nf('Importo EUR','amount',a.amount,true)+(op==='Interessi conto'?nf('Imposta effettiva EUR','tax',a.tax):'');
 }
 function observationForm(){
  const a=editing??{};
  view(title('Saldo documentato')+block('Osservazione indipendente',form(select('Conto','accountId',linkedAccounts(),a.id)+df('Data del saldo di chiusura','asOf',today(),true)+nf('Saldo EUR (anche negativo)','balance',null,true)+docs())+'<p class="muted">Non è un versamento: confronta il saldo ricostruito con il documento. Usare un estratto indipendente, non il totale stimato da Excel. Una nuova osservazione conserva quelle precedenti.</p>'));
 }
 function eventForm(){
  const a=editing??{},op=a.operation??'Versamento',ops=editing?(op==='Trasferimento interno'?[op]:cashOps.filter(x=>x!=='Trasferimento interno')):cashOps;
  view(title(editing?'Rettifica movimento monetario':'Nuovo movimento monetario')+block('Operazione',form(sf('Operazione','operation',ops,op)+df('Data operazione / contabilizzazione','date',a.date??today(),true)+df('Data valuta (se diversa)','settlementDate',a.settlementDate!==a.date?a.settlementDate:null)+select('Conto','accountId',linkedAccounts(),a.accountId)+'<div class="stage-record stage-fields" id="stage-op-fields">'+cashEventFields(op,a)+'</div>'+tf('Note','notes',a.notes)+docs()+check('Confermo eventuale duplicato documentato','confirmDuplicate'))));
 }
 function simulation(){
  mode='scenario';
  return title('Simulazioni')+block('Scenario di acquisto o vendita',form(select('Strumento','instrumentId',data.instruments.map(i=>[i.id,i.ticker+' · '+i.name]))+select('Deposito','depositId',opts(data.deposits))+select('Conto EUR','accountId',[])+sf('Operazione','operation',['Acquisto','Vendita'],'Acquisto')+df('Data valuta','settlementDate',data.asOf,true)+nf('Quantità / nominale','quantity')+nf('Budget EUR (alternativo alla quantità)','budget')+nf('Passo quantità','lot')+nf('Prezzo ipotizzato (vuoto = chiusura verificata)','price')+nf('Cambio (unità per EUR)','fx')+nf('Coefficiente','coefficient')+nf('Rateo totale EUR','accrued')+nf('Commissione EUR (anche zero)','commission',null,true)+nf('Tobin tax EUR (anche zero)','tobin',null,true)+nf('Disaggio EUR','issueDiscount')+sf('Modalità fiscale','fiscalMode',['Non ipotizzata','Importo','Base fiscale'],'Non ipotizzata')+'<div class="stage-record stage-fields" id="stage-fiscal-fields"></div>','Calcola scenario')+'<p>Non modifica il registro, né lo zainetto fiscale reale.</p>')+'<section id="stage-scenario-result" aria-live="polite"></section>';
 }
 function scenarioFiscal(mode){if(mode==='Importo')return nf('Imposta ipotizzata EUR','tax',null,true)+tf('Fonte dell’ipotesi','taxSource','',true);if(mode==='Base fiscale')return sf('Natura fiscale','kind',['capital','other','adjustment'])+sf('Trattamento','treatment',['ordinary','public','fund'])+nf('Base fiscale EUR','basis',null,true)+nf('Quota white list (frazione)','whiteListShare')+nf('Minusvalenze normalizzate ipotizzate','losses')+tf('Fonte dell’ipotesi','taxSource','',true);return '';}
 function click(b){
  const action=b.dataset.stageAction,kind=b.dataset.kind,id=Number(b.dataset.id);
  if(action==='plan-add'||action==='plan-remove'){if(mode!=='instrument')return;plans=capturePlans();if(action==='plan-add'){if(plans.length>=60)return;plans.push({});}else plans.splice(id,1);const root=app.querySelector('#stage-plans');PortfolioControls.close();root.innerHTML=planRows();PortfolioControls.mount(root);return;}
  if(!['op-new','op-edit'].includes(action))return;
  mode=kind;approval=null;
  editing=action==='op-edit'?({instrument:data.items,movement:data.items,account:data.liquidity?.accounts,event:data.events}[kind]??[]).find(x=>(x.id??x.movement?.id)===id):null;
  if(action==='op-edit'&&!editing)return;
  if(kind==='movement'&&editing?.movement?.import_batch_id!=null){editing=null;return;}
  if(kind==='instrument'){plans=(editing?.plans??[]).map(x=>({...x}));masterForm();}
  else if(kind==='movement')movementForm();else if(kind==='account')cashAccountForm();else if(kind==='event')eventForm();else if(kind==='observation'){editing=data.liquidity?.accounts.find(x=>x.id===id)??null;observationForm();}
 }
 function replaceOptions(key,rows,required=true){const el=app.querySelector('select[name="'+key+'"]');if(!el)return;const old=el.value;el.replaceChildren(new Option(required?'Seleziona':'Non documentato',''),...rows.map(([k,t])=>new Option(t,k)));if(rows.some(([k])=>String(k)===old))el.value=old;el.dispatchEvent(new Event('change',{bubbles:true}));}
 function change(el){
  if(H.isLocked())return;
  const f=app.querySelector('#stage-op-form');if(!f)return;
  if(el.name==='depositId')replaceOptions(mode==='scenario'?'accountId':'account_id',accountOptions(Number(el.value)),mode==='scenario'||f.elements.operation?.value!=='Frazionamento');
  if(el.name==='intermediary_id')replaceOptions('fiscal_relationship_id',opts(inv().relationships.filter(x=>x.intermediary_id===Number(el.value))),false);
  if(el.name==='operation'&&['movement','event'].includes(mode)){const root=app.querySelector('#stage-op-fields');PortfolioControls.close();root.innerHTML=mode==='movement'?movementFields(el.value):cashEventFields(el.value);PortfolioControls.mount(root);if(mode==='movement'){f.elements.account_id.required=el.value!=='Frazionamento';}}
  if(el.name==='fiscalMode'&&mode==='scenario'){const root=app.querySelector('#stage-fiscal-fields');PortfolioControls.close();root.innerHTML=scenarioFiscal(el.value);PortfolioControls.mount(root);}
 }
 function payload(form){
  const d=new FormData(form),v=k=>String(d.get(k)??'').trim(),n=k=>decimal(v(k),k),day=k=>civil(v(k),k),id=k=>v(k)?Number(v(k)):null,text=k=>v(k)||null;
  if(mode==='instrument'){
   const fields={};if(editing?.locked)fields.name=v('name');else for(const k of Object.keys(masterFields)){fields[k]=masterNums.has(k)?n(k):k.endsWith('_date')||k==='accrual_start'?day(k):text(k);}
   return {plan:{...(editing?{id:editing.id,revision:editing.revision}:{}),fields,...(editing?.locked?{}:{plans:plans.map((_,j)=>({date_from:day('plan_from_'+j),date_to:day('plan_to_'+j),annual_rate:n('plan_rate_'+j),notes:text('plan_notes_'+j)}))})},confirm:d.has('confirm')};
  }
  if(mode==='movement'){
   const fields={operation_date:day('operation_date'),settlement_date:day('settlement_date'),instrument_id:id('instrument_id'),account_id:id('account_id'),operation:v('operation'),notes:text('notes')};
   for(const k of ['quantity','price','amount_eur','accrued_eur','commission_eur','tobin_eur','fx_rate','actual_tax_eur','index_ratio','issue_discount_eur'])if(d.has(k))fields[k]=n(k);
   const sequence=v('sequence');if(sequence&&!/^\d+$/.test(sequence))throw Error('Sequenza non valida.');
   return {revision:data.revision,depositId:id('depositId'),source:v('source'),reason:v('reason'),fields,...(sequence?{sequence:Number(sequence)}:{}),...(editing?{id:editing.movement.id,movementRevision:editing.movementRevision}:{}),confirmDuplicate:d.has('confirmDuplicate')};
  }
  if(mode==='observation')return {revision:data.revision,source:v('source'),reason:v('reason'),request:{action:'observation',accountId:id('accountId'),asOf:day('asOf'),balance:n('balance')}};
  if(mode==='account'||mode==='event'){
   const request=mode==='account'?{action:'account',name:v('name'),openingBalance:n('openingBalance'),openingDate:day('openingDate'),notes:text('notes')}:{action:'event',operation:v('operation'),date:day('date'),settlementDate:day('settlementDate'),accountId:id('accountId'),destinationId:id('destinationId'),amount:n('amount'),tax:n('tax'),notes:text('notes'),confirmDuplicate:d.has('confirmDuplicate')};
   if(editing)Object.assign(request,{id:editing.id,revision:editing.revision});
   return {revision:data.revision,source:v('source'),reason:v('reason'),request,...(mode==='account'&&!editing?{intermediaryId:id('intermediary_id'),fiscalRelationshipId:id('fiscal_relationship_id')}: {})};
  }
  let fiscal=null;
  if(v('fiscalMode')==='Importo')fiscal={mode:'amount',tax:n('tax'),source:v('taxSource')};
  else if(v('fiscalMode')==='Base fiscale')fiscal={mode:'basis',basis:n('basis'),kind:v('kind'),treatment:v('treatment'),whiteListShare:n('whiteListShare'),losses:n('losses'),source:v('taxSource')};
  return {instrumentId:id('instrumentId'),depositId:id('depositId'),accountId:id('accountId'),operation:v('operation'),settlementDate:day('settlementDate'),quantity:n('quantity'),budget:n('budget'),lot:n('lot'),price:n('price'),fx:n('fx'),coefficient:n('coefficient'),accrued:n('accrued'),commission:n('commission'),tobin:n('tobin'),issueDiscount:n('issueDiscount'),fiscal};
 }
 function previewView(p){
  const observation=p.observation?dl([['Saldo documentato',money(p.observation.balance)],['Data',fmtDate(p.observation.as_of_date)],['Fonte',p.observation.source],['Osservazione precedente',money(p.previousObservation?.balance)] ]):'';
  const details=mode==='movement'?dl([['Strumento',inst(p.after.instrument_id)],['Deposito',name(inv().deposits,p.mapping.deposit_id)],['Operazione',p.after.operation],['Data',fmtDate(p.after.operation_date)],['Valuta',fmtDate(p.after.settlement_date)],['Quantità',number(p.after.quantity)],['Flusso lordo',money(p.calculation?.gross)],['Flusso netto effettivo',money(p.calculation?.net)]])+(p.before?'<h3>Prima della rettifica</h3>'+dl([['Data',fmtDate(p.before.operation_date)],['Operazione',p.before.operation],['Quantità',number(p.before.quantity)],['Prezzo',number(p.before.price)] ]):''):dl([['Saldo totale prima',money(p.before.value)],['Saldo totale dopo',money(p.after.value)]])+observation+p.after.accounts.map(a=>record(a.name,dl([['Prima',money(p.before.accounts.find(b=>b.id===a.id)?.value)],['Dopo',money(a.value)],['Stato',status(a.status)]]))).join('');
  view(title('Anteprima operazione')+block('Esito del controllo',details+'<p>Le modifiche non sono ancora salvate.</p>')+block('Conferma','<form id="stage-op-confirm" class="stage-form"><label class="stage-check"><input name="confirm" type="checkbox" required>Confermo i dati e le fonti documentali.</label><div class="actions"><button class="btn primary" type="submit">Salva nella copia v3</button>'+btn('Annulla','cancel')+'</div></form>'));
 }
 function scenarioResult(r){
  const target=app.querySelector('#stage-scenario-result');if(!target)return;
  target.innerHTML=block('Risultato dello scenario',dl([['Quantità',number(r.quantity)],['Prezzo',number(r.price)],['Flusso lordo',money(r.calculation?.gross)],['Netto ipotizzato',money(r.net)],['Imposta ipotizzata',money(r.fiscal?.tax)],['Costo prima',money(r.positionBefore?.cost)],['Costo dopo',money(r.positionAfter?.cost)],['Saldo prima',money(r.cash?.before)],['Saldo dopo',money(r.cash?.after)],['Risultato realizzato',money(r.calculation?.realized)],['Rendimento lordo a scadenza',r.maturity?.grossYield==null?'Non disponibile':new Intl.NumberFormat('it-IT',{style:'percent',maximumFractionDigits:2}).format(Number(r.maturity.grossYield))]])+(r.warnings??[]).map(w=>'<p class="muted">'+E(w)+'</p>').join('')+(r.allocation?'<h3>Allocazione ipotizzata</h3>'+r.allocation.groups.map(g=>record(g.key,dl([['Prima',money(g.before)],['Dopo',money(g.after)]]))).join(''):'')+'<p>Scenario ipotetico, non operazione registrata.</p>');
 }
 async function submit(form){
  if(H.isLocked()||!['stage-op-form','stage-op-confirm'].includes(form.id))return;
  const confirming=form.id==='stage-op-confirm',write=confirming||mode==='instrument';let p;
  try{if(confirming&&(!approval||!new FormData(form).has('confirm')))throw Error('Conferma esplicita obbligatoria.');p=confirming?approval.plan:payload(form);if(write&&!confirming&&!p.confirm)throw Error('Conferma esplicita obbligatoria.');}catch(e){PortfolioUI.notify(e.message,'error');return;}
  H.setLocked(true);app.setAttribute('aria-busy','true');
  try{
   if(mode==='scenario'){const r=await post('/simulation',p);scenarioResult(r);}
   else if(mode==='instrument'){const r=await post('/instruments',p);if(!r.ok)throw Error('Esito non verificabile.');PortfolioUI.notify('Anagrafica salvata nella copia v3.');H.setLocked(false);await H.load();}
   else {const url=mode==='movement'?'/movements':'/liquidity';
    if(confirming){const r=await post(url+'/commit',{plan:p,approval:approval.digest,confirm:true});if(!r.ok||r.status!=='staged')throw Error('Esito non verificabile.');approval=null;PortfolioUI.notify('Operazione salvata nella copia v3.');H.setLocked(false);await H.load();}
    else{const r=await post(url+'/preview',{plan:p});if(r.status!=='ready'||!r.approval)throw Error('Anteprima non disponibile.');approval={plan:p,digest:r.approval};previewView(r);}
   }
  }catch(e){if(write){approval=null;H.uncertain();view(title('Conferma non verificata')+'<p role="alert">'+E(e.message)+'</p><p>Ricaricare e verificare il registro prima di ripetere una scrittura.</p>');}else if(mode==='scenario')app.querySelector('#stage-scenario-result')?.replaceChildren();PortfolioUI.notify(e.message,'error');}
  finally{H.setLocked(false);app.removeAttribute('aria-busy');const route=location.hash.replace(/^#\/?/,'')||'home';if(route!==H.current())H.load();}
 }
 return {sections,endpoint:s=>endpoints[s],reset,render,click,change,submit};
};
