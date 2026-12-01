'use strict';
// A single local-only register for documented operations and contract evidence.
window.PortfolioV3Events=H=>{
 const {E,date,money,number,lookup,dl,block,record,btn,title,empty,field,select,view,get,post,app}=H;
 let data=null,mode=null,version=null,activation=null,approval=null,plans=[],rightsCounter=0,impact=null;
 const inv=()=>H.inventory(),instrument=id=>data.instruments.find(i=>i.id===id)?.ticker??'Non documentato';
 const deposit=id=>lookup(inv().deposits,id),today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const dv=v=>v==null?'':String(v).replace('.',',');
 const tf=(l,k,v='',req=true)=>field(l,k,v??'',req,'maxlength="500"');
 const df=(l,k,v='',req=true)=>field(l,k,v??'',req,'data-picker="date"');
 const nf=(l,k,v='',req=true)=>field(l,k,dv(v),req,'inputmode="decimal" maxlength="35"');
 const ck=(l,k)=>'<label class="stage-check"><input name="'+E(k)+'" type="checkbox" required>'+E(l)+'</label>';
 const docs=()=>tf('Fonte documentale','source')+tf('Motivazione','reason');
 const form=(body,submit='Verifica anteprima')=>'<form id="stage-event-form" class="stage-form"><div class="stage-fields">'+body+'</div><div class="actions"><button type="submit" class="btn primary">'+E(submit)+'</button>'+btn('Annulla','cancel')+'</div></form>';
 const action=(l,k,attrs='')=>btn(l,'event-action','data-kind="'+k+'" '+attrs);
 const instruments=(rows=data.instruments)=>rows.map(i=>[i.id,i.ticker+' · '+i.name]);
 const deposits=()=>inv().deposits.filter(d=>inv().relationships.some(r=>r.id===d.fiscal_relationship_id&&r.regime==='amministrato')).map(d=>[d.id,d.name+' · '+lookup(inv().intermediaries,d.intermediary_id)]);
 const versionStatus=v=>({applied:'Attivato',pending:'Da attivare',blocked:'Incoerente'})[v]??'Non documentato';
 function reset(){data=null;mode=null;version=null;activation=null;approval=null;plans=[];rightsCounter=0;impact=null;}
 function render(s,r){reset();data=r;return overview();}
 function overview(){
  return title('Eventi e condizioni')+
  block('Rettifiche e storni',action('Analizza impatto di una rettifica','event-impact')+'<p>Analisi preventiva di tutte le gambe e dei movimenti potenzialmente interessati. Nessuna modifica o storno automatico.</p>')+
  block('Trasferimenti titoli',action('Nuovo trasferimento completato','transfer')+action('Registra uscita in transito','transfer-open')+action('Esamina basi fiscali divergenti','transfer-divergence')+action('Registra base fiscale separata','transfer-basis')+'<p>Registrare esclusivamente eventi documentati. È possibile registrare l’uscita e ricezioni successive, anche frazionate. Per rapporti distinti servono basi fiscali coincidenti e documentate. Per azioni EUR e trasferimenti integrali contestuali è disponibile il registro documentale della base fiscale separata; gli altri casi restano in sola anteprima.</p>'+
   data.transfers.map(t=>record(instrument(t.instrumentId)+' · '+deposit(t.from)+' → '+deposit(t.to),dl([['Uscita',date(t.date)],['Ricezione',t.status==='pending'?'Da ricevere':date(t.receivedOn??t.date)],['Quantità',number(t.quantity)],['Costo trasferito',money(t.cost)],['Rif. uscita',t.sourceRef],['Rif. ricezione',t.receiptRef??'Non ancora documentato'],['Fonte',t.source],...(t.fiscalBasisRef?[['Continuità fiscale',t.fiscalBasisRef]]:[]),...(t.basisEvidence?[['Costo fiscale originario',money(t.basisEvidence.sourceFiscalCost)],['Costo fiscale ricevuto',money(t.basisEvidence.receivedFiscalCost)],['Documento fiscale',t.basisEvidence.treatmentRef]]:[])])+(t.lifecycle===2?receiptDetails(t,data.transit):'')+(t.status==='pending'?action('Registra ricezione','transfer-receive','data-id="'+t.out.id+'"'):''))).join(''))+
  block('Operazioni societarie',action('Split / raggruppamento','split')+'<p>Solo rapporto di conversione esatto, identità invariata e assenza di conguaglio monetario. Per frazioni liquidate e concambi con conguaglio utilizzare i moduli dedicati.</p>'+
   data.events.map(t=>record(instrument(t.instrumentId)+' · '+t.numerator+':'+t.denominator,dl([['Data',date(t.date)],['Riferimento',t.reference],['Fonte',t.source]])+t.legs.map(l=>dl([['Deposito',deposit(l.depositId)],['Prima',number(l.before)],['Dopo',number(l.after)],['Costo conservato',money(l.cost)]])).join(''))).join(''))+
  block('Fusioni con concambio',action('Nuovo concambio','merger')+'<p>Solo concambio integrale documentato senza conguaglio, con continuità del costo fiscale. Non determina autonomamente la neutralità fiscale.</p>'+ (data.mergers??[]).map(t=>record(instrument(t.fromInstrumentId)+' → '+instrument(t.toInstrumentId),dl([['Data',date(t.date)],['Rapporto',t.numerator+':'+t.denominator],['Riferimento',t.reference],['Fonte',t.source],['Motivazione',t.reason]])+t.legs.map(l=>record(deposit(l.depositId),dl([['Quantità uscita',number(l.sourceQuantity)],['Quantità ricevuta',number(l.receivedQuantity)],['Costo trasferito',money(l.transferredCost)],['Documento',l.documentRef],['Documento fiscale',t.fiscalEvidence.find(x=>x.depositId===l.depositId)?.documentRef??'Non documentato']]))).join(''))).join(''))+
  block('Scissioni e spin-off',action('Nuova scissione','spinoff')+'<p>Solo scissione senza conguaglio, quantità originaria invariata e costo ripartito documentato.</p>'+ (data.spinoffs??[]).map(t=>exchangeRecord(t,true)).join(''))+
  block('Rimborsi parziali di capitale',action('Nuovo rimborso','capital')+action('Registra credito da incassare','capital-pending')+'<p>Crediti documentati e accrediti in euro, senza annullamento di quote. Salvataggio limitato al caso fiscale documentato con imponibili e ritenute pari a zero.</p>'+ (data.capitalReturns??[]).map(t=>capitalRecord(t)).join(''))+
  block('Diritti di opzione',action('Nuovo ciclo diritti','rights')+'<p>Assegnazione, esercizio, vendita e scadenza. Salvataggio solo per cicli chiusi e fiscalità riconciliata con i documenti del rapporto. Creare prima il diritto con ISIN e scadenza nell’anagrafica.</p>'+ (data.rightsEvents??[]).map(t=>rightsRecord(t)).join(''))+
  block('Liquidazione delle frazioni',action('Nuovo raggruppamento con liquidazione','fraction')+'<p>Azioni in euro, stesso ISIN, unità intere e accrediti regolati in data evento. Indicare il rapporto della frazione in forma ridotta.</p>'+ (data.fractions??[]).map(t=>fractionRecord(t)).join(''))+
  block('Fusioni con conguaglio monetario',action('Nuovo concambio con conguaglio','boot')+'<p>Azioni in euro, ISIN distinti, ripartizione documentata del costo e accredito contestuale.</p>'+ (data.cashMergers??[]).map(t=>bootRecord(t)).join(''))+
  block('Successioni di identità (ISIN)',action('Nuovo cambio ISIN documentato','identity')+'<p>Solo azioni EUR, rapporto 1:1, stessa identità economica e continuità fiscale documentata. Creare una nuova anagrafica non ancora movimentata; quella originaria rimane nello storico.</p>'+ (data.identitySuccessions??[]).map(t=>record(instrument(t.fromInstrumentId)+' → '+instrument(t.toInstrumentId),dl([['Decorrenza',date(t.date)],['Documento identità',t.identityDocument],['Riferimento',t.reference]])+t.legs.map(l=>dl([['Deposito',deposit(l.depositId)],['Quantità invariata',number(l.receivedQuantity)],['Costo conservato',money(l.transferredCost)]])).join(''))).join(''))+
  block('Ticker, intestatari e rapporti fiscali',action('Documenta cambio ticker','ticker-record')+action('Documenta intestatari','holder-record')+action('Transizione di rapporto','relationship-record')+'<p>Usare codici pseudonimi per gli intestatari, senza nomi o codici fiscali. Il ticker documentato non cambia la fonte di prezzo. La transizione operativa richiede chiusura senza titoli, liquidità o residui fiscali; i casi aperti restano in sola anteprima.</p>'+ (data.identityRecords??[]).map(identityRecord).join(''))+
  block('Condizioni contrattuali nel tempo',data.instruments.map(i=>{const s=data.versions.find(v=>v.id===i.id);return record(i.ticker+' · '+i.name,dl([['Registro',versionStatus(s?.status)],['Versioni',s?.count??0]])+action('Apri registro','versions','data-id="'+i.id+'"'));}).join('')||empty('Nessuno strumento.'));
 }

 function impactForm(){
  mode='event-impact';approval=null;impact=null;
  const groups=[['Trasferimento',data.transfers,t=>t.out.id],['Split',data.events,t=>t.legs[0].id],['Concambio',data.mergers,t=>t.legs[0].outId],['Scissione',data.spinoffs,t=>t.legs[0].outId],['Capitale',data.capitalReturns,t=>t.legs[0].id],['Diritti',data.rightsEvents,t=>t.eventId],['Frazioni',data.fractions,t=>t.legs[0].id],['Concambio monetario',data.cashMergers,t=>t.legs[0].outId],['Successione ISIN',data.identitySuccessions,t=>t.legs[0].outId]];
  const options=groups.flatMap(([label,rows,key])=>(rows??[]).map(t=>[key(t),label+' · '+instrument(t.instrumentId??t.fromInstrumentId)+' · '+date(t.date??t.allocationDate)+' · #'+key(t)])).filter(([id])=>Number.isSafeInteger(id));
  view(title('Analisi rettifica')+block('Seleziona evento',options.length?form(select('Evento documentato','movementId',options),'Analizza impatto'):empty('Nessun evento protetto da analizzare.')+action('Torna agli eventi','overview')));
 }
 function impactView(offset=0){
  if(!impact)return;const p=impact,rows=p.candidates,limit=40;
  const names={instrument:'Strumento',account:'Conto',fiscal_relationship:'Rapporto fiscale',same_or_later_date:'Data contestuale o successiva',unknown_settlement:'Regolamento non noto',settlement_on_or_after:'Regolamento contestuale o successivo'};
  const details=x=>dl([['Movimento',x.movementId],['Data operazione',date(x.operationDate)],['Data valuta',x.settlementDate?date(x.settlementDate):'Non documentata'],['Strumento',x.instrumentId==null?'—':instrument(x.instrumentId)],['Deposito',x.depositId==null?'—':deposit(x.depositId)],['Conto',x.accountId==null?'—':lookup(inv().accounts,x.accountId)],['Rapporti fiscali',x.relationshipIds.map(id=>lookup(inv().relationships,id)).join(', ')||'—'],...(x.reasons?[['Motivi di inclusione',x.reasons.map(k=>names[k]??k).join(', ')]]:[])]);
  const nav='<div class="actions">'+(offset>0?action('Precedenti','impact-page','data-id="'+Math.max(0,offset-limit)+'"'):'')+(offset+limit<rows.length?action('Successivi','impact-page','data-id="'+(offset+limit)+'"'):'')+'</div>';
  view(title('Impatto della rettifica')+block('Solo analisi',dl([['Evento','#'+p.event.id],['Prima data',date(p.firstDate)],['Movimenti dell’evento',p.legs.length],['Movimenti candidati',rows.length]])+'<p role="status">Nessuna modifica effettuata. Sono inclusi anche movimenti potenzialmente collegati; il risultato non calcola uno storno e non abilita la scrittura.</p>')+block('Gambe protette',p.legs.map(x=>record(x.operation,details(x))).join(''))+block('Movimenti da riconciliare',rows.length?'<p>'+E((offset+1)+'–'+Math.min(offset+limit,rows.length)+' di '+rows.length)+'</p>'+rows.slice(offset,offset+limit).map(x=>record(x.operation,details(x))).join('')+nav:empty('Nessun altro movimento candidato.')) +action('Simula assenza dell’evento','event-counterfactual')+action('Torna agli eventi','overview'));
 }
 async function requestImpact(f){
  const id=Number(new FormData(f).get('movementId'));if(!Number.isSafeInteger(id)||id<1){PortfolioUI.notify('Selezionare un evento.','error');return;}
  H.setLocked(true);app.setAttribute('aria-busy','true');
  try{const p=await get('/event-impact?revision='+encodeURIComponent(data.revision)+'&movementId='+id);if(p.status!=='review_required'||p.writeSupported!==false||p.approval!==null)throw Error('Analisi non disponibile.');if(H.current()==='eventi'){impact=p;impactView();}}
  catch(e){PortfolioUI.notify(e.message,'error');}
  finally{H.setLocked(false);app.removeAttribute('aria-busy');if((location.hash.replace(/^#\/?/,'')||'home')!==H.current())H.load();}
 }

 async function requestCounterfactual(){
  if(!impact||H.isLocked())return;const p=impact;
  H.setLocked(true);app.setAttribute('aria-busy','true');
  try{
   const r=await get('/event-counterfactual?revision='+encodeURIComponent(p.revision)+'&movementId='+p.event.id);
   if(r.writeSupported!==false||r.approval!==null||!['simulation_blocked','counterfactual_only'].includes(r.status))throw Error('Simulazione non disponibile.');
   if(H.current()!=='eventi')return;
   const back=action('Torna all’impatto','impact-page','data-id="0"')+action('Torna agli eventi','overview');
   if(r.status==='simulation_blocked'){view(title('Simulazione della rettifica')+block('Simulazione non disponibile','<p role="status">Nessuna modifica effettuata.</p>'+r.reasons.map(x=>'<p>'+E(x)+'</p>').join(''))+back);return;}
   const a=r.before,b=r.hypothetical;
   const ids=[...new Set([...a.aggregate,...b.aggregate].map(x=>x.id))];
   const positions=ids.map(id=>{const x=a.aggregate.find(y=>y.id===id),z=b.aggregate.find(y=>y.id===id);if(!x||!z||x.qty!==z.qty||x.cost!==z.cost||x.realized!==z.realized)return record(instrument(id),dl([['Quantità registrata',number(x?.qty??'0')],['Quantità ipotetica',number(z?.qty??'0')],['Costo registrato',money(x?.cost??'0')],['Costo ipotetico',money(z?.cost??'0')],['Realizzato registrato',money(x?.realized??'0')],['Realizzato ipotetico',money(z?.realized??'0')]]));return '';}).join('');
   const accounts=[...new Set([...a.accountFlows,...b.accountFlows].map(x=>x.id))].map(id=>{const x=a.accountFlows.find(y=>y.id===id),z=b.accountFlows.find(y=>y.id===id);return record(lookup(inv().accounts,id),dl([['Netto cumulativo registrato',money(x?.net??'0')],['Netto cumulativo ipotetico',money(z?.net??'0')]]));}).join('');
   const pools=(rows)=>rows.map(x=>record(lookup(inv().relationships,x.relationshipId),dl([['Stato',x.status==='calculated'?'Calcolato':'Da riconciliare'],...(x.losses??[]).map(l=>['Anno '+l.year,money(l.remaining)])]))).join('');
   view(title('Simulazione della rettifica')+block('Ipotesi di assenza dell’evento','<p role="status">Nessuna modifica effettuata. Questa simulazione non è uno storno contabile o fiscale. I flussi cumulativi non rappresentano saldi bancari osservati. Rendimenti non determinati.</p>')+block('Posizioni interessate',positions||empty('Nessuna differenza.'))+block('Flussi monetari',accounts||empty('Nessun flusso.'))+block('Fiscalità', '<p>'+E(r.fiscalReady?'Proiezioni calcolate, non certificate.':'Proiezioni non completamente riconciliate.')+'</p>'+record('Registrato',pools(a.fiscalPools))+record('Ipotetico',pools(b.fiscalPools)))+back);
  }catch(e){PortfolioUI.notify(e.message,'error');}
  finally{H.setLocked(false);app.removeAttribute('aria-busy');if((location.hash.replace(/^#\/?/,'')||'home')!==H.current())H.load();}
 }
 function basisTransferForm(){
  mode='transfer-basis';const eligible=data.instruments.filter(i=>i.instrumentType==='Azione'&&i.currency==='EUR'&&i.quotation==='Unità');
  const fields=select('Azione','instrumentId',instruments(eligible))+select('Deposito origine','from',deposits())+select('Deposito destinatario','to',deposits())+df('Data trasferimento e ricezione','date',today())+nf('Quantità integrale','quantity')+nf('Costo economico trasferito EUR','cost')+tf('Riferimento uscita','sourceRef')+tf('Riferimento ricezione','receiptRef')+nf('Costo fiscale di provenienza EUR','sourceFiscalCost')+nf('Costo fiscale ricevuto EUR','receivedFiscalCost')+tf('Documento base di provenienza','sourceBasisRef')+tf('Documento base ricevuta','receivedBasisRef')+tf('Documento trattamento fiscale','treatmentRef')+docs()+ck('Confermo i medesimi intestatari documentati.','sameHolders')+ck('Confermo assenza di cessione documentata.','confirmNoDisposal')+ck('Confermo che i documenti attestano assenza di imposte, imponibili e minusvalenze create o utilizzate al trasferimento.','confirmNoTaxEffect')+ck('Confermo che la base fiscale documentata è completa per l’intera posizione.','confirmFiscalBasisComplete');
  view(title('Trasferimento con base fiscale separata')+block('Dati documentati',form(fields)));
 }
 function receiptDetails(t,transit){
  const rem=transit.find(x=>x.id===t.out.id);
  return dl([['Quantità residua in transito',number(rem?.qty??'0')],['Costo residuo in transito',money(rem?.cost??'0')],...(t.sourceFiscalRef?[['Documento fiscale uscita',t.sourceFiscalRef]]:[])])+(t.receipts??[]).map(r=>record('Ricezione · '+date(r.date),dl([['Quantità',number(r.quantity)],['Costo',money(r.cost)],['Riferimento',r.receiptRef],['Fonte',r.source],...(r.fiscalBasisRef?[['Documento fiscale',r.fiscalBasisRef]]:[])]))).join('');
 }
 function transferLifecycleForm(kind,id){
  mode=kind;
  if(kind==='transfer-receive'){
   const t=data.transfers.find(t=>t.out.id===id&&t.status==='pending');if(!t)throw Error('Trasferimento non più in transito.');
   const rem=data.transit.find(x=>x.id===t.out.id),cross=t.destinationRelationshipId!=null;
   view(title('Ricezione titoli')+block('Dati documentati',dl([['Strumento',instrument(t.instrumentId)],['Destinazione',deposit(t.to)],['Data uscita',date(t.date)],['Quantità residua',number(rem?.qty??t.quantity)],['Costo residuo',money(rem?.cost??t.cost)]])+form('<input type="hidden" name="transferId" value="'+E(String(t.out.id))+'">'+df('Data ricezione effettiva','date',today())+nf('Quantità ricevuta','quantity')+nf('Costo ricevuto EUR','cost') +tf('Riferimento ricezione','receiptRef')+(cross?nf('Costo fiscale ricevuto EUR','receivedFiscalCost')+tf('Documento continuità fiscale','fiscalBasisRef')+ck('Confermo la continuità fiscale documentata per questa ricezione.','confirmFiscalContinuity'):'')+docs()+ck('Confermo ricezione effettiva, quantità e costo documentati.','confirmReceipt'))));return;
  }
  const divergence=kind==='transfer-divergence';
  const fields=select('Strumento','instrumentId',instruments())+select('Deposito origine','from',deposits())+select('Deposito destinatario','to',deposits())+df('Data uscita','date',today())+(divergence?df('Data ricezione','receivedOn',today()):'')+nf('Quantità trasferita','quantity')+nf('Costo economico trasferito EUR','cost')+tf('Riferimento uscita','sourceRef')+(divergence?tf('Riferimento ricezione','receiptRef')+nf('Base fiscale di provenienza EUR','sourceFiscalCost')+nf('Base fiscale ricevuta EUR','receivedFiscalCost')+tf('Documento base di provenienza','sourceBasisRef')+tf('Documento base ricevuta','receivedBasisRef'):'<label class="stage-check"><input name="allowPartial" type="checkbox"> Consenti ricezioni frazionate</label><div id="stage-open-cross" hidden class="stage-record stage-fields">'+nf('Costo fiscale di provenienza EUR','sourceFiscalCost','',false)+tf('Documento base di provenienza','sourceFiscalRef','',false)+'<label class="stage-check"><input name="confirmSourceFiscalBasis" type="checkbox">Confermo il costo fiscale di provenienza documentato e coincidente.</label></div>')+docs()+ck('Confermo i medesimi intestatari documentati.','sameHolders')+ck('Confermo assenza di cessione documentata.','confirmNoDisposal');
  view(title(divergence?'Basi fiscali divergenti':'Uscita titoli in transito')+block('Dati documentati',form(fields)));
 }
 function transferForm(){
  mode='transfer';view(title('Trasferimento titoli')+block('Dati documentati',form(select('Strumento','instrumentId',instruments())+select('Deposito origine','from',deposits())+select('Deposito destinatario','to',deposits())+df('Data uscita','date',today())+df('Data ricezione','receivedOn',today())+nf('Quantità trasferita','quantity')+nf('Costo medio complessivo trasferito EUR','cost')+tf('Riferimento uscita','sourceRef')+tf('Riferimento ricezione','receiptRef')+'<div id="stage-cross-fiscal" hidden class="stage-record stage-fields">'+nf('Costo complessivo ricevuto EUR','receivedCost','',false)+tf('Riferimento continuità fiscale','fiscalBasisRef','',false)+'<label class="stage-check"><input name="confirmFiscalContinuity" type="checkbox">Confermo continuità fiscale e costo ricevuto.</label></div>'+docs()+ck('Confermo i medesimi intestatari.','sameHolders')+ck('Confermo l’assenza di cessione e la continuità del costo documentato.','confirmNoDisposal'))));
 }
 function splitForm(){
  mode='split';view(title('Evento societario')+block('Rapporto nuove / vecchie unità',form(select('Strumento','instrumentId',instruments(data.instruments.filter(i=>i.quotation==='Unità')))+df('Data evento','date',today())+tf('Nuove unità','numerator')+tf('Vecchie unità','denominator')+tf('Riferimento evento','reference')+docs()+ck('Confermo l’identità invariata dello strumento e la neutralità documentata.','confirmSameIdentity')+ck('Confermo l’assenza di conguagli monetari e frazioni liquidate.','confirmNoCash'))));
 }
 function exchangeRecord(t,spin){
  const header=dl([['Data',date(t.date)],['Rapporto',t.numerator+':'+t.denominator],['Riferimento',t.reference],['Fonte',t.source],['Motivazione',t.reason]]);
  const body=t.legs.map(l=>{
   const values=[['Quantità originaria',number(l.sourceQuantity)],['Quantità ricevuta',number(l.receivedQuantity)],['Costo attribuito',money(spin?l.allocatedCost:l.transferredCost)],['Documento',l.documentRef],['Documento fiscale',t.fiscalEvidence.find(x=>x.depositId===l.depositId)?.documentRef??'Non documentato']];
   if(spin)values.push(['Quantità originaria dopo',number(l.sourceQuantityAfter)],['Costo originario dopo',money(l.sourceCostAfter)]);
   return record(deposit(l.depositId),dl(values));
  }).join('');
  return record(instrument(t.fromInstrumentId)+' → '+instrument(t.toInstrumentId),header+body);
 }
 function bootRecord(t){
  const header=dl([['Data evento',date(t.date)],['Data accredito',date(t.settlementDate??t.date)],['Rapporto',t.numerator+':'+t.denominator],['Riferimento',t.reference],['Fonte',t.source]]);
  return record(instrument(t.fromInstrumentId)+' → '+instrument(t.toInstrumentId),header+t.legs.map(l=>record(deposit(l.depositId),dl([['Quantità uscita',number(l.sourceQuantity)],['Quantità ricevuta',number(l.receivedQuantity)],['Costo originario',money(l.sourceCost)],['Costo trasferito',money(l.transferredCost)],['Costo attribuito al conguaglio',money(l.cashBasis)],['Costo ricevente dopo',money(l.targetCostAfter)],['Lordo dopo spese',money(l.cash?.gross??'0')],['Ritenuta',money(l.cash?.tax??'0')],['Netto',money(l.cash?.net??'0')],['Risultato economico',money(l.economicResult)],['Documento',l.documentRef],['Riferimento accredito',l.cash?.creditRef??'Non applicabile']]))).join(''));
 }
 function bootFields(id){
  return mergerPositions(id).map(p=>{const k=p.depositId,pre='bt_'+k+'_';
   const body=dl([['Quantità originaria',number(p.qty)],['Costo contabile',money(p.cost)]])+nf('Azioni ricevute',pre+'qty')+nf('Costo trasferito EUR',pre+'transferred')+nf('Costo attribuito al conguaglio EUR',pre+'basis')+tf('Documento evento',pre+'doc')+'<label class="stage-check"><input type="checkbox" name="'+pre+'cash"> Conguaglio monetario ricevuto in questo deposito</label>'+select('Conto accredito',pre+'account',rightsAccounts(k),null,false)+df('Data valuta',pre+'settlement','',false)+nf('Corrispettivo lordo EUR',pre+'proceeds','',false)+nf('Spese EUR',pre+'fees','0',false)+nf('Ritenuta effettiva EUR',pre+'tax','0',false)+nf('Netto accreditato EUR',pre+'net','',false)+tf('Riferimento univoco accredito',pre+'credit','',false)+tf('Ordine fiscale documentato nel rapporto',pre+'sequence','',false)+nf('Costo fiscale precedente EUR',pre+'fiscal_before','',false)+nf('Costo fiscale monetario EUR',pre+'fiscal_removed','',false)+nf('Costo fiscale trasferito EUR',pre+'fiscal_residual','',false)+tf('Base fiscale redditi diversi EUR (con segno)',pre+'other','0',false)+nf('Minusvalenze create EUR',pre+'created','0',false)+nf('Minusvalenze usate EUR',pre+'used','0',false)+tf('Documento fiscale',pre+'fiscal_doc','',false)+'<label class="stage-check"><input type="checkbox" name="'+pre+'ordinary"> Confermo trattamento ordinario documentato per base non nulla</label>';
   return record(deposit(k),body);
  }).join('')||empty('Selezionare un’azione con depositi documentati.');
 }
 function bootForm(){
  mode='boot';const units=data.instruments.filter(i=>i.instrumentType==='Azione'&&i.quotation==='Unità'&&i.currency==='EUR'),optional=(l,k)=>'<label class="stage-check"><input name="'+E(k)+'" type="checkbox">'+E(l)+'</label>';
  const body=select('Azione originaria','fromInstrumentId',instruments(units.filter(i=>mergerPositions(i.id).length)))+select('Azione ricevente','toInstrumentId',instruments(units))+df('Data evento','date',today())+tf('Nuove unità','numerator')+tf('Vecchie unità','denominator')+tf('Riferimento evento','reference')+docs()+'<label class="stage-check"><input name="confirmSettlement" type="checkbox"> Confermo accredito differito effettivo e documentato, con data unica nello stesso anno.</label>'+ck('Confermo ripartizione documentata del costo originario.','confirmDocumentedAllocation')+optional('Confermo che gli accrediti non sono già registrati.','confirmNotPreviouslyRecorded')+optional('Confermo basi fiscali, medesimi intestatari, ordine, ritenute e compensazioni documentati.','confirmDocumentedTreatment')+'<div id="stage-boot-deposits" class="stage-record">'+bootFields(null)+'</div>';
  view(title('Concambio con conguaglio monetario')+block('Dati documentati',form(body)));
 }
 function fractionRecord(t){
  const header=dl([['Data evento',date(t.date)],['Data accredito',date(t.settlementDate??t.date)],['Rapporto raggruppamento',t.numerator+':'+t.denominator],['Riferimento',t.reference],['Fonte',t.source]]);
  return record(instrument(t.instrumentId),header+t.legs.map(l=>record(deposit(l.depositId),dl([['Quantità prima',number(l.quantityBefore)],['Unità ricevute',number(l.quantityAfter)],['Frazione liquidata',l.fractionNumerator+'/'+l.fractionDenominator],['Costo originario',money(l.sourceCost)],['Costo rimosso',money(l.removedCost)],['Costo residuo',money(l.costAfter)],['Lordo dopo spese',money(l.cash?.gross??'0')],['Ritenuta',money(l.cash?.tax??'0')],['Netto',money(l.cash?.net??'0')],['Risultato economico',money(l.economicResult)],['Documento',l.documentRef],['Riferimento accredito',l.cash?.creditRef??'Non applicabile']]))).join(''));
 }
 function fractionFields(id){
  return mergerPositions(id).map(p=>{const k=p.depositId,pre='fr_'+k+'_';
   const body=dl([['Quantità originaria',number(p.qty)],['Costo contabile',money(p.cost)]])+nf('Unità intere ricevute',pre+'qty')+tf('Numeratore frazione (0 se assente)',pre+'num','0')+tf('Denominatore frazione',pre+'den','1')+nf('Costo attribuito alla frazione EUR',pre+'removed')+nf('Costo residuo EUR',pre+'residual')+tf('Documento evento',pre+'doc')+select('Conto accredito (solo se frazione)',pre+'account',rightsAccounts(k),null,false)+df('Data valuta (solo se frazione)',pre+'settlement','',false)+nf('Corrispettivo lordo EUR',pre+'proceeds','',false)+nf('Spese EUR',pre+'fees','0',false)+nf('Ritenuta effettiva EUR',pre+'tax','0',false)+nf('Netto accreditato EUR',pre+'net','',false)+tf('Riferimento univoco accredito',pre+'credit','',false)+tf('Ordine fiscale documentato nel rapporto',pre+'sequence','',false)+nf('Costo fiscale precedente EUR',pre+'fiscal_before','',false)+nf('Costo fiscale rimosso EUR',pre+'fiscal_removed','',false)+nf('Costo fiscale residuo EUR',pre+'fiscal_residual','',false)+tf('Base fiscale redditi diversi EUR (con segno)',pre+'other','0',false)+nf('Minusvalenze create EUR',pre+'created','0',false)+nf('Minusvalenze usate EUR',pre+'used','0',false)+tf('Documento fiscale',pre+'fiscal_doc','',false)+'<label class="stage-check"><input type="checkbox" name="'+pre+'ordinary"> Confermo trattamento ordinario documentato per base non nulla</label>';
   return record(deposit(k),body);
  }).join('')||empty('Selezionare un’azione con depositi documentati.');
 }
 function fractionForm(){
  mode='fraction';const units=data.instruments.filter(i=>i.instrumentType==='Azione'&&i.quotation==='Unità'&&i.currency==='EUR'&&mergerPositions(i.id).length),optional=(l,k)=>'<label class="stage-check"><input name="'+E(k)+'" type="checkbox">'+E(l)+'</label>';
  const body=select('Azione','instrumentId',instruments(units))+df('Data evento','date',today())+tf('Nuove unità','numerator')+tf('Vecchie unità','denominator')+tf('Riferimento evento','reference')+docs()+'<label class="stage-check"><input name="confirmSettlement" type="checkbox"> Confermo accredito differito effettivo e documentato, con data unica nello stesso anno.</label>'+ck('Confermo stesso ISIN e identità documentata.','confirmSameIdentity')+ck('Confermo ricezione delle sole unità intere e liquidazione delle frazioni.','confirmWholeUnits')+optional('Confermo che gli accrediti non sono già registrati.','confirmNotPreviouslyRecorded')+optional('Confermo basi fiscali, medesimi intestatari, ordine, ritenute e compensazioni documentati.','confirmDocumentedTreatment')+'<div id="stage-fraction-deposits" class="stage-record">'+fractionFields(null)+'</div>';
  view(title('Liquidazione delle frazioni')+block('Dati documentati',form(body)));
 }
 function capitalRecord(t){
  const header=dl([['Data evento',date(t.date)],['Data accredito',t.status==='pending'?'Da incassare':date(t.settlementDate??t.date)],['Riferimento',t.reference],['Fonte',t.source],['Motivazione',t.reason]]);
  return record(instrument(t.instrumentId),header+t.legs.map(l=>record(deposit(l.depositId),dl([['Conto',lookup(inv().accounts,l.accountId)],['Quantità invariata',number(l.quantity)],['Lordo',money(l.gross)],['Ritenuta registrata',t.status==='pending'?'Non ancora registrata':money(l.tax)],[t.status==='pending'?'Credito documentato':'Netto',money(l.net)],['Costo residuo',money(l.costAfter)],['Rif. accredito',l.creditRef??'Da documentare'],...(l.claimRef?[['Rif. credito',l.claimRef]]:[]),['Documento',l.documentRef],['Documento fiscale',t.fiscalEvidence.find(x=>x.depositId===l.depositId)?.documentRef??'Non documentato']]))).join('')+(t.status==='pending'?action('Registra incasso','capital-receive','data-id="'+t.legs[0].id+'"'):''));
 }
 function capitalReceiptForm(id){
  mode='capital-receive';const t=data.capitalReturns.find(x=>x.legs[0].id===id&&x.status==='pending');if(!t)throw Error('Credito non più pendente.');
  const fields='<input type="hidden" name="eventId" value="'+E(String(id))+'">'+df('Data accredito effettivo','date',today())+docs()+t.legs.map(l=>record(deposit(l.depositId),dl([['Conto',lookup(inv().accounts,l.accountId)],['Credito atteso',money(l.gross)],['Rif. credito',l.claimRef]])+nf('Netto effettivamente ricevuto EUR','received_'+l.depositId)+nf('Ritenuta effettiva EUR','tax_'+l.depositId,'0')+tf('Riferimento accredito','credit_'+l.depositId))).join('')+ck('Confermo l’incasso integrale documentato di tutti i crediti.','confirmReceipt');
  view(title('Incasso del credito di capitale')+block('Dati documentati',form(fields)));
 }
 function capitalFields(id){
  const pending=mode==='capital-pending';
  return mergerPositions(id).map(p=>{
   const k=p.depositId,dep=inv().deposits.find(x=>x.id===k),links=inv().accountLinks.filter(x=>x.intermediary_id===dep?.intermediary_id&&x.fiscal_relationship_id===dep?.fiscal_relationship_id),accounts=inv().accounts.filter(a=>a.currency==='EUR'&&links.some(x=>x.account_id===a.id)).map(a=>[a.id,a.name]);
   const body=dl([['Quantità attuale',number(p.qty)],['Costo contabile',money(p.cost)]])+select('Conto di accredito','account_'+k,accounts)+nf('Lordo EUR','gross_'+k)+(pending?'':nf('Ritenuta effettiva EUR','tax_'+k,'0')+nf('Netto accreditato EUR','net_'+k))+nf('Costo residuo documentato EUR','residual_'+k)+tf('Documento del rimborso','document_'+k)+tf(pending?'Riferimento univoco credito':'Riferimento univoco accredito','credit_'+k)+nf('Costo fiscale precedente EUR','fiscal_out_'+k)+nf('Costo fiscale residuo EUR','fiscal_retained_'+k)+nf('Capitale restituito EUR','fiscal_return_'+k)+tf('Documento fiscale','fiscal_ref_'+k)+ck('Il documento attesta restituzione di solo capitale, medesimi intestatari, imponibili, ritenute e minusvalenze create/usate pari a zero.','zero_'+k);
   return record(deposit(k),body);
  }).join('')||empty('Selezionare uno strumento con posizioni aperte e depositi documentati.');
 }
 function capitalForm(kind='capital'){
  mode=kind;const pending=kind==='capital-pending';const units=data.instruments.filter(i=>i.quotation==='Unità'&&i.currency==='EUR'&&mergerPositions(i.id).length),optional=(l,k)=>'<label class="stage-check"><input name="'+E(k)+'" type="checkbox">'+E(l)+'</label>';
  const body=select('Strumento','instrumentId',instruments(units))+df('Data evento','date',today())+(pending?ck('Confermo il credito maturato documentato, non ancora incassato.','confirmPending'):df('Data accredito effettivo (se diversa)','settlementDate','',false)+optional('Confermo data dell’accredito differito documentata.','confirmSettlement'))+tf('Riferimento evento','reference')+docs()+ck('Confermo quantità invariata.','confirmQuantityUnchanged')+ck('Confermo la riduzione del costo documentata.','confirmCapitalReduction')+ck('Confermo che l’accredito non è già registrato.','confirmNotPreviouslyRecorded')+'<div id="stage-capital-deposits" class="stage-record">'+capitalFields(null)+'</div>';
  view(title(pending?'Credito di capitale da incassare':'Rimborso parziale di capitale')+block('Dati documentati',form(body)));
 }
 const rightsLabels={exercise:'Esercizio',sale:'Vendita',expiry:'Scadenza'};
 function rightsRecord(t){
  const header=dl([['Assegnazione',date(t.allocationDate)],['Scadenza',date(t.expiryDate)],['Riferimento',t.reference],['Rapporto assegnazione',t.terms.allocationNumerator+':'+t.terms.allocationDenominator],['Rapporto esercizio',t.terms.exerciseNumerator+':'+t.terms.exerciseDenominator],['Prezzo sottoscrizione',money(t.terms.subscriptionPrice)]]);
  const body=t.legs.map(l=>record(deposit(l.depositId),dl([['Diritti assegnati',number(l.rightsReceived)],['Costo attribuito',money(l.rightsCostAllocated)],['Azioni dopo',number(l.shareQuantityAfter)],['Costo azioni dopo',money(l.shareCostAfter)],['Diritti residui',number(l.rightsQuantityAfter)],['Costo diritti residui',money(l.rightsCostAfter)],['Risultato economico ante imposte',money(l.economicResultBeforeTax)],['Stato',({closed:'Chiuso',open:'Aperto',expiry_unconfirmed:'Scadenza non documentata'})[l.disposition]??'Da verificare']])+l.actions.map(a=>record(rightsLabels[a.type]+' · '+date(a.date),dl([['Riferimento',a.reference],...(a.settlementDate?[['Data valuta',date(a.settlementDate)]]:[]),['Quantità',number(a.quantity)],['Costo rimosso',money(a.costRemoved)],['Netto',money(a.net)],['Risultato economico',money(a.economicResult)],['Documento',a.documentRef]]))).join(''))).join('');
  return record(instrument(t.instrumentId)+' · '+instrument(t.rightsInstrumentId),header+body);
 }
 function rightsAccounts(k){const dep=inv().deposits.find(x=>x.id===k),links=inv().accountLinks.filter(x=>x.intermediary_id===dep?.intermediary_id&&x.fiscal_relationship_id===dep?.fiscal_relationship_id);return inv().accounts.filter(a=>a.currency==='EUR'&&links.some(l=>l.account_id===a.id)).map(a=>[a.id,a.name]);}
 function rightsFields(id){
  return mergerPositions(id).map(p=>{const k=p.depositId;
   return record(deposit(k),dl([['Azioni attuali',number(p.qty)],['Costo contabile',money(p.cost)]])+nf('Diritti assegnati','rights_received_'+k)+nf('Costo azioni residuo EUR','rights_retained_'+k)+nf('Costo attribuito ai diritti EUR','rights_cost_'+k)+tf('Documento assegnazione','rights_doc_'+k)+nf('Costo fiscale precedente EUR','rights_fiscal_before_'+k,'',false)+nf('Costo fiscale azioni residuo EUR','rights_fiscal_retained_'+k,'',false)+nf('Costo fiscale diritti EUR','rights_fiscal_cost_'+k,'',false)+tf('Documento fiscale assegnazione','rights_fiscal_doc_'+k,'',false)+'<div id="stage-rights-actions-'+k+'"></div>'+action('Aggiungi esercizio','rights-add-exercise','data-id="'+k+'"')+action('Aggiungi vendita','rights-add-sale','data-id="'+k+'"')+action('Aggiungi scadenza','rights-add-expiry','data-id="'+k+'"'));
  }).join('')||empty('Selezionare un’azione con depositi documentati.');
 }
 function addRightsAction(k,type){
  const target=app.querySelector('#stage-rights-actions-'+k);if(!target||target.children.length>=60)return;
  const j=++rightsCounter,p='ra_'+j+'_';
  let body=df('Data evento',p+'date',today())+tf('Ordine nel giorno',p+'sequence',String(target.children.length+1))+nf('Quantità diritti',p+'quantity')+tf('Riferimento evento',p+'reference')+tf('Documento evento',p+'document');
  if(type!=='expiry')body+=df('Data valuta',p+'settlement',today())+select('Conto monetario',p+'account',rightsAccounts(k))+nf('Spese EUR',p+'fees','0')+(type==='exercise'?nf('Azioni ricevute',p+'shares')+nf('Corrispettivo sottoscrizione EUR',p+'payment')+nf('Addebito netto EUR',p+'net'):nf('Corrispettivo vendita lordo EUR',p+'proceeds')+nf('Ritenuta effettiva EUR',p+'tax','0')+nf('Accredito netto EUR',p+'net'));
  body+=nf('Costo fiscale diritti consumati EUR',p+'fiscal_removed','',false)+(type==='exercise'?nf('Costo fiscale azioni aggiunto EUR',p+'fiscal_added','',false):'')+(type!=='exercise'?tf('Base fiscale redditi diversi EUR (con segno)','ra_'+j+'_fiscal_other','0',false)+nf('Minusvalenze create EUR',p+'fiscal_created','0',false)+nf('Minusvalenze utilizzate EUR',p+'fiscal_used','0',false)+'<label class="stage-check"><input type="checkbox" name="'+p+'ordinary_other"> Confermo trattamento ordinario dei redditi diversi documentato</label>':'')+tf('Documento fiscale evento',p+'fiscal_doc','',false)+action('Rimuovi evento','rights-remove','data-id="'+j+'"');
  target.insertAdjacentHTML('beforeend','<div class="stage-record" data-rights-row="'+j+'" data-deposit="'+k+'" data-type="'+type+'">'+record(rightsLabels[type],body)+'</div>');PortfolioControls.mount(target.lastElementChild);
 }
 function rightsForm(){
  mode='rights';rightsCounter=0;
  const shares=data.instruments.filter(i=>i.instrumentType==='Azione'&&i.currency==='EUR'&&i.quotation==='Unità'&&mergerPositions(i.id).length),rights=data.instruments.filter(i=>i.instrumentType==='Diritto di opzione'&&i.currency==='EUR'&&i.quotation==='Unità');
  const optional=(l,k)=>'<label class="stage-check"><input name="'+E(k)+'" type="checkbox">'+E(l)+'</label>';
  const body=select('Azione originaria e sottoscritta','instrumentId',instruments(shares))+select('Diritto di opzione','rightsInstrumentId',instruments(rights))+df('Data assegnazione','allocationDate',today())+df('Data scadenza','expiryDate',today())+tf('Diritti assegnati','allocationNumerator')+tf('Per azioni detenute','allocationDenominator')+tf('Nuove azioni','exerciseNumerator')+tf('Per diritti esercitati','exerciseDenominator')+nf('Prezzo unitario sottoscrizione EUR','subscriptionPrice')+tf('Riferimento aumento capitale','reference')+docs()+ck('Confermo assegnazione gratuita documentata.','confirmFreeAllocation')+ck('Confermo che la sottoscrizione riguarda la stessa azione.','confirmSameShare') +optional('Confermo regolamenti differiti effettivi e documentati nello stesso anno.','confirmSettlement')+optional('Confermo che i flussi monetari non sono già registrati.','confirmNotPreviouslyRecorded')+optional('Dispongo di evidenze per tutti gli eventi: basi concordanti, medesimi intestatari, trattamento fiscale e compensazioni documentati.','confirmDocumentedTreatment')+'<div id="stage-rights-deposits" class="stage-record">'+rightsFields(null)+'</div>';
  view(title('Diritti di opzione')+block('Ciclo documentato',form(body)));
 }
 function mergerPositions(id){return data.positions.filter(p=>p.instrumentId===id&&p.depositId!=null&&/^\d+(?:\.\d+)?$/.test(p.qty)&&/[1-9]/.test(p.qty)).sort((a,b)=>a.depositId-b.depositId);}
 function identityRecord(t){
  const values=t.kind==='ticker'?[['Strumento',instrument(t.subject)],['Ticker precedente',t.oldTicker],['Nuovo ticker',t.newTicker]]:t.kind==='holders'?[['Rapporto',lookup(inv().relationships,t.subject)],['Codice pseudonimo',t.holderRef]]:[['Rapporto precedente',lookup(inv().relationships,t.from)],['Nuovo rapporto',lookup(inv().relationships,t.to)],['Regime precedente',t.fromKey[2]],['Regime successivo',t.toKey[2]],['Intestatari precedenti',t.fromHolder],['Intestatari successivi',t.toHolder]];
  return record(({ticker:'Variazione ticker',holders:'Intestatari documentati',transition:'Transizione rapporto'})[t.kind],dl([['Decorrenza',date(t.effectiveFrom)],...values,['Fonte',t.source],['Motivazione',t.reason]]));
 }
 function identityForm(kind){
  mode=kind;const rels=inv().relationships.map(x=>[x.id,x.name+' · '+x.regime]),ticker=kind==='ticker-record',holders=kind==='holder-record';
  const fields=ticker?select('Strumento','subject',instruments())+tf('Nuovo ticker (maiuscolo)','newTicker')+ck('Confermo stessa quotazione e continuità documentata; nessun cambio ISIN.','confirmSameListing'):holders?select('Rapporto fiscale','subject',rels)+tf('Codice pseudonimo (H-...)','holderRef')+ck('Confermo evidenza documentale valida per lo storico.','confirmDocumented'):select('Rapporto da chiudere','subject',rels)+select('Nuovo rapporto già censito','to',rels)+'<label class="stage-check"><input name="confirmZeroClosure" type="checkbox"> Attesto chiusura documentata senza attività, saldi o residui fiscali.</label>';
  view(title(ticker?'Cambio ticker':holders?'Intestatari documentati':'Transizione di rapporto')+block('Dati documentati',form(df('Decorrenza','effectiveFrom',today())+fields+docs())));
 }
 function mergerFields(id){
  const spin=mode==='spinoff';
  return mergerPositions(id).map(p=>{
   const k=p.depositId;
   const body=dl([['Quantità attuale',number(p.qty)],['Costo contabile',money(p.cost)]])+nf('Quantità ricevuta','received_'+k)+nf(spin?'Costo attribuito documentato EUR':'Costo trasferito documentato EUR','cost_'+k)+(spin?nf('Costo originario residuo EUR','source_cost_after_'+k):'')+tf('Documento dell’evento','document_'+k)+nf('Costo fiscale precedente EUR','fiscal_out_'+k)+(spin?nf('Costo fiscale residuo EUR','fiscal_retained_'+k):'')+nf('Costo fiscale attribuito EUR','fiscal_in_'+k)+tf('Documento fiscale','fiscal_ref_'+k)+ck('Il documento attesta imposte, imponibile e minusvalenze create/usate pari a zero.','zero_'+k)+ck('Confermo continuità fiscale documentata e medesimi intestatari.','continuity_'+k);
   return record(deposit(k),body);
  }).join('')||empty('Selezionare uno strumento con posizioni aperte e depositi documentati.');
 }
 function mergerForm(kind='merger'){
  mode=kind;const spin=kind==='spinoff',identity=kind==='identity',units=data.instruments.filter(i=>i.quotation==='Unità'&&(!identity||i.instrumentType==='Azione'&&i.currency==='EUR'));
  const body=select('Strumento originario','fromInstrumentId',instruments(units.filter(i=>mergerPositions(i.id).length)))+select('Strumento ricevente','toInstrumentId',instruments(units))+df('Data evento','date',today())+(identity?tf('Documento cambio ISIN','identityDocument')+ck('Confermo identità economica invariata e successione 1:1.','confirmSameEconomicInstrument'):tf('Nuove unità','numerator')+tf('Vecchie unità','denominator'))+tf('Riferimento evento','reference')+docs()+ck('Confermo assenza di conguaglio monetario.','confirmNoCash')+ck('Confermo continuità del costo contabile.','confirmCostContinuity')+(spin?ck('Confermo quantità originaria invariata.','confirmSourceQuantityUnchanged'):'')+'<div id="stage-merger-deposits" class="stage-record">'+mergerFields(null)+'</div>';
  view(title(identity?'Successione di identità (ISIN)':spin?'Scissione / spin-off':'Fusione con concambio')+block('Dati documentati',form(body)));
 }
 const labels={isin_quote:'ISIN quotazione',market_url:'Pagina mercato',ter:'TER (frazione)',coupon_rate:'Tasso annuo (frazione)',asset_class:'Classe',structure:'Struttura',coupons_per_year:'Cedole annue',maturity_date:'Scadenza',accrual_start:'Godimento',issue_price:'Prezzo emissione',nominal_unit:'Taglio nominale',loyalty_rate:'Premio fedeltà (frazione)',early_redemption_date:'Rimborso anticipato',base_index:'Indice base',buy_commission:'Commissione acquisto',sell_commission:'Commissione vendita',whitelist_share:'Quota white list',target_weight:'Peso obiettivo'};
 const decimals=new Set(['ter','coupon_rate','issue_price','nominal_unit','loyalty_rate','base_index','buy_commission','sell_commission','whitelist_share','target_weight']);
 const dates=new Set(['maturity_date','accrual_start','early_redemption_date']);
 function terms(s){
  if(!s)return empty('Nessuna versione.');
  return dl(Object.entries(labels).map(([k,l])=>[l,dates.has(k)?date(s.fields[k]):decimals.has(k)?number(s.fields[k]):s.fields[k]??'Non documentato']))+
   (s.plans.length?'<h3>Piano cedolare</h3>'+s.plans.map(p=>dl([['Dal',date(p.date_from)],['Al (escluso)',date(p.date_to)],['Tasso annuo',number(p.annual_rate)],['Note',p.notes??'—']])).join(''):'');
 }
 function versionView(){
  mode=null;approval=null;
  const r=version,activated=new Set(r.activations.map(a=>a.versionDigest)),latest=r.versions.at(-1),effective=new Map(r.versions.map(v=>[v.effectiveFrom,v]));
  view(title('Condizioni · '+r.ticker)+block('Situazione alla data',dl([['Data',date(r.asOf)],['Operativa',r.operationalVersion?date(r.operationalVersion.effectiveFrom):'Nessuna versione attivata'],['Valorizzazioni',r.valuationBlocked?'Sospese':'Condizioni operative disponibili'],['Integrità anagrafica',r.masterConsistent?'Coerente':'Da riconciliare']])+form(df('Data di riferimento','asOf',r.asOf)+tf('Limite ID audit (facoltativo)','recordedThrough',r.recordedThrough??'',false),'Consulta data').replace('stage-event-form','stage-version-query'))+
   block('Registrazione',r.masterConsistent?(latest?action('Nuova decorrenza','change')+(latest.action!=='baseline'?action('Rettifica ultima versione','correction'):''):action('Documenta base iniziale','baseline')):empty('Riconciliazione obbligatoria.'))+
   block('Versioni documentate',r.versions.map(v=>record(date(v.effectiveFrom)+' · '+({baseline:'Base iniziale',change:'Variazione',correction:'Rettifica'}[v.action]),dl([['Registrata',date(v.recordedAt)],['ID audit',v.auditId],['Fonte',v.source],['Motivazione',v.reason],['Attivazione',activated.has(v.digest)?'Registrata':'Non attivata']])+
    '<details><summary>Condizioni e piano</summary>'+terms(v.snapshot)+'</details>'+
    (!activated.has(v.digest)&&effective.get(v.effectiveFrom)?.digest===v.digest&&r.masterConsistent?action('Richiedi attivazione','activate','data-audit="'+v.auditId+'"'):''))).join('')||empty('Nessuna versione documentata.'))+
   block('Anagrafica originale','<details><summary>Condizioni di riferimento</summary>'+terms(r.master)+'</details>')+block('Indietro',action('Torna agli eventi','overview')));
 }
 async function loadVersion(id,query={}){
  if(H.isLocked())return;H.setLocked(true);app.setAttribute('aria-busy','true');
  try{const q=new URLSearchParams({instrumentId:String(id),...query});version=await get('/versions?'+q);versionView();}
  catch(e){PortfolioUI.notify(e.message,'error');}
  finally{H.setLocked(false);app.removeAttribute('aria-busy');if((location.hash.replace(/^#\/?/,'')||'home')!==H.current())H.load();}
 }
 function planFields(){
  return plans.map((p,j)=>record('Periodo '+(j+1),df('Dal','plan_from_'+j,p.date_from)+df('Al (escluso)','plan_to_'+j,p.date_to)+nf('Tasso annuo','plan_rate_'+j,p.annual_rate)+tf('Note','plan_notes_'+j,p.notes,false)+action('Rimuovi','remove-plan','data-id="'+j+'"'))).join('');
 }
 function versionForm(kind){
  mode=kind;const last=version.versions.at(-1),s=last?.snapshot??version.master;
  plans=s.plans.map(p=>({...p}));
  const body=kind==='baseline'?'<p>La base iniziale acquisisce le condizioni già presenti nell’anagrafica. Documentare una decorrenza che copra lo storico.</p>':
   '<p>Valori frazionari: 0,03 significa 3%. Una variazione registrata non è automaticamente attiva. Le condizioni non supportate restano candidate.</p>'+
   Object.entries(labels).map(([k,l])=>decimals.has(k)?nf(l,k,s.fields[k],false):dates.has(k)?df(l,k,s.fields[k],false):tf(l,k,s.fields[k],false)).join('')+
   '<div class="stage-record"><h3>Piano cedolare completo (solo Step-up)</h3><div id="stage-version-plans">'+planFields()+'</div>'+action('Aggiungi periodo','add-plan')+'</div>';
  view(title(kind==='baseline'?'Base contrattuale iniziale':kind==='correction'?'Rettifica documentale':'Nuove condizioni')+block('Condizioni',form(df('Decorrenza','effectiveFrom',kind==='correction'?last.effectiveFrom:today())+body+docs())));
 }
 function activationForm(v){
  mode='activate';activation=v;
  view(title('Attivazione versione')+block('Condizioni candidate',dl([['Decorrenza',date(v.effectiveFrom)],['Riferimento',v.source]])+terms(v.snapshot)+form(docs()+'<label class="stage-check"><input name="confirmEquivalent" type="checkbox">Se cambia la quotazione, confermo l’equivalenza documentata della serie.</label><p>Il server rifiuta modifiche non supportate e decorrenze incoerenti. Il TER non viene sottratto una seconda volta.</p>')));
 }
 function click(b){
  if(b.dataset.stageAction!=='event-action')return;
  const k=b.dataset.kind,id=Number(b.dataset.id);
  if(k==='event-impact')impactForm();
  else if(k==='impact-page'&&mode==='event-impact')impactView(id);
  else if(k==='event-counterfactual'&&mode==='event-impact')requestCounterfactual();
  else if(k==='transfer')transferForm();
  else if(k==='transfer-basis')basisTransferForm();
  else if(['transfer-open','transfer-receive','transfer-divergence'].includes(k))transferLifecycleForm(k,id);
  else if(k==='split')splitForm();
  else if(['merger','spinoff','identity'].includes(k))mergerForm(k);
  else if(['capital','capital-pending'].includes(k))capitalForm(k);
  else if(k==='capital-receive')capitalReceiptForm(id);
  else if(k==='fraction')fractionForm();
  else if(k==='boot')bootForm();
  else if(['ticker-record','holder-record','relationship-record'].includes(k))identityForm(k);
  else if(k==='rights')rightsForm();
  else if(mode==='rights'&&['rights-add-exercise','rights-add-sale','rights-add-expiry'].includes(k))addRightsAction(id,k.slice('rights-add-'.length));
  else if(mode==='rights'&&k==='rights-remove'){PortfolioControls.close();app.querySelector('[data-rights-row="'+id+'"]')?.remove();}
  else if(k==='versions')loadVersion(id);
  else if(k==='overview'){version=null;mode=null;view(overview());}
  else if(['baseline','change','correction'].includes(k)&&version)versionForm(k);
  else if(k==='activate'&&version){const v=version.versions.find(v=>v.auditId===Number(b.dataset.audit));if(v)activationForm(v);}
  else if(['add-plan','remove-plan'].includes(k)&&['change','correction'].includes(mode)){
   const f=app.querySelector('#stage-event-form');
   plans=readPlans(f,false);if(k==='add-plan'&&plans.length<60)plans.push({date_from:'',date_to:'',annual_rate:'',notes:''});else if(k==='remove-plan')plans.splice(id,1);
   const target=app.querySelector('#stage-version-plans');PortfolioControls.close();target.innerHTML=planFields();PortfolioControls.mount(target);
  }
 }
 function cross(f){
  const a=inv().deposits.find(x=>x.id===Number(f.elements.from.value)),z=inv().deposits.find(x=>x.id===Number(f.elements.to.value));
  return !!a&&!!z&&a.fiscal_relationship_id!==z.fiscal_relationship_id;
 }
 function change(el){
  if(mode==='transfer-open'&&['from','to'].includes(el.name)){const f=el.form,node=f.querySelector('#stage-open-cross'),c=cross(f);node.hidden=!c;for(const k of ['sourceFiscalCost','sourceFiscalRef','confirmSourceFiscalBasis'])f.elements[k].required=c;if(c)f.elements.allowPartial.checked=true;f.elements.allowPartial.disabled=c;}
  if(mode==='boot'&&el.name==='fromInstrumentId'){const target=app.querySelector('#stage-boot-deposits');PortfolioControls.close();target.innerHTML=bootFields(Number(el.value));PortfolioControls.mount(target);}
  if(mode==='fraction'&&el.name==='instrumentId'){const target=app.querySelector('#stage-fraction-deposits');PortfolioControls.close();target.innerHTML=fractionFields(Number(el.value));PortfolioControls.mount(target);}
  if(mode==='rights'&&el.name==='instrumentId'){const target=app.querySelector('#stage-rights-deposits');PortfolioControls.close();target.innerHTML=rightsFields(Number(el.value));PortfolioControls.mount(target);}
  if(mode==='rights'&&el.name==='rightsInstrumentId'){const i=data.instruments.find(x=>x.id===Number(el.value));if(i?.maturityDate&&el.form.elements.expiryDate){el.form.elements.expiryDate.value=date(i.maturityDate);el.form.elements.expiryDate.dispatchEvent(new Event('change',{bubbles:true}));}}
  if(['capital','capital-pending'].includes(mode)&&el.name==='instrumentId'){const target=app.querySelector('#stage-capital-deposits');PortfolioControls.close();target.innerHTML=capitalFields(Number(el.value));PortfolioControls.mount(target);}
  if(['merger','spinoff','identity'].includes(mode)&&el.name==='fromInstrumentId'){const target=app.querySelector('#stage-merger-deposits');PortfolioControls.close();target.innerHTML=mergerFields(Number(el.value));PortfolioControls.mount(target);}
  if(mode==='transfer'&&['from','to'].includes(el.name)){const f=el.form,node=f.querySelector('#stage-cross-fiscal'),c=cross(f);node.hidden=!c;for(const k of ['receivedCost','fiscalBasisRef','confirmFiscalContinuity'])f.elements[k].required=c;}
 }
 const toIso=(v,k)=>{if(!v)return null;const iso=PortfolioControls.isoDate(v);if(!iso)throw Error(k+': data non valida.');return iso;};
 const decimal=(v,k)=>{if(!v)return null;if(!/^\d{1,15}(?:,\d{1,18})?$/.test(v))throw Error(k+': usare il formato italiano senza separatori delle migliaia.');return v.replace(',','.');};
 function readPlans(f,validate=true){
  return plans.map((_,j)=>{const a=f.elements['plan_from_'+j].value,b=f.elements['plan_to_'+j].value,n=f.elements['plan_rate_'+j].value,notes=f.elements['plan_notes_'+j].value;return {date_from:validate?toIso(a,'Dal'):(PortfolioControls.isoDate(a)||a),date_to:validate?toIso(b,'Al'):(PortfolioControls.isoDate(b)||b),annual_rate:validate?decimal(n,'Tasso'):n.replace(',','.'),notes:notes||null};});
 }
 function payload(f){
  const d=new FormData(f),v=k=>String(d.get(k)??'').trim(),n=k=>decimal(v(k),k),day=k=>toIso(v(k),k),id=k=>{if(!/^\d+$/.test(v(k))||!Number.isSafeInteger(Number(v(k)))||Number(v(k))<1)throw Error(k+': intero positivo obbligatorio.');return Number(v(k));};
  const base={source:v('source'),reason:v('reason')};
  if(['ticker-record','holder-record','relationship-record'].includes(mode))return {revision:data.revision,...base,kind:mode==='ticker-record'?'ticker':mode==='holder-record'?'holders':'transition',subject:id('subject'),effectiveFrom:day('effectiveFrom'),...(mode==='ticker-record'?{newTicker:v('newTicker'),confirmSameListing:d.has('confirmSameListing')}:mode==='holder-record'?{holderRef:v('holderRef'),confirmDocumented:d.has('confirmDocumented')}:{to:id('to'),confirmZeroClosure:d.has('confirmZeroClosure')})};
  if(mode==='transfer-basis')return {revision:data.revision,...base,instrumentId:id('instrumentId'),from:id('from'),to:id('to'),date:day('date'),quantity:n('quantity'),cost:n('cost'),sourceRef:v('sourceRef'),receiptRef:v('receiptRef'),sameHolders:d.has('sameHolders'),confirmNoDisposal:d.has('confirmNoDisposal'),basisEvidence:{sourceFiscalCost:n('sourceFiscalCost'),receivedFiscalCost:n('receivedFiscalCost'),sourceBasisRef:v('sourceBasisRef'),receivedBasisRef:v('receivedBasisRef'),treatmentRef:v('treatmentRef'),confirmNoTaxEffect:d.has('confirmNoTaxEffect'),confirmFiscalBasisComplete:d.has('confirmFiscalBasisComplete'),taxWithheld:'0',taxableOther:'0',lossUsed:'0',lossCreated:'0'}};
  if(mode==='transfer-receive'){const t=data.transfers.find(t=>t.out.id===id('transferId'));return {revision:data.revision,...base,kind:'receive',transferId:id('transferId'),date:day('date'),quantity:n('quantity'),cost:n('cost'),receiptRef:v('receiptRef'),confirmReceipt:d.has('confirmReceipt'),...(t?.destinationRelationshipId!=null?{receivedFiscalCost:n('receivedFiscalCost'),fiscalBasisRef:v('fiscalBasisRef'),confirmFiscalContinuity:d.has('confirmFiscalContinuity')}:{})};}
  if(['transfer-open','transfer-divergence'].includes(mode))return {revision:data.revision,...base,...(mode==='transfer-open'?{kind:'open',allowPartial:cross(f)||d.has('allowPartial'),...(cross(f)?{sourceFiscalCost:n('sourceFiscalCost'),sourceFiscalRef:v('sourceFiscalRef'),confirmSourceFiscalBasis:d.has('confirmSourceFiscalBasis')}:{})}:{}),instrumentId:id('instrumentId'),from:id('from'),to:id('to'),date:day('date'),quantity:n('quantity'),cost:n('cost'),sourceRef:v('sourceRef'),sameHolders:d.has('sameHolders'),confirmNoDisposal:d.has('confirmNoDisposal'),...(mode==='transfer-divergence'?{receivedOn:day('receivedOn'),receiptRef:v('receiptRef'),sourceFiscalCost:n('sourceFiscalCost'),receivedFiscalCost:n('receivedFiscalCost'),sourceBasisRef:v('sourceBasisRef'),receivedBasisRef:v('receivedBasisRef')}:{})};
  if(mode==='transfer'){
   if(!d.has('sameHolders')||!d.has('confirmNoDisposal'))throw Error('Conferme documentali obbligatorie.');
   return {revision:data.revision,...base,instrumentId:id('instrumentId'),from:id('from'),to:id('to'),date:day('date'),receivedOn:day('receivedOn'),quantity:n('quantity'),cost:n('cost'),sourceRef:v('sourceRef'),receiptRef:v('receiptRef'),sameHolders:true,confirmNoDisposal:true,...(cross(f)?{receivedCost:n('receivedCost'),fiscalBasisRef:v('fiscalBasisRef'),confirmFiscalContinuity:d.has('confirmFiscalContinuity')}:{})};
  }
  if(mode==='split')return {revision:data.revision,...base,instrumentId:id('instrumentId'),date:day('date'),numerator:id('numerator'),denominator:id('denominator'),reference:v('reference'),confirmNoCash:d.has('confirmNoCash'),confirmSameIdentity:d.has('confirmSameIdentity')};
  if(mode==='boot'){
   const fromInstrumentId=id('fromInstrumentId'),toInstrumentId=id('toInstrumentId'),positions=mergerPositions(fromInstrumentId),documented=d.has('confirmDocumentedTreatment'),fiscalEvidence=[];if(!positions.length)throw Error('Depositi aperti obbligatori.');
   const deposits=positions.map(p=>{const k=p.depositId,pre='bt_'+k+'_',cash=d.has(pre+'cash')?{accountId:id(pre+'account'),settlementDate:day(pre+'settlement'),proceeds:n(pre+'proceeds'),fees:n(pre+'fees'),tax:n(pre+'tax'),net:n(pre+'net'),creditRef:v(pre+'credit')}:null;
    if(!cash&&[pre+'account',pre+'settlement',pre+'proceeds',pre+'net',pre+'credit'].some(x=>v(x)))throw Error('Rimuovere i dati di accredito del deposito senza conguaglio.');
    if(documented){const dep=inv().deposits.find(x=>x.id===k),other=v(pre+'other');fiscalEvidence.push({depositId:k,relationshipId:dep?.fiscal_relationship_id,sequence:id(pre+'sequence'),documentRef:v(pre+'fiscal_doc'),sourceFiscalCost:n(pre+'fiscal_before'),removedFiscalCost:n(pre+'fiscal_removed'),residualFiscalCost:n(pre+'fiscal_residual'),taxableOther:other.startsWith('-')?'-'+decimal(other.slice(1),pre+'other'):n(pre+'other'),taxWithheld:cash?.tax??'0',lossCreated:n(pre+'created'),lossUsed:n(pre+'used'),confirmSameHolders:true,confirmDocumentedTreatment:true,...(d.has(pre+'ordinary')?{treatment:'ordinary_other'}:{})});}
    return {depositId:k,receivedQuantity:n(pre+'qty'),transferredCost:n(pre+'transferred'),cashBasis:n(pre+'basis'),documentRef:v(pre+'doc'),cash};});
   return {revision:data.revision,...base,fromInstrumentId,toInstrumentId,date:day('date'),numerator:id('numerator'),denominator:id('denominator'),reference:v('reference'),confirmDocumentedAllocation:d.has('confirmDocumentedAllocation'),...(d.has('confirmSettlement')?{confirmSettlement:true}:{}),confirmNotPreviouslyRecorded:d.has('confirmNotPreviouslyRecorded'),deposits,...(documented?{fiscalEvidence}:{})};
  }
  if(mode==='fraction'){
   const instrumentId=id('instrumentId'),positions=mergerPositions(instrumentId),documented=d.has('confirmDocumentedTreatment'),fiscalEvidence=[];if(!positions.length)throw Error('Depositi aperti obbligatori.');
   const deposits=positions.map(p=>{const k=p.depositId,pre='fr_'+k+'_',raw=v(pre+'num');if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw)))throw Error('Numeratore frazione non valido.');const fractionNumerator=Number(raw),fractionDenominator=id(pre+'den'),cash=fractionNumerator?{accountId:id(pre+'account'),settlementDate:day(pre+'settlement'),proceeds:n(pre+'proceeds'),fees:n(pre+'fees'),tax:n(pre+'tax'),net:n(pre+'net'),creditRef:v(pre+'credit')}:null;
    if(!cash&&[pre+'account',pre+'settlement',pre+'proceeds',pre+'net',pre+'credit'].some(x=>v(x)))throw Error('Rimuovere i dati di accredito del deposito senza frazione.');
    if(documented){const dep=inv().deposits.find(x=>x.id===k),other=v(pre+'other');fiscalEvidence.push({depositId:k,relationshipId:dep?.fiscal_relationship_id,sequence:id(pre+'sequence'),documentRef:v(pre+'fiscal_doc'),sourceFiscalCost:n(pre+'fiscal_before'),removedFiscalCost:n(pre+'fiscal_removed'),residualFiscalCost:n(pre+'fiscal_residual'),taxableOther:other.startsWith('-')?'-'+decimal(other.slice(1),pre+'other'):n(pre+'other'),taxWithheld:cash?.tax??'0',lossCreated:n(pre+'created'),lossUsed:n(pre+'used'),confirmSameHolders:true,confirmDocumentedTreatment:true,...(d.has(pre+'ordinary')?{treatment:'ordinary_other'}:{})});}
    return {depositId:k,quantityAfter:n(pre+'qty'),fractionNumerator,fractionDenominator,removedCost:n(pre+'removed'),costAfter:n(pre+'residual'),documentRef:v(pre+'doc'),cash};});
   return {revision:data.revision,...base,instrumentId,date:day('date'),numerator:id('numerator'),denominator:id('denominator'),reference:v('reference'),confirmSameIdentity:d.has('confirmSameIdentity'),confirmWholeUnits:d.has('confirmWholeUnits'),...(d.has('confirmSettlement')?{confirmSettlement:true}:{}),confirmNotPreviouslyRecorded:d.has('confirmNotPreviouslyRecorded'),deposits,...(documented?{fiscalEvidence}:{})};
  }
  if(mode==='rights'){
   const instrumentId=id('instrumentId'),rightsInstrumentId=id('rightsInstrumentId'),positions=mergerPositions(instrumentId),documented=d.has('confirmDocumentedTreatment');if(!positions.length)throw Error('Depositi aperti obbligatori.');
   const zero={taxWithheld:'0',taxableCapital:'0',taxableOther:'0',lossCreated:'0',lossUsed:'0'},fiscalEvidence=[];
   const deposits=positions.map(p=>{const k=p.depositId,actionRows=[...f.querySelectorAll('[data-rights-row][data-deposit="'+k+'"]')];const evidence=[];
    const actions=actionRows.map(node=>{const j=node.dataset.rightsRow,type=node.dataset.type,prefix='ra_'+j+'_',a={type,date:day(prefix+'date'),sequence:id(prefix+'sequence'),quantity:n(prefix+'quantity'),reference:v(prefix+'reference'),documentRef:v(prefix+'document')};if(type!=='expiry')Object.assign(a,{settlementDate:day(prefix+'settlement'),accountId:id(prefix+'account'),fees:n(prefix+'fees')},type==='exercise'?{sharesReceived:n(prefix+'shares'),subscriptionAmount:n(prefix+'payment'),netDebit:n(prefix+'net')}:{grossProceeds:n(prefix+'proceeds'),tax:n(prefix+'tax'),netCredit:n(prefix+'net')});if(documented)evidence.push({reference:a.reference,documentRef:v(prefix+'fiscal_doc'),costRemoved:n(prefix+'fiscal_removed'),costAdded:type==='exercise'?n(prefix+'fiscal_added'):'0',...zero,...(type!=='exercise'?{taxableOther:v(prefix+'fiscal_other').startsWith('-')?'-'+decimal(v(prefix+'fiscal_other').slice(1),prefix+'fiscal_other'):n(prefix+'fiscal_other'),taxWithheld:type==='sale'?a.tax:'0',lossCreated:n(prefix+'fiscal_created'),lossUsed:n(prefix+'fiscal_used'),...(d.has(prefix+'ordinary_other')?{treatment:'ordinary_other'}:{})}:{})});return a;});
    const dep=inv().deposits.find(x=>x.id===k);if(documented)fiscalEvidence.push({depositId:k,relationshipId:dep?.fiscal_relationship_id,documentRef:v('rights_fiscal_doc_'+k),sourceFiscalCost:n('rights_fiscal_before_'+k),retainedFiscalCost:n('rights_fiscal_retained_'+k),rightsFiscalCost:n('rights_fiscal_cost_'+k),confirmSameHolders:true,confirmDocumentedTreatment:true,...zero,actions:evidence});
    return {depositId:k,rightsReceived:n('rights_received_'+k),retainedCost:n('rights_retained_'+k),rightsCost:n('rights_cost_'+k),documentRef:v('rights_doc_'+k),actions};});
   return {revision:data.revision,...base,instrumentId,rightsInstrumentId,allocationDate:day('allocationDate'),expiryDate:day('expiryDate'),allocationNumerator:id('allocationNumerator'),allocationDenominator:id('allocationDenominator'),exerciseNumerator:id('exerciseNumerator'),exerciseDenominator:id('exerciseDenominator'),subscriptionPrice:n('subscriptionPrice'),reference:v('reference'),confirmFreeAllocation:d.has('confirmFreeAllocation'),confirmSameShare:d.has('confirmSameShare'),...(d.has('confirmSettlement')?{confirmSettlement:true}:{}),confirmNotPreviouslyRecorded:d.has('confirmNotPreviouslyRecorded'),deposits,...(documented?{fiscalEvidence}:{})};
  }
  if(mode==='capital-receive'){const eventId=id('eventId'),t=data.capitalReturns.find(x=>x.legs[0].id===eventId&&x.status==='pending');if(!t)throw Error('Credito non più pendente.');return {revision:data.revision,...base,kind:'receive',eventId,date:day('date'),confirmReceipt:d.has('confirmReceipt'),receipts:t.legs.map(l=>({depositId:l.depositId,net:n('received_'+l.depositId),tax:n('tax_'+l.depositId),creditRef:v('credit_'+l.depositId)}))};}
  if(['capital','capital-pending'].includes(mode)){
   const pending=mode==='capital-pending',instrumentId=id('instrumentId'),positions=mergerPositions(instrumentId);if(!positions.length)throw Error('Depositi aperti obbligatori.');
   const deposits=positions.map(p=>{const k=p.depositId;return {depositId:k,accountId:id('account_'+k),gross:n('gross_'+k),tax:pending?'0':n('tax_'+k),net:pending?n('gross_'+k):n('net_'+k),costAfter:n('residual_'+k),documentRef:v('document_'+k),...(pending?{claimRef:v('credit_'+k)}:{creditRef:v('credit_'+k)})};});
   const fiscalEvidence=positions.map(p=>{const k=p.depositId,dep=inv().deposits.find(x=>x.id===k);if(!dep||!d.has('zero_'+k))throw Error('Conferme fiscali obbligatorie per ogni deposito.');return {depositId:k,relationshipId:dep.fiscal_relationship_id,documentRef:v('fiscal_ref_'+k),sourceFiscalCost:n('fiscal_out_'+k),residualFiscalCost:n('fiscal_retained_'+k),capitalReturned:n('fiscal_return_'+k),taxWithheld:'0',taxableCapital:'0',taxableOther:'0',lossCreated:'0',lossUsed:'0',confirmSameHolders:true,confirmCapitalOnly:true};});
   return {revision:data.revision,...base,instrumentId,date:day('date'),...(pending?{confirmPending:d.has('confirmPending')}:v('settlementDate')?{settlementDate:day('settlementDate'),confirmSettlement:d.has('confirmSettlement')}:{}) ,reference:v('reference'),confirmQuantityUnchanged:d.has('confirmQuantityUnchanged'),confirmCapitalReduction:d.has('confirmCapitalReduction'),confirmNotPreviouslyRecorded:d.has('confirmNotPreviouslyRecorded'),deposits,fiscalEvidence};
  }
  if(['merger','spinoff','identity'].includes(mode)){
   const spin=mode==='spinoff',identity=mode==='identity';
   const from=id('fromInstrumentId'),to=id('toInstrumentId'),positions=mergerPositions(from);if(from===to||!positions.length)throw Error('Strumenti distinti e depositi aperti obbligatori.');
   const deposits=positions.map(p=>({depositId:p.depositId,receivedQuantity:n('received_'+p.depositId),...(spin?{allocatedCost:n('cost_'+p.depositId),sourceCostAfter:n('source_cost_after_'+p.depositId)}:{documentedCost:n('cost_'+p.depositId)}),documentRef:v('document_'+p.depositId)}));
   const fiscalEvidence=positions.map(p=>{const k=p.depositId,dep=inv().deposits.find(x=>x.id===k);if(!dep||!d.has('zero_'+k)||!d.has('continuity_'+k))throw Error('Conferme fiscali obbligatorie per ogni deposito.');return {depositId:k,relationshipId:dep.fiscal_relationship_id,documentRef:v('fiscal_ref_'+k),sourceFiscalCost:n('fiscal_out_'+k),...(spin?{sourceFiscalCostAfter:n('fiscal_retained_'+k)}:{}),receivedFiscalCost:n('fiscal_in_'+k),taxWithheld:'0',realizedTaxable:'0',lossCreated:'0',lossUsed:'0',confirmContinuity:true,confirmSameHolders:true};});
   return {revision:data.revision,...base,fromInstrumentId:from,toInstrumentId:to,date:day('date'),numerator:identity?1:id('numerator'),denominator:identity?1:id('denominator'),...(identity?{eventKind:'identity_successor',identityDocument:v('identityDocument'),confirmSameEconomicInstrument:d.has('confirmSameEconomicInstrument')}:{}) ,reference:v('reference'),confirmNoCash:d.has('confirmNoCash'),confirmCostContinuity:d.has('confirmCostContinuity'),...(spin?{confirmSourceQuantityUnchanged:d.has('confirmSourceQuantityUnchanged')}:{}) ,deposits,fiscalEvidence};
  }
  const common={revision:version.revision,instrumentId:version.instrumentId,...base};
  if(mode==='activate')return {...common,versionDigest:activation.digest,confirmEquivalent:d.has('confirmEquivalent')};
  if(mode==='baseline')return {...common,action:mode,effectiveFrom:day('effectiveFrom')};
  const fields={};for(const k of Object.keys(labels))fields[k]=decimals.has(k)?n(k):dates.has(k)?day(k):v(k)||null;
  return {...common,action:mode,effectiveFrom:day('effectiveFrom'),fields,plans:readPlans(f)};
 }
 function previewView(p,canCommit=true){
  let details='';
  if(mode==='transfer-divergence')details=dl([['Strumento',instrument(p.instrumentId)],['Costo economico',money(p.economicCost)],['Base fiscale di provenienza',money(p.sourceFiscalCost)],['Base fiscale ricevuta',money(p.receivedFiscalCost)],['Differenza fiscale',money(p.fiscalDifference)],['Differenza dal costo economico',money(p.differenceFromEconomic)],['Fiscalità','Non determinata']])+(p.blockers??[]).map(b=>'<p role="status">'+E(b)+'</p>').join('');
  else if(['transfer-open','transfer-receive'].includes(mode))details=dl([['Strumento',instrument(p.payload.instrumentId)],['Origine',deposit(p.payload.from)],['Destinazione',deposit(p.payload.to)],['Uscita',date(p.payload.date)],['Ricezione',p.payload.status==='pending'?'Non ancora documentata':date(p.payload.receivedOn)],['Quantità',number(p.payload.quantity)],['Costo conservato',money(p.payload.cost)],['Flusso monetario','0,00 €']])+p.after.filter(x=>x.instrumentId===p.payload.instrumentId).map(x=>record(deposit(x.depositId),dl([['Quantità dopo',number(x.qty)],['Costo dopo',money(x.cost)]]))).join('')+(p.payload.lifecycle===2?receiptDetails(p.payload,p.transit):'')+(p.payload.status==='pending'?'<p>La quantità e il costo residui restano nel patrimonio complessivo. La valorizzazione completa è sospesa fino alla ricezione integrale.</p>':'');
  else if(mode==='transfer-basis')details=dl([['Strumento',instrument(p.payload.instrumentId)],['Origine',deposit(p.payload.from)],['Destinazione',deposit(p.payload.to)],['Data',date(p.payload.date)],['Quantità',number(p.payload.quantity)],['Costo economico',money(p.payload.cost)],['Costo fiscale di provenienza',money(p.payload.basisEvidence.sourceFiscalCost)],['Costo fiscale ricevuto',money(p.payload.basisEvidence.receivedFiscalCost)],['Documento trattamento',p.payload.basisEvidence.treatmentRef],['Flusso monetario','0,00 €']])+'<p>Le vendite successive richiedono un’evidenza fiscale coerente con la base documentata. Nuovi acquisti e altri eventi che modificano la posizione sono bloccati fino alla chiusura.</p>';
  else if(mode==='transfer')details=dl([['Origine',deposit(p.payload.from)],['Destinazione',deposit(p.payload.to)],['Uscita',date(p.payload.date)],['Ricezione',date(p.payload.receivedOn??p.payload.date)],['Quantità',number(p.payload.quantity)],['Costo trasferito',money(p.payload.cost)],['Flusso monetario','0,00 €']])+p.after.filter(x=>x.instrumentId===p.payload.instrumentId).map(x=>record(deposit(x.depositId),dl([['Quantità dopo',number(x.qty)],['Costo dopo',money(x.cost)]]))).join('');
  else if(mode==='split')details=dl([['Rapporto',p.payload.numerator+':'+p.payload.denominator],['Data',date(p.payload.date)]])+p.payload.legs.map(l=>record(deposit(l.depositId),dl([['Quantità prima',number(l.before)],['Quantità dopo',number(l.after)],['Costo invariato',money(l.cost)]]))).join('');
  else if(['ticker-record','holder-record','relationship-record'].includes(mode)){
   details=identityRecord(p.event)+(p.blockers??[]).map(b=>'<p role="status">'+E(b)+'</p>').join('');
   if(mode==='relationship-record')details+=dl([['Data chiusura',date(p.checks.cutoff)],['Posizioni aperte',p.checks.positions.length],['Stato fiscale',p.checks.fiscalStatus],['Fiscalità del nuovo regime',p.checks.destinationFiscalSupported?'Supportata nel perimetro amministrato':'Non supportata dal motore fiscale attuale']])+p.checks.balances.map(a=>dl([['Conto',lookup(inv().accounts,a.accountId)],['Saldo',money(a.value)],['Stato',a.status]])).join('');
  }
  else if(mode==='boot'){
   details=bootRecord(p)+dl([['Totale lordo',money(p.gross)],['Ritenute',money(p.taxRecorded)],['Netto',money(p.net)],['Fiscalità',p.fiscal?.ready?'Documentata e riconciliata':'Non determinata'],['Quadratura conti',p.cashReady?'Verificata':'Da riconciliare']])+(p.fiscal?.projection??[]).map(r=>record(r.operation+' · '+deposit(r.depositId),dl([['Imposta effettiva',money(r.actual)],['Minusvalenze create',money(r.created)],['Minusvalenze usate',money(r.used)]]))).join('')+p.cashChecks.map(c=>record(lookup(inv().accounts,c.accountId),dl([['Saldo prima',money(c.before)],['Saldo dopo',money(c.after)],['Quadratura',c.verified?'Verificata':'Da riconciliare']]))).join('')+'<p>Il conguaglio è un flusso per i titoli, non un apporto al patrimonio. Rendimenti individuali sospesi senza valore di mercato del concambio.</p>';
  }
  else if(mode==='fraction'){
   details=fractionRecord(p)+dl([['Totale lordo',money(p.gross)],['Ritenute',money(p.taxRecorded)],['Netto',money(p.net)],['Fiscalità',p.fiscal?.ready?'Documentata e riconciliata':'Non determinata'],['Quadratura conti',p.cashReady?'Verificata':'Da riconciliare']])+ (p.fiscal?.projection??[]).map(r=>record('Fiscalità · '+deposit(r.depositId),dl([['Imposta effettiva',money(r.actual)],['Minusvalenze create',money(r.created)],['Minusvalenze usate',money(r.used)]]))).join('')+p.cashChecks.map(c=>record(lookup(inv().accounts,c.accountId),dl([['Saldo prima',money(c.before)],['Saldo dopo',money(c.after)],['Quadratura',c.verified?'Verificata':'Da riconciliare']]))).join('')+'<p>Il rimborso della frazione è un flusso per i titoli, non un apporto al patrimonio. Serie di riferimento sospesa nel periodo dell’evento.</p>';
  }
  else if(mode==='rights'){
   details=rightsRecord(p)+dl([['Ciclo',p.completeLifecycle?'Chiuso':'Non chiuso'],['Fiscalità',p.fiscal?.ready?'Documentata, non certificata':'Non determinata'],['Quadratura conti',p.cashReady?'Verificata':'Da riconciliare']])+ (p.fiscal?.reconciliation?record('Zainetto fiscale',p.fiscal.projection.filter(r=>r.components.length).map(r=>dl([['Evento',r.operation],['Data',date(r.fiscalDate)],['Ritenuta effettiva',money(r.actual)],['Minusvalenze create',money(r.created)],['Minusvalenze usate',money(r.used)]])).join('')):'')+p.cashChecks.map(c=>record(lookup(inv().accounts,c.accountId)+' · '+date(c.date),dl([['Saldo prima',money(c.before)],['Saldo dopo',money(c.after)],['Quadratura',c.verified?'Verificata':'Da riconciliare']]))).join('')+'<p>Rendimenti individuali sospesi senza valore di mercato del flusso non monetario.</p>';
  }
  else if(mode==='capital-receive'){
   details=capitalRecord(p.event)+p.cashChecks.map(c=>record(lookup(inv().accounts,c.accountId),dl([['Saldo ricostruito prima',money(c.before)],['Saldo ricostruito dopo',money(c.after)],['Quadratura',c.verified?'Verificata':'Da riconciliare']]))).join('')+'<p>La ricezione non modifica nuovamente il costo di carico.</p>';
  }
  else if(['capital','capital-pending'].includes(mode)){
   const pending=p.creditStatus==='pending';
   details=dl([['Strumento',instrument(p.instrumentId)],['Data evento',date(p.date)],['Data accredito',pending?'Da incassare':date(p.settlementDate??p.date)],[pending?'Credito documentato':'Lordo',money(p.gross)],['Ritenuta',pending?'Non ancora registrata':money(p.taxRecorded)],['Netto incassato',pending?'Non ancora incassato':money(p.net)],['Costo complessivo dopo',money(p.costAfter)]])+p.legs.map(l=>record(deposit(l.depositId),dl([['Quantità invariata',number(l.quantity)],['Costo precedente',money(l.sourceCost)],['Costo residuo',money(l.costAfter)],['Conto',lookup(inv().accounts,l.accountId)],[pending?'Credito documentato':'Netto',money(l.net)]]))).join('')+p.cashChecks.map(c=>record(lookup(inv().accounts,c.accountId),dl([['Saldo ricostruito prima',money(c.before)],['Saldo ricostruito dopo',money(c.after)],['Quadratura',c.verified?'Verificata':'Da riconciliare']]))).join('')+(pending?'<p>Nessun incasso o ritenuta effettiva registrati. Il costo viene ridotto alla data evento; la valorizzazione completa resta sospesa.</p>':'<p>Il capitale restituito è un flusso positivo per i titoli, non un apporto esterno al patrimonio. Trattamento fiscale documentato, non certificato.</p>');
  }
  else if(['merger','spinoff','identity'].includes(mode)){
   const spin=mode==='spinoff';
   details=dl([['Origine',instrument(p.fromInstrumentId)],['Destinazione',instrument(p.toInstrumentId)],['Data',date(p.date)],['Rapporto',p.numerator+':'+p.denominator],['Flusso monetario','0,00 €'],['Fiscalità','Caso documentato, non certificato']]);
   details+=p.legs.map(l=>{
    const values=[['Quantità originaria',number(l.sourceQuantity)],['Quantità ricevuta',number(l.receivedQuantity)],['Costo attribuito',money(spin?l.allocatedCost:l.transferredCost)],['Posizione ricevente dopo',number(l.targetQuantityAfter)],['Costo ricevente dopo',money(l.targetCostAfter)]];
    if(spin)values.push(['Quantità originaria dopo',number(l.sourceQuantityAfter)],['Costo originario dopo',money(l.sourceCostAfter)]);
    return record(deposit(l.depositId),dl(values));
   }).join('');
   details+='<p>Rendimenti individuali sospesi in assenza del valore di mercato del flusso. Il costo contabile non viene utilizzato come prezzo.</p>';
  }
  else if(mode==='activate')details=dl([['Versione',date(activation.effectiveFrom)],['Serie precedente',p.payload.oldKey??'Non disponibile'],['Serie nuova',p.payload.newKey??'Non disponibile']])+terms(activation.snapshot);
  else details=terms(p.after)+'<p>La registrazione documentale non attiva la versione.</p>';
  view(title('Anteprima evento')+block('Controlli del server',details+'<p>Non ancora salvato.</p>')+ (canCommit?block('Conferma','<form id="stage-event-confirm" class="stage-form">'+ck('Confermo i dati, la fonte documentale e l’operazione.','confirm')+'<div class="actions"><button class="btn primary" type="submit">Salva nella copia v3</button>' +btn('Annulla','cancel')+'</div></form>'):block('Solo anteprima','<p>Salvataggio non autorizzato: evento incompleto, fiscalità o saldo non riconciliati, oppure conferme mancanti.</p>'+action('Torna agli eventi','overview'))));
 }
 async function submit(f){
  if(H.isLocked())return;
  if(mode==='event-impact'&&f.id==='stage-event-form'){await requestImpact(f);return;}
  if(f.id==='stage-version-query'){
   try{const day=toIso(f.elements.asOf.value,'Data di riferimento');if(!day)throw Error('Data obbligatoria.');const cutoff=f.elements.recordedThrough.value.trim();if(cutoff&&!/^\d+$/.test(cutoff))throw Error('ID audit non valido.');await loadVersion(version.instrumentId,{asOf:day,...(cutoff?{recordedThrough:cutoff}:{})});}catch(e){PortfolioUI.notify(e.message,'error');}return;
  }
  if(!['stage-event-form','stage-event-confirm'].includes(f.id))return;
  const confirm=f.id==='stage-event-confirm',url=['transfer','transfer-basis'].includes(mode)?'/security-transfers':['transfer-open','transfer-receive'].includes(mode)?'/transfer-lifecycle':mode==='transfer-divergence'?'/transfer-divergence':mode==='split'?'/corporate':['merger','identity'].includes(mode)?'/mergers':mode==='spinoff'?'/spinoffs':['capital','capital-pending','capital-receive'].includes(mode)?'/capital-returns':mode==='rights'?'/rights':mode==='fraction'?'/fractions':mode==='boot'?'/merger-cash':['ticker-record','holder-record','relationship-record'].includes(mode)?'/identity-records':mode==='activate'?'/version-activation':'/versions';let plan;
  try{if(confirm){if(!approval||!new FormData(f).has('confirm'))throw Error('Conferma obbligatoria.');plan=approval.plan;}else plan=payload(f);}catch(e){PortfolioUI.notify(e.message,'error');return;}
  H.setLocked(true);app.setAttribute('aria-busy','true');
  try{
   if(confirm){const r=await post(url+'/commit',{plan,approval:approval.digest,confirm:true});if(!r.ok||r.status!=='staged')throw Error('Esito non verificabile.');approval=null;PortfolioUI.notify('Evento salvato nella copia v3.');H.setLocked(false);await H.load();}
   else {const r=await post(url+'/preview',{plan});if(mode==='transfer-divergence'){if(r.status!=='preview_only'||r.writeSupported!==false||r.approval!==null)throw Error('Anteprima non disponibile.');approval=null;previewView(r,false);}else if(['ticker-record','holder-record','relationship-record'].includes(mode)){if(r.status!=='preview_only')throw Error('Anteprima non disponibile.');const ready=r.writeSupported===true&&!!r.approval;approval=ready?{plan,digest:r.approval}:null;previewView(r,ready);}else if(mode==='capital-receive'){if(r.status!=='preview_only'||r.writeSupported!==true||!r.approval)throw Error('Anteprima non disponibile.');approval={plan,digest:r.approval};previewView(r);}else if(['rights','fraction','boot'].includes(mode)){if(r.status!=='preview_only'||r.replayVerified!==true)throw Error('Anteprima non disponibile.');const ready=r.writeSupported===true&&r.fiscal?.ready===true&&!!r.approval;approval=ready?{plan,digest:r.approval}:null;previewView(r,ready);}else {if((['merger','spinoff','identity','capital','capital-pending'].includes(mode)?(r.status!=='preview_only'||r.writeSupported!==true||r.fiscal?.ready!==true):r.status!=='ready')||!r.approval)throw Error('Anteprima non disponibile.');approval={plan,digest:r.approval};previewView(r);}}
  }catch(e){if(confirm){approval=null;H.uncertain();view(title('Conferma non verificata')+'<p role="alert">'+E(e.message)+'</p><p>Ricaricare e verificare il registro prima di ripetere una scrittura.</p>');}PortfolioUI.notify(e.message,'error');}
  finally{H.setLocked(false);app.removeAttribute('aria-busy');if((location.hash.replace(/^#\/?/,'')||'home')!==H.current())H.load();}
 }
 return {sections:['eventi'],endpoint:()=>'/events',reset,render,click,change,submit};
};
