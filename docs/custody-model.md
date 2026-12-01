# 9.R.2a — Custodia, rapporti fiscali e migrazione di prova

Stato: fondazione v3 e replay parallelo. NON attivare schema 3 sul servizio attuale. I consumer di produzione restano su v2 e rifiutano intenzionalmente una versione sconosciuta. Non è un'abilitazione multi-deposito dell'interfaccia.

## Modello
- financial_intermediaries: identità esplicita, non derivata da stringhe anagrafiche.
- accounts: conti monetari originali, invariati. cash_account_relationships collega conto e intermediario, con rapporto fiscale opzionale.
- fiscal_relationships: intermediario, regime, identificazione documentata; diversi depositi e conti possono appartenere allo stesso rapporto.
- securities_deposits: deposito titoli, intermediario e rapporto fiscale opzionale. Le FK composite impediscono riferimenti a rapporti di altro intermediario.
- movement_custody: associazione esplicita per singolo movimento, fonte, timestamp e SHA-256 della riga del movimento. Nessuna inferenza dai campi Excel. Assenza di mapping significa sconosciuto. La modifica di una riga invalida il mapping; i dati importati originali restano conservati.
- Posizione: coppia strumento/deposito, non strumento/conto monetario. Un deposito può avere flussi su più conti. Il replay usa il medesimo motore decimale esistente, con chiavi sintetiche interne e conti monetari originali per il risultato di cassa. Aggregazione per strumento solo dopo replay separato. Non può essere venduta una quantità disponibile soltanto in un altro deposito. Mappatura parziale dello storico di uno strumento bloccata; nessun costo viene spostato tra depositi implicitamente. I movimenti di sola cassa non hanno mapping di custodia.

## Migrazione di prova
Node 22 con API node:sqlite backup. Eseguire esclusivamente offline, su archivio v2 e destinazione nuova:
```sh
node tools/stage-custody.js archivio-v2.db nuova-copia-v3.db
```
Apre la sorgente in sola lettura, backup SQLite consistente, crea file esclusivo, verifica integrità e FK, migra la copia in transazione e confronta digest e conteggi di tutte le tabelle preesistenti (incluse importazioni, audit, cache e dispositivi). Esegue replay parallelo e stampa soltanto conteggi. Nessuna sovrascrittura di file, nessun accesso di rete; copia di lavoro contiene dati finanziari in chiaro e va custodita localmente, fuori da Git. In caso di errore elimina la destinazione creata. Rollback di questa fase: mantenere la sorgente v2 intatta e scartare la copia; non si promette downgrade dopo nuove scritture v3.

## Gate prima dell'attivazione
1. Interfaccia e transazioni per censire intermediari/rapporti/depositi e documentare mapping completi; revisioni di relazioni e mapping, audit con attore; nessuna attribuzione automatica dei 213 movimenti storici.
2. Integrare registro movimenti, import/export, liquidità, sintesi, simulazioni, calendario e storico con posizioni per deposito e cash account indipendente. Gestire snapshot e rettifiche. Test multi-deposito end-to-end.
3. Fiscalità: pool per rapporto fiscale, non per conto; trasferimenti minus documentati; evidenze esistenti non vengono automaticamente elevate a certificazione del nuovo rapporto. Regole di validità temporale e revoca delle evidenze. Il replay parallelo non calcola la nuova fiscalità.
4. Versionamento anagrafico e trasferimenti titoli con continuità del costo (9.R.3). Nessun trasferimento titoli sintetico tramite vendita/acquisto.
5. Aggiornare guardie schema, strumenti import/migrazione, cache e API, backup/restore e test reali. Confronto v2/v3 su copia personale prima dell'adozione; nessun deploy o modifica dati personali in 9.R.2a.
6. Verificare limiti dimensionali e memoria nella 9.R.4. Attuali limiti del replay parallelo: 100 strumenti, 2000 movimenti, 2000 righe per relazione; non dichiarato scalabile oltre tali soglie.

La migrazione e i test sintetici non attestano completezza documentale, non risolvono ancora la fiscalità multi-rapporto e non implicano compatibilità di produzione.


## 9.R.2b — Registro documentale di prova

Gestione offline di una copia v3 con `tools/custody-register.js` (non esposto in HTTP). Tre comandi:
```sh
node tools/custody-register.js inventory copia-v3.db
node tools/custody-register.js preview copia-v3.db piano.json
node tools/custody-register.js commit copia-v3.db piano.json APPROVAL
```

Inventario con revisione SHA-256, identificativi di strumenti, conti, movimenti, mapping e relativa revisione. Preparare il piano in locale usando gli identificativi esatti. L'anteprima in transazione read-only restituisce modifiche prima/dopo, posizioni, cassa, lacune e digest di approvazione; non salva. La conferma richiede lo stesso piano, lo stesso archivio e il digest esatto, ricalcola in BEGIN IMMEDIATE e scrive l'intero lotto con audit o annulla tutto. Un nuovo timestamp di registrazione non invalida l'approvazione; una modifica di movimenti/anagrafica/mapping sì. Il piano non va pubblicato o caricato in GitHub: contiene dati personali. Anche inventario e anteprima sono informazioni riservate. Usare un archivio di prova indipendente in una cartella protetta, non un file attivo; il controllo contro PORTAFOGLIO_DB è una protezione aggiuntiva, non prova dell'assenza di altri processi.

Manifesto JSON, esempio sintetico (sostituire tutti gli identificativi e revisioni dai dati locali):
```json
{
  "revision": "REVISIONE_INVENTARIO",
  "actor": "Operatore locale",
  "reason": "Verifica con documentazione",
  "changes": [
    {"kind":"intermediary","action":"upsert","record":{"id":1,"name":"Broker A","source":"Documento A"}},
    {"kind":"relationship","action":"upsert","record":{"id":1,"intermediary_id":1,"name":"Rapporto A","regime":"amministrato","source":"Documento A"}},
    {"kind":"deposit","action":"upsert","record":{"id":1,"intermediary_id":1,"fiscal_relationship_id":1,"name":"Deposito A","source":"Documento A"}},
    {"kind":"account","action":"upsert","record":{"account_id":1,"intermediary_id":1,"fiscal_relationship_id":1,"source":"Documento A"}},
    {"kind":"mapping","action":"upsert","record":{"movement_id":1,"deposit_id":1,"movement_revision":"REVISIONE_MOVIMENTO","source":"Eseguito A"}}
  ]
}
```

L'esempio mapping va esteso a tutti i movimenti dello stesso strumento. Non dedurre associazioni automaticamente. I record possono essere presentati in qualsiasi ordine: la scrittura rispetta le dipendenze. I riferimenti incrociati e nomi duplicati vengono rifiutati. Si possono rettificare denominazione e fonte, non cambiare retroattivamente intermediario, regime o rapporto fiscale; la riconciliazione strutturale e le validità temporali saranno sviluppate nei blocchi successivi. Non si eliminano intermediari/rapporti/depositi/conti; un mapping si può revocare mediante kind=mapping, action=revoke, record con movement_id, movement_revision e source, solo se il replay completo resta coerente. Un deposito non acquisisce automaticamente la certificazione fiscale del conto. L'operatore locale è dichiarato, non autenticato; le API e l'identificazione tramite passkey restano da integrare. L'audit conserva record prima/dopo, fonte, motivazione, operatore e digest di approvazione.

Il limite di 2000 modifiche per lotto e quelli del replay restano provvisori. Nessuna UI o API produttiva v3 attivata; il registro locale costituisce il primo strumento operativo di riconciliazione, da collegare alla PWA dopo l'integrazione dei consumer. Non modificare il database v2 o attivare v3 in produzione.


## 9.R.2c.1 — Registro movimenti e lettura liquidità multi-deposito

Il modulo `lib/custody-accounting.js` utilizza il replay v3, la validazione del registro originale e la ricostruzione dei saldi di liquidità a data valuta alimentata dai flussi effettivi v3. Non chiama il replay v2 per ricostruire la cassa. Ogni flusso è associato una sola volta al conto monetario originario; i costi per deposito non vengono miscelati. La lettura su una data passata esclude le operazioni successive e segnala regolamenti pendenti o date valuta mancanti per compravendite. Non calcola ancora un patrimonio valorizzato a mercato, né certifica i saldi.

Strumento offline (esclusivamente copia v3 indipendente, fuori da Git):
```sh
node tools/custody-accounting.js list copia-v3.db
node tools/custody-accounting.js list copia-v3.db 2026-11-30
node tools/custody-accounting.js preview copia-v3.db operazione.json
node tools/custody-accounting.js commit copia-v3.db operazione.json APPROVAL
```

Esempio sintetico di operazione JSON:
```json
{
  "revision":"REVISIONE_INVENTARIO",
  "depositId":1,
  "actor":"Operatore locale",
  "source":"Eseguito documentato",
  "reason":"Registrazione",
  "fields":{
    "operation_date":"2026-11-30",
    "settlement_date":"2026-12-01",
    "instrument_id":1,
    "account_id":1,
    "operation":"Acquisto",
    "quantity":"2",
    "price":"100.50",
    "commission_eur":"1",
    "tobin_eur":"0",
    "actual_tax_eur":"0"
  }
}
```
Per rettificare aggiungere id e movementRevision restituiti dalla lista; fonte, motivo e deposito sono sempre espliciti. Date ISO e decimali testuali con punto nel formato macchina; la PWA italiana non è ancora collegata. L'imposta ignota rimane null. Il conto monetario va documentato prima delle operazioni con flussi, e deve appartenere allo stesso intermediario del deposito. Frazionamento senza conto ammesso (nessun flusso). Conferma esplicita di eventuale duplicato nel deposito con confirmDuplicate=true. Sequenza esplicita facoltativa; il replay completo verifica anche le conseguenze sui movimenti successivi. Non si possono modificare i movimenti esclusivamente monetari con questo strumento.

Il commit riesegue l'anteprima in BEGIN IMMEDIATE; modifica/inserisce la riga e il mapping insieme, verifica la revisione effettiva, controlla FK e confronto del replay, conserva prima/dopo e attore dichiarato in audit. Le correzioni di movimenti importati staccano i risultati Excel attivi, conservando i riferimenti precedenti nell'audit e le celle originali. Dalla 9.R.2c.1 la revisione di una riga importata include anche cached_json; eventuali mapping di prova prodotti con il digest precedente devono essere riconfermati attraverso il registro documentale, non aggiornati automaticamente. I moduli v2 di registro movimenti e liquidità rifiutano esplicitamente le operazioni dirette su schema v3 (la funzione di ricostruzione saldi accetta flussi v3 espliciti).

Limiti: scritture dei movimenti monetari v3, sintesi a mercato, simulazioni, fiscalità multi-rapporto, calendario, storico, import/export e UI/API restano da integrare. L'identità operatore è dichiarata offline, non autenticata. Nessun aggiornamento dello schema attivo, nessuna migrazione di un archivio personale, nessun deploy. I file locali e le risposte degli strumenti contengono dati riservati: custodirli senza caricarli in repository o log.


## 9.R.2c.2 — Liquidità, sintesi e simulazioni multi-deposito

Nuovi strumenti esclusivamente locali per la copia v3, non endpoint produttivi:
```sh
node tools/custody-finance.js cash copia-v3.db
node tools/custody-finance.js cash-preview copia-v3.db piano.json
node tools/custody-finance.js cash-commit copia-v3.db piano.json APPROVAL
node tools/custody-finance.js summary copia-v3.db
node tools/custody-finance.js summary copia-v3.db 2026-11-30
node tools/custody-finance.js simulation-list copia-v3.db
node tools/custody-finance.js simulate copia-v3.db scenario.json
```

Per liquidità usare la revisione restituita da cash, attore dichiarato, fonte e motivazione:
```json
{"revision":"REVISIONE_CASSA","actor":"Operatore locale","source":"Estratto conto","reason":"Giroconto documentato","request":{"action":"event","operation":"Trasferimento interno","date":"2026-11-30","accountId":1,"destinationId":2,"amount":"50"}}
```
Eventi supportati: Versamento, Prelievo, Trasferimento interno (due gambe), Interessi conto, Commissione/Spesa, Imposta di bollo. Restano le regole del registro v2 (movimenti monetari alla stessa data operazione/valuta, EUR, importi positivi, imposta esplicita o ignota per interessi, conferma duplicati). Per rettifica usare id/revision dell'evento restituito da cash; per creazione conto usare request.action=account con name, openingBalance/openingDate facoltativi insieme, intermediaryId e fiscalRelationshipId opzionale a livello del piano. Le rettifiche del conto richiedono id/revision e conservano i legami storici. Associazioni monetarie esistenti devono essere documentate. Anteprima **rollback-only**, richiede copia scrivibile: esegue le stesse scritture in BEGIN IMMEDIATE e le annulla, non è una connessione query_only. La conferma ricalcola su stessa revisione, comprese osservazioni e audit rilevante, e scrive con audit. Nessuna variazione delle posizioni titoli consentita. Non usare sulla copia attiva o un archivio condiviso.

Sintesi: posizioni distinte per deposito, quantità/costi e valori aggregati per strumento, allocazione per classe e politica versionata; stesso motore quotazioni del riepilogo v2 con chiusura esatta e base raw obbligatorie. Dati mancanti non sostituiti con quotazioni di altre sedute. Valori parziali espliciti. Totale nullo con saldi mancanti, flussi non attribuiti, date valuta di compravendita ignote o pendenti. Nessuna certificazione di completezza; tasse e rendimenti non prodotti da questa vista finché non integrati. Sessioni del calendario supportato (2023–2027); la data predefinita resta la seduta precedente secondo il calendario conservativo esistente.

Simulazioni: aggiungere depositId alla richiesta del simulatore esistente e selezionare un conto monetario EUR documentato dello stesso intermediario. Il costo e le disponibilità di vendita appartengono solo al deposito selezionato. Riuso del calcolo contabile/decimale, budget, ipotesi fiscali, rateo, cambio, rendimento lordo a scadenza; mai aggiornamento di pool reali. Allocazione titoli aggregata su tutti i depositi; per lo strumento negoziato l'ipotesi di prezzo si applica a tutte le quantità aggregate, non soltanto al deposito selezionato; gli altri titoli richiedono valori disponibili e quantità uguali alla sessione. Proiezione monetaria non disponibile se presenti altri regolamenti pertinenti, valuta mancante, flussi non attribuiti o saldo/imposta ignoti. Non è previsione completa dei flussi futuri. Le commissioni configurate rimangono suggerimenti. Scenario read-only, non converte automaticamente in movimento. La fiscalità è ancora ipotetica e non multi-rapporto.

Restano: integrazione fiscale 9.R.2d, calendario/storico/rendimenti/import/export e diagnostica v3 9.R.2e, API/UI autentiche e migrazione reale 9.R.2f. Trasferimenti titoli, validità storiche delle relazioni, archivi grandi, cash in valuta e regolamenti monetari asincroni rimangono da affrontare. Nessuna attivazione dello schema v3 nel servizio.


## 9.R.2d.1 — Fiscalità per rapporto documentato

Il motore fiscale condivide il calcolo e la validazione delle basi con lo schema v2, ma riceve flussi e costi dal replay v3. Il rapporto titoli deriva dal deposito documentato, non dal conto monetario. Un rapporto amministrato noto ma senza saldo iniziale documentato non blocca un altro rapporto; un rapporto ignoto con evento potenzialmente rilevante può bloccare i pool che potrebbero essere interessati. I regimi dichiarativo/gestito e ignoto non ricevono stime automatiche amministrate. Imposte effettive e flussi contabili sono conservati. Evidenze e saldi v2/importati restano separati, non sono automaticamente certificati nel v3.

Comandi offline sulla copia v3:
```sh
node tools/custody-fiscal.js list copia-v3.db
node tools/custody-fiscal.js list copia-v3.db 2026-11-30
node tools/custody-fiscal.js save copia-v3.db documento.json
```

Per registrare una base documentata usare action=evidence, id movimento, movementFingerprint e revision restituiti dalla lista (revision null per nuovo record), data fiscale ISO, sequence ordine fiscale documentato, kind/treatment coerenti, capital/other/adjustment secondo le regole del motore, whiteListShare quando necessaria, actor, source, reason, confirm=true. L'ordine fiscale è univoco nella data e nel rapporto, anche per depositi differenti. Evidenze con ordine duplicato vengono invalidate; eventi ignoti precedono quelli documentati della stessa data. Il fingerprint comprende la catena contabile del deposito, celle archiviate, mapping e relazione documentale. Una rettifica precedente invalida le evidenze interessate.

Per il saldo di chiusura documentato usare action=scope, id rapporto, relationshipFingerprint, snapshotFingerprint e revision dalla lista, asOf data del saldo di chiusura, losses [{year,remaining}] (residui normalizzati al 26%, non imposte risparmiate), actor, source, reason, confirm=true. Saldo nullo/assente non equivale a zero; losses=[] è un saldo zero esplicitamente documentato. Le annualità mantengono le scadenze originarie. Il fingerprint del saldo lega anche le revisioni delle evidenze rilevanti alla data: modifiche precedenti possono richiedere nuova conferma. La revisione dell'intero contesto del rapporto impedisce la conferma da una lista superata. Audit separato custody_fiscal_evidence/custody_fiscal_scope; scritture transazionali, nessuna modifica alle imposte registrate, ai movimenti o alle celle Excel.

Periodo e aliquote rimangono quelli verificati nel motore precedente (2021–2026), non estesi per ipotesi. La validità delle relazioni è ancora statica. Non si presume trasferibilità delle minusvalenze: trasferimenti documentati, chiusura/riapertura e conservazione annualità dovranno essere affrontati in 9.R.2d.2, con evidenze dei due intermediari e riconciliazione. Nessuna attestazione fiscale professionale, nessuna API/PWA v3 attivata, nessun accesso al patrimonio reale.


## 9.R.2d.2 — Trasferimento documentato del residuo fiscale

Riferimento normativo: art. 6, comma 5, D.Lgs. 461/1997 (Normattiva, testo vigente consultato il 01/12/2026; https://www.normattiva.it/atto/caricaDettaglioAtto?atto.articolo.numero=6&atto.codiceRedazionale=097G0497&atto.dataPubblicazioneGazzetta=1998-01-03&tipoDettaglio=singolavigenza). La funzione registra esclusivamente il caso prudenziale di chiusura di un rapporto amministrato e trasferimento documentato dell'intero residuo ancora utilizzabile a un altro rapporto amministrato con gli stessi intestatari. Non invia disposizioni agli intermediari e non verifica autonomamente l'autenticità dei documenti o l'intestazione.

```sh
node tools/custody-fiscal.js list copia-v3.db
node tools/custody-fiscal.js transfer copia-v3.db trasferimento.json
```

Campi del JSON: fingerprint (transferFingerprint dalla lista attuale), from e to (ID distinti dei rapporti), closedOn e receivedOn (ISO, ricezione effettiva non futura), losses (year, remaining testuale normalizzato al 26%, strettamente positivo, elenco completo e non scaduto), certificateRef, closureRef, receiptRef (riferimenti documentali), sameHolders=true, actor, reason, confirm=true. L'operatore deve confrontare i dati con i documenti originali. Non caricare il JSON o i riferimenti in GitHub.

Entrambi i rapporti richiedono saldi iniziali documentati precedenti alla propria data di trasferimento. Il replay verifica la corrispondenza esatta dell'intero residuo alla chiusura, azzera il rapporto chiuso e mantiene il residuo non disponibile durante il transito. L'accredito a fine giornata di ricezione conserva l'annualità originaria, non genera realizzi, imposte o movimenti di cassa, ed è utilizzabile dagli eventi successivi. Eventi potenzialmente compensabili nella data di ricezione non supportati (ordine intraday da documentare); residui scaduti durante il transito non supportati. Il calcolo storico può mostrare lo stato in_transit per date fra chiusura e ricezione, ma la registrazione richiede la ricezione già confermata. Le due gambe sono ricalcolate e confermate insieme in transazione; duplicati di rapporti/documenti e trasferimenti parziali o concatenati non sono ammessi in questa versione.

L'audit custody_fiscal_transfer è separato dagli eseguiti. Se cambiano le evidenze rilevanti, entrambi i pool vengono bloccati, non riaccreditati. Re-conferma di termini invariati mediante transferId e revision correnti più tutti gli altri campi; non modifica gli importi o le date originarie. Una correzione che cambia anche le certificazioni iniziali, o una variazione sostanziale del trasferimento, richiede una futura procedura di riconciliazione congiunta: i saldi iniziali coinvolti non sono rettificabili individualmente. Limite esplicito, non aggirare modificando direttamente SQLite. Casi di revoca senza chiusura, trasferimento verso dichiarativo, successione, cambio intestazione, catene e trasferimenti in attesa di conferma della ricezione restano da modellare. Periodo 2021–2026. Nessuna attivazione produttiva.


## 9.R.2e.1 — Calendario finanziario multi-deposito

Il calendario v3 legge il replay contabile per deposito e i flussi effettivi per conto monetario. Nessun movimento creato da una previsione. I flussi effettivi riportano ID movimento, deposito (anche ignoto), rapporto fiscale, conto e data valuta; una riga di incasso è conteggiata una sola volta. Il termine "recorded" significa movimento con valuta trascorsa, non conferma indipendente dell'accredito. I flussi netti ignoti rimangono nulli.

Proiezioni generate dallo stesso motore contrattuale del calendario precedente: quantità nominale attuale per deposito, piano cedolare fisso/step-up, date TARGET indicative, rimborso, condizioni variabili/indicizzate e premi condizionali. Nessun diritto al premio presunto. Importi sospesi quando custodia o regolamenti non confermati; anche una posizione chiusa contabilmente ma non regolata genera un avviso. Posizioni aperte oltre scadenza segnalate senza sintetizzare rimborsi. I movimenti candidati a riconciliazione sono dello stesso deposito e della stessa data di pagamento/contratto; non certificano la corrispondenza. Le previsioni candidate sono escluse dai totali.

Annunci originali e manuali rimangono a livello strumento, raggruppati per tipo normalizzato e data, con tutte le evidenze distinte. Collegamenti alle previsioni di più depositi non moltiplicano le fonti o gli importi. Gli annunci senza evento contrattuale noto generano eventi indicativi senza importo, soltanto per posizioni aperte; discordanza entro sette giorni da una previsione dello stesso tipo è segnalata senza generare una seconda previsione. La regola dei sette giorni è diagnostica, non prova dell'identità dell'evento. Nessun automatismo per dividendi futuri o rivalutazioni non documentate. Totali riferiti soltanto agli eventi presenti, non a tutti i possibili proventi; le lacune producono un totale non disponibile con parziale esplicito.

CLI locale:
```sh
node tools/custody-calendar.js list copia-v3.db
node tools/custody-calendar.js list copia-v3.db 2026-12-01 2027-12-31
node tools/custody-calendar.js save copia-v3.db annuncio.json
```
JSON: instrumentId, date ISO futura o odierna, type, notes (fonte documentale), actor, reason, confirm=true; per rettifica id e revision dalla lista. Annunci originali protetti; deduplica semantica a livello strumento; audit con operatore dichiarato. Nessun importo arbitrario, nessun edit delle quantità, delle basi fiscali o dei movimenti. Limiti: 100 strumenti, 2000 movimenti, 2000 annunci originali per intervallo, 5000 eventi proiettati, intervallo massimo 10 anni; le proiezioni usano quantità correnti, non ricostruiscono automaticamente diritti storici o futuri dopo operazioni non registrate. CLI e schema v3 restano in prova; UI e API da integrare in 9.R.2f. Storico, rendimenti, import/export e qualità v3 rimangono aperti.


## 9.R.2e.2 — Storico e rendimenti multi-deposito

Il modulo portfolio-history espone reportCustody, separato da report v2. Usa replayCustody una sola volta fino alla chiusura richiesta, quantità accumulate per strumento/deposito, flussi effettivi una sola volta, chiusure esatte verificate raw, cambio e rateo/CI documentati. Perimetri portfolio (titoli + cassa), securities, class:CHIAVE, instrument:ID, deposit:ID (soli titoli, non cassa), position:ID_STRUMENTO:ID_DEPOSITO. Nessuna attribuzione implicita di custodia: se un movimento non mappato può appartenere al deposito selezionato, la serie e il rendimento di quel perimetro non sono completi. Regolamenti mancanti o pendenti sospendono i valori v3 interessati; anche il calcolo dei rendimenti v2 è protetto contro date valuta mancanti precedenti all'inizio. Nessun prezzo interpolato o sostituito con una seduta diversa.

Il motore comune performanceReport calcola XIRR ACT/365, risultato economico e TWR. Per i perimetri titoli v3, aggregazione soltanto dei flussi appartenenti al perimetro, senza sommare le percentuali dei singoli depositi. Il netto effettivo viene dal ledger; il netto stimato è separato, con eventuali stime di custody-fiscal. Solo versamenti e prelievi sono flussi esterni del patrimonio completo; i giroconti sono verificati e non sono apporti. I saldi iniziali di tutti i conti devono coprire il periodo; movimenti non assegnati, imposte effettive mancanti e trasferimenti non riconciliati bloccano i risultati pertinenti. Gross ed estimated del patrimonio completo non disponibili senza serie coerenti distinte. I valori complessivi restano provvisori; nessun TWR esatto con flussi senza checkpoint pre-flusso documentati, nessuna deduzione di ordine intraday. Eventuali spese non attribuite restano escluse dai perimetri titoli e segnalate. Posizioni chiuse per deposito (cumulate, non per singolo ciclo). Osservazioni Excel separate; riferimento raw EUR unitario non total-return, nessuna equivalenza automatica con benchmark.

```sh
node tools/custody-history.js copia-v3.db 2026-01-02 2026-11-30 deposit:1 monthly
node tools/custody-history.js copia-v3.db 2026-01-02 2026-11-30 portfolio monthly
```

Solo lettura sulla copia v3, nessuna API di produzione. Limiti invariati: 132 punti, 10 anni di intervallo, calendario di mercato supportato, 100 strumenti e conti, 2000 movimenti; le serie possono contenere lacune. Rimangono da realizzare checkpoint attestati, benchmark total-return, gestione degli eventi societari straordinari, serie patrimoniali lorda/stimata, riconciliazione reale e integrazione UI/API. Dati personali non inclusi nei test.


## 9.R.2e.3 — Import/export incrementale v3

Modello CSV/XLSX testuale con intestazioni precedenti e due colonne finali obbligatorie: deposito_id e fonte_documentale. Formato date gg/mm/aaaa e decimali con virgola, separatore CSV punto e virgola. Stesso parser limitato a 512 KiB, 250 righe per lotto, controllo espansione ZIP, dimensioni e formule XLSX. Nessun caricamento del workbook storico come lotto incrementale. Il file contiene dati personali e deve restare fuori da Git.

```sh
node tools/custody-exchange.js info copia-v3.db
node tools/custody-exchange.js template-xlsx copia-v3.db modello-v3.xlsx
node tools/custody-exchange.js preview copia-v3.db movimenti.csv meta.json
node tools/custody-exchange.js commit copia-v3.db movimenti.csv meta.json APPROVAL
node tools/custody-exchange.js export copia-v3.db movements
```

meta.json contiene actor (operatore dichiarato) e reason (motivazione documentale). Ogni movimento titoli richiede deposito esistente e fonte; il conto monetario è obbligatorio per i flussi e deve essere documentato presso lo stesso intermediario. Sequenza giornaliera univoca. Duplicati conservativamente rilevati per data, strumento, operazione, quantità, prezzo, importo e deposito; acquisti identici in depositi distinti non sono duplicati. I duplicati legittimi nello stesso deposito richiedono il registro di singole operazioni, non aggirare il controllo del lotto. Le associazioni storiche mancanti non vengono inferite. Movimenti di sola cassa restano nel registro dedicato; adattatori per estratti conto e import di giroconti sono ancora aperti.

Anteprima in sola lettura e approvazione vincolata al file, alla revisione completa della custodia, all'operatore, alla motivazione e al contenuto elaborato. Il commit riesegue l'intero replay in BEGIN IMMEDIATE; movimenti, mapping e audit custody_import sono atomici, SHA del file e riferimenti a riga/movimento preservati. La modifica delle relazioni dopo l'anteprima invalida l'approvazione. Nessuna scrittura sul v2, nessuna attivazione produttiva.

Report CSV: template, movements, positions, fiscal, custody, settings; i report hanno colonne aggiuntive, non sono lotti reimportabili. Le cifre mancanti rimangono vuote, i decimali italiani sono testuali, le celle a rischio formula vengono neutralizzate in CSV. Esportazione non equivale a backup integrale, né a certificazione fiscale. Rimangono da realizzare backup cifrato ripristinabile, adattatori broker specifici, esportazione completa XLSX e collaudo con patrimonio reale. Nessuna API pubblicata per il v3.


## 9.R.2e.4 — Diagnostica v3

inspectCustody in lib/data-quality.js riutilizza le verifiche di qualità del v2 con adattatori espliciti v3. Undici aree, snapshot in transazione di lettura unica, controlli indipendenti. La nuova area custodia verifica associazioni mancanti, parziali e obsolete, collegamenti incoerenti a conti/intermediari, rapporti fiscali non documentati. Controlli contabili e fiscali dipendenti dal replay sono non disponibili se il replay fallisce; l'assenza di un risultato non diventa esito positivo. Coperture riferite a denominatori espliciti, nessuna attestazione di completezza. Origine importazioni, audit dei lotti, trasferimenti fiscali, calendario e storico v3 verificati con campioni limitati. I collegamenti alle schermate sono riferimenti destinati alla futura integrazione, non attestazione che la PWA operativa supporti già v3.

```sh
node tools/custody-quality.js copia-v3.db
```

La diagnostica non modifica movimenti, audit, relazioni, prezzi o certificazioni. Non ripara automaticamente l'archivio. Rimangono obbligatori riconciliazione reale, UI/API v3, autenticazione, persistenza remota, ripristino e collaudo operativo; i limiti sono esposti separatamente. Nessuna pubblicazione o attivazione dello schema v3 sull'archivio personale.


## 9.R.2f.1 — Trasporto HTTP autenticato, solo copia locale

Nuovo namespace /api/v3, montato solo quando PORTAFOGLIO_V3_STAGE_DB indica una copia SQLite v3 indipendente, in modalità --locale (DEV) con RP_ID=localhost e ORIGIN=http://localhost:PORT. Su Render o in modalità non locale l'attivazione viene rifiutata. Nessuna rotta v2 viene reindirizzata. Il percorso v3 non deve coincidere con PORTAFOGLIO_DB (anche inode), non può essere un symlink/hardlink, e la sostituzione del file dopo l'avvio è rifiutata. Usare percorso assoluto canonico in una cartella locale protetta; non condividere la copia con altri processi e non usarla come archivio personale attivo. Controlli integrità/FK all'avvio, schema e identità del file a ogni apertura, query_only per letture, foreign_keys e trusted_schema=OFF. Questi controlli non proteggono da un amministratore locale che manipola il filesystem tra verifiche.

Esempio PowerShell (solo copia di prova, con Node 22 compatibile):
```powershell
$env:PORTAFOGLIO_V3_STAGE_DB = 'C:\percorso\copia-v3.db'
npm run locale
```
Le passkey di localhost sono legate a localhost. Occorre una passkey locale registrata tramite la procedura esistente, non una sessione simulata. I test HTTP creano sessioni sintetiche nel processo di test (non un endpoint di bypass); prova end-to-end di WebAuthn reale su browser separata, ancora da effettuare.

Le rotte GET /api/v3/{status,custody,instruments,movements,liquidity,summary,simulation,fiscal,calendar,portfolio-history,settings,exchange,quality} leggono esclusivamente la copia v3. GET exchange/export/{template,template-xlsx,movements,positions,fiscal,custody,settings} restituisce allegato. POST custody, movements e liquidity usano rispettivamente /preview con {plan} e /commit con {plan,approval,confirm:true}. Il piano ha gli stessi campi del corrispondente strumento offline, ma senza actor. POST fiscal, fiscal/transfer e calendar ricevono i documenti senza actor e con confirm:true. POST instruments/settings ricevono {plan,confirm:true}; POST simulation riceve scenario e resta in sola lettura. POST exchange/preview usa {format,data,reason}, exchange/commit aggiunge approval e confirm:true. Il server determina date di elaborazione e autore; i client non possono impostarli arbitrariamente. Le risposte rimangono nello schema dei motori v3, non sono reinterpretate come risposte v2.

Autenticazione: l'actor è passkey:SHA256(identificativo credenziale verificata), derivato dopo verifica WebAuthn e conservato nella sessione server. Non equivale a identità anagrafica certificata. Il client non può dichiarare l'actor. Anche anagrafica e impostazioni registrano tale valore nell'audit delle scritture v3. L'anteprima resta legata alla credenziale e alle revisioni; un'altra credenziale non può confermarla. Il router rifiuta host/origine non attesi, richieste cross-site, scritture senza Origin esatto, sessioni scadute e formati non JSON; limite 750 KiB senza decompressione HTTP, soglia RSS 350 MiB, un'operazione alla volta e 120 richieste/minuto per processo locale. Nessuna cache HTTP dei dati. Le anteprime monetarie richiedono connessione scrivibile ma vengono annullate. Non si introduce un token amministrativo o bypass di login. Restano da verificare gestione credenziali persistenti, revoca effettiva, backup e ripristino in fase 10.

Anagrafica v3: lettura dei dati master indipendente dal riepilogo v2, posizione aggregata e dettaglio depositi se disponibili; se il replay è incompleto, la consultazione resta disponibile con valuationStatus=unavailable, non una posizione zero. Scritture mantengono le protezioni contrattuali preesistenti. UI v3, migrazione/reconciliation su copia reale, collaudo operativo e attivazione non effettuati da questo sottoblocco.


## 9.R.2f.2a — Shell PWA v3, sintesi, custodia e qualità dati

Interfaccia locale separata /v3, accessibile dal pulsante Prova v3 del gestionale esistente soltanto se PORTAFOGLIO_V3_STAGE_DB è configurato e il server avviato in modalità locale. Le risorse /v3, /v3.js e /v3.css richiedono sessione con actor passkey verificato. Nessuna risorsa v3 esposta quando la configurazione è assente. Nessun fallback verso API v2, nessuna migrazione automatica; l'utente può ritornare esplicitamente alla vista v2. La shell non installa un secondo manifest PWA, né conserva dati finanziari in localStorage. Tema e controlli condivisi con v2.

Viste implementate: sintesi patrimoniale (importi mancanti espliciti, copertura, dettaglio depositi, allocazione), qualità dati (controlli, anomalie e limiti) e custodia. Custodia: creazione/rettifica intermediari, rapporti fiscali, depositi e associazioni dei conti; legami storici immutabili mostrati in lettura; selezione del rapporto compatibile con l'intermediario; associazione/revoca in lotto di tutto lo storico di un titolo. Le fonti devono essere esplicite; nessuna assegnazione automatica. Anteprima con confronto prima/dopo, conferma documentale, approvazione vincolata dal server, nessuna scrittura in anteprima. Cambi schermata eliminano bozze/approvazioni; richieste di lettura superate annullate e risposte tardive scartate. Esito di conferma incerto: ricaricare e verificare prima di ripetere una scrittura. Nessun retry automatico dei commit. Date gg/mm/aaaa, orari 24h Europe/Rome, importi italiani, selettori personalizzati, tema chiaro/scuro. Nessuna certificazione di completezza.

Collaudo browser con motori v3 reali su fixture in memoria e server HTTP di test, separato dal collaudo autenticato del router. Test di WebAuthn reale sul server locale e prova su archivio personale ancora da effettuare. Le schermate operative rimanenti non sono ancora collegate alla shell: anagrafica strumenti, movimenti, liquidità, simulazioni (9.R.2f.2b), fiscalità, calendario, storico (9.R.2f.2c), impostazioni e import/export (9.R.2f.2d). Seguiranno migrazione e collaudo 9.R.2f.3. Non attivare v3 in produzione.


## 9.R.2f.2b — Schermate operative v3

La shell locale /v3 estende la navigazione a sette viste, con griglia adattiva. Il modulo privato v3-operations.js condivide i controlli, formattatori e feedback della shell. Strumenti: dettaglio delle posizioni per deposito e anagrafica, condizioni cedolari e intervalli step-up, rettifica delle condizioni solo se il backend la consente; per strumenti collegati è modificabile esclusivamente la denominazione. Movimenti: registro, creazione/rettifica, operazioni supportate dal motore, selezione di un deposito documentato e del conto EUR associato allo stesso intermediario, data valuta facoltativa, costi e imposte effettive senza imputazione automatica. Liquidità: saldi, conti iniziali, eventi monetari e giroconti atomici; revisioni e fonti documentali obbligatorie. Anteprime di movimenti e liquidità con digest lato server, conferma separata; le anteprime monetarie usano rollback e non persistono modifiche. Simulazioni: quantità o budget, condizioni ipotizzate, imposta esplicita o base fiscale, posizione, saldi e allocazione; nessuna modifica al registro.

I decimali sono acquisiti con virgola, senza separatori delle migliaia, convertiti in stringhe esatte per le API; date in gg/mm/aaaa mediante PortfolioControls. Importi ignoti distinti dallo zero, nessuna deduzione di imposta. Forme di rettifica storica che richiedono versionamento rimangono bloccate. Navigazione senza fallback v2; le bozze non persistono, non vengono effettuati retry automatici di scritture con esito incerto. I moduli fiscali, calendario e rendimenti, impostazioni e scambio dati rimangono da integrare nelle successive viste. Nessuna attivazione produttiva.


## 9.R.2f.2c — Interfaccia fiscale, calendario e rendimenti

La shell /v3 estende la navigazione a dieci viste. Il modulo v3-analysis.js mostra rapporti fiscali autonomi, residui per annualità e scadenza, imposte registrate e calcolate separate, evidenze e trasferimenti documentati; i riepiloghi annuali sono somme parziali accompagnate dalle coperture. Moduli documentali per saldi di chiusura, basi e ordine fiscale, ricezione integrale e riconferma di trasferimenti. Nessun aggiornamento arbitrario di zainetti. Le scritture fiscali sono limitate alle condizioni già validate dal backend e richiedono conferma esplicita; le correzioni sostanziali di trasferimenti e i regimi non supportati rimangono bloccati.

Calendario: periodo selezionabile, incassi registrati distinti dalle previsioni, annunci raggruppati per strumento, creazione/rettifica di annunci manuali, segnalazioni e coperture. Storico: scelta del periodo, della frequenza, del perimetro e del riferimento unitario non total-return; grafico con lacune non interpolate, valori puntuali, XIRR/TWR e risultati nei tre modi contabili distinti, posizioni chiuse per deposito. Le osservazioni Excel non sono utilizzate come conferma delle serie ricostruite. La geometria del grafico è soltanto presentazione; i calcoli finanziari provengono dal server. Date italiane, decimali con virgola, controlli condivisi, paginazione delle evidenze fiscali e delle previsioni. Nessun salvataggio automatico o fallback v2.

Collaudo browser previsto su fixture v3 con motori effettivi: saldo fiscale documentato, annuncio manuale, filtro storico per deposito, separazione modalità rendimento e layout adattivo. Non equivale a verifica fiscale del patrimonio reale, né ad attivazione produttiva. Restano impostazioni/import-export, migrazione, versionamento, scalabilità e convergenza Excel/SQLite.


## 9.R.2f.2d — Impostazioni e import/export v3

La shell locale espone dodici viste; il modulo v3-settings.js visualizza versioni attive e programmate, politiche di allocazione per perimetro, commissioni ipotizzate e relative eccezioni, regole fiscali e osservazioni di mercato in sola lettura. Le modifiche richiedono decorrenza non retroattiva, fonte e motivazione, revisione e conferma; la somma dei pesi è verificata dal motore decimale server. I valori importati non sono automaticamente confermati come nuovi parametri. Il tema resta una preferenza visiva.

Scambio incrementale: modelli CSV/XLSX e report CSV autenticati, riferimenti anagrafici espliciti, controllo dimensione file prima della lettura, anteprima con esito ed errori per riga. I byte del file sono conservati soltanto in memoria per la conferma vincolata al digest; il cambio vista elimina la bozza. Nessun retry automatico dopo esito incerto. I report non costituiscono backup integrale. Nessuna attivazione del v3 in produzione.

Collaudo browser con fixture e motori v3 effettivi: versione allocazione, rifiuto formato non valido, anteprima senza modifiche, conferma atomica e blocco duplicati; verifica delle dodici viste su cinque larghezze e due temi, oltre alle regressioni v2. La migrazione reale e i successivi interventi 9.R.3–9.R.5 restano distinti.


## 9.R.2f.3 — Gate di riconciliazione della migrazione

Nuovo controllo locale in sola lettura tra snapshot v2 immutato e copia v3 dopo la sola associazione documentale:
```sh
node tools/stage-custody.js archivio-v2.db copia-v3.db
# Documentare intermediari, rapporti, depositi e movimenti sulla copia tramite /v3.
node tools/reconcile-custody.js archivio-v2.db copia-v3.db
```
Il gate apre due transazioni di lettura con query_only, verifica schema, integrità e chiavi esterne, digest per tutte le tabelle legacy, prefisso audit originale, replay v2/v3, quantità, costi e realizzi per movimento e aggregati, flussi lordi/netti effettivi/riferimento e conto. Le associazioni mancanti, parziali o obsolete bloccano la parità tecnica. Le differenze di costo dovute a nuove attribuzioni di custodia non sono automaticamente approvate: richiedono riconciliazione documentale. Si confronta il medesimo snapshot sorgente, non un v2 che continua a essere modificato. Se sono state inserite nuove operazioni o rettifiche sulla copia, la parità delle tabelle legacy non è più attesa e il gate richiede un confronto documentale separato.

Output locale con conteggi e identificativi tecnici dei primi esempi, senza importi o nominativi; non caricarlo in GitHub. technicalParity=true indica soltanto parità tecnica e associazioni complete secondo il registro; status=review_required, externalEvidenceRequired=true, certified=false e productionReady=false restano espliciti. Estratti conto/deposito, imposte e certificazioni autentiche, verifica reale WebAuthn, persistenza durevole e ripristino sono gate successivi. Nessuna promozione automatica, nessuna modifica al database sorgente. Il collaudo sintetico non equivale alla riconciliazione dell'archivio personale.


## 9.R.3a — Registro documentale delle condizioni nel tempo

Il nuovo registro conserva nell'audit append-only della copia v3 la fotografia iniziale dei campi contrattuali e del piano cedolare, le successive condizioni documentate e le rettifiche dell'ultima versione non iniziale. La decorrenza (data civile) è distinta dall'identificativo e dal timestamp di registrazione. Le correzioni mantengono lo stesso inizio di validità e non cancellano la precedente evidenza: la consultazione as-of con cutoff audit consente di riprodurre le informazioni note a quel momento. La fotografia iniziale deve coprire lo storico già presente; non dimostra che quelle condizioni fossero realmente valide per tutto il periodo: occorre la fonte. Il ticker, ISIN detenuto, tipo, quotazione e valuta non possono cambiare attraverso questo registro; richiedono un distinto trattamento societario. Il nome rimane modificabile come dato descrittivo. Commissioni storiche effettive e flussi non vengono modificati.

```sh
node tools/instrument-versions.js list copia-v3.db 1 2026-12-01
node tools/instrument-versions.js preview copia-v3.db piano.json
node tools/instrument-versions.js commit copia-v3.db piano.json APPROVAL
```

Piano JSON: instrumentId, revision (dalla lista), action (baseline/change/correction), effectiveFrom ISO, source, reason, actor dichiarato localmente. Per baseline non passare fields/plans; per change/correction passare solo i campi contrattuali modificati in fields, ed eventualmente l'intero piano cedolare in plans. Valori numerici decimali testuali con punto nel JSON tecnico. La decorrenza di change deve essere strettamente successiva all'ultima; correction può rettificare esclusivamente l'ultima versione non iniziale alla stessa data. Il digest di conferma lega revisione, autore, condizioni, date e fonte. Il registro controlla la catena e il riferimento alla fotografia master; non è una firma digitale né un audit resistente a un amministratore locale. Massimo 100 registrazioni per strumento, massimo 60 intervalli cedolari. Nessuna riscrittura del master; la scrittura diretta del contratto è protetta anche se non esistono ancora movimenti.

Le versioni risultano candidate, applied=false, operationalVersion=null. Nessun motore di rendimento, calendario, fiscalità o valutazione usa ancora queste condizioni temporali. La qualità dati segnala le versioni non applicate e blocca le catene incoerenti. CLI locale soltanto, nessuna nuova API/PWA. Seguono applicazione temporale ai motori (9.R.3b), gestione delle operazioni straordinarie e relativi collaudi, prima di 9.R.4. Non attivare il registro in produzione e non pubblicare i piani o output personali.


## 9.R.3b.1 — Applicazione temporale limitata a quotazioni e TER

Il registro documentale non è un'autorizzazione implicita a modificare i calcoli. La conferma separata di attivazione, vincolata al digest della versione e alla revisione, conserva un secondo registro append-only con fonte, motivazione, operatore e identità delle serie. L'attivazione è ammessa solo per variazioni di isin_quote, market_url e TER (metadato informativo, non ulteriore costo sottratto ai prezzi); restano identici i campi economici, fiscali e il piano cedolare. Il cambio di quotazione richiede esplicita dichiarazione documentale di equivalenza; questa dichiarazione non certifica l'equivalenza. Non si può saltare una decorrenza precedente non attivata; una rettifica alla stessa decorrenza conserva tutte le evidenze e necessita di nuova attivazione.

```sh
node tools/instrument-versions.js preview-activation copia-v3.db attivazione.json
node tools/instrument-versions.js activate copia-v3.db attivazione.json APPROVAL
```

JSON: instrumentId, revision, versionDigest, source, reason, actor, confirmEquivalent (true per cambio di quotazione). La lista restituisce candidate, operationalVersion, valuationBlocked, activations e applied; recordedThrough limita anche le attivazioni note. La fotografia anagrafica originale non viene modificata.

Sintesi v3 e storico risolvono la quotazione alla data della valorizzazione; una versione efficace non attivata o una catena incoerente rende indisponibile la valorizzazione interessata. Si utilizzano soltanto le osservazioni compatibili con la chiave temporale: nessuna copia dei prezzi tra serie diverse. Il calcolo dei rendimenti e del riferimento unitario è sospeso se la serie cambia o è bloccata nell'intervallo, anche tra due date campionate. La simulazione utilizza l'ultima sessione e blocca condizioni future non riconciliate. Il calendario sospende proiezioni contrattuali per le posizioni con condizioni economiche non supportate entro l'orizzonte. La diagnostica distingue registri attivati, in attesa e incoerenti. Il TER non viene sottratto nuovamente al valore di mercato.

Sottoblocco limitato: applicazione temporale di tassi, piani cedolari, classi, condizioni fiscali e nominali ancora da implementare nei rispettivi motori; i movimenti registrati, l'audit fiscale e le evidenze effettive non vengono riscritti. Non è stato implementato un motore di continuità cross-listing/total-return. Nessun aggiornamento dello scheduler mercato, API/PWA del versionamento o attivazione produttiva. Restano 9.R.3b.2, 9.R.3c–e, 9.R.4 e 9.R.5.


## 9.R.3b.2 — Tassi fissi e piani Step-up con decorrenze cedolari

Estesa l'attivazione temporale ai tassi fissi e ai piani Step-up in EUR e altre valute nei limiti del motore già disponibile. Restano immutati struttura, frequenza, godimento, scadenza, valuta, nominale, identità detenuta e condizioni fiscali. Una modifica del tasso o del piano può decorrere solo all'inizio di un periodo cedolare contrattuale, non in una data arbitraria. Per Step-up il piano deve coprire interamente ogni periodo cedolare e preservare i tassi dei periodi precedenti alla decorrenza. Le rettifiche mantengono le evidenze e le attivazioni precedenti; nessuna modifica diretta alle tabelle originali.

Sintesi e storico calcolano il rateo con la versione efficace alla data richiesta; il calendario risolve il tasso all'inizio del periodo che genera il provento, anche quando il pagamento è successivo alla decorrenza di una nuova versione. Le simulazioni utilizzano lo stesso calendario per i flussi futuri. Versioni economiche efficaci non attivate sospendono le proiezioni interessate. Gli incassi effettivi e i costi/imposte registrati non vengono modificati. Nessun ricalcolo fiscale automatico dai nuovi tassi: le basi fiscali effettive richiedono evidenze per movimento.

Limiti: condizioni non supportate (tasso variabile, indicizzazione, rimborso anticipato, scadenza, classificazione, cambi di nominale, natura fiscale) rimangono candidate. La gestione dei titoli trasferiti, eventi societari, continuità fra strumenti/serie, classificazione temporale dinamica e l'interfaccia del registro sono ancora aperte. Le proiezioni non certificano la validità dei contratti e dei diritti effettivi. Nessuna promozione di schema o modifica alla produzione.


## 9.R.3c.1 — Trasferimenti titoli completati nello stesso rapporto fiscale

Prima implementazione locale e conservativa: trasferimenti parziali o totali, con identici intestatari documentati, stesso rapporto fiscale amministrato e stesso intermediario, uscita e ricezione entrambe completate alla stessa data. Il registro conserva due movimenti distinti e adiacenti, le associazioni e un documento audit con costo medio trasferito, riferimenti di uscita/ricezione, fonte, operatore e motivazione. Il costo documentato deve coincidere esattamente con il costo medio contabile (18 decimali, arrotondamento del ledger); non si presume che un costo contabile coincida con un costo fiscale esterno. Il piano richiede conferma esplicita di continuità del costo e assenza di cessione; nessun accertamento giuridico o fiscale automatico. I due movimenti non generano cassa, plusvalenze, imposte o acquisti/vendite fittizi.

```sh
node tools/custody-security-transfer.js list copia-v3.db
node tools/custody-security-transfer.js preview copia-v3.db trasferimento.json
node tools/custody-security-transfer.js commit copia-v3.db trasferimento.json APPROVAL
```

JSON: revision dalla lista, instrumentId, from/to (depositi), date ISO, quantity/cost decimali testuali, sourceRef, receiptRef, source, reason, actor, sameHolders=true, confirmNoDisposal=true. I riferimenti documentali sono univoci per strumento; quantità, costo e depositi verificati sul registro alla data. Anteprima e conferma vincolate all'intero archivio; entrambe le gambe, associazioni e audit in transazione atomica. Il replay rifiuta gambe orfane, revisioni incoerenti, variazioni del costo trasferito, movimenti successivi incompatibili e trasferimenti senza evidenza. Le singole gambe non sono rettificabili mediante i registri generici. Il motore v2 non accetta queste operazioni.

Valorizzazione, calendario e simulazione utilizzano le nuove quantità/costi per deposito; flussi monetari e fiscalità non registrano una cessione. Rendimenti aggregati invariati in assenza di altre variazioni; il rendimento individuale nel periodo che attraversa il trasferimento è sospeso perché manca un valore documentato del flusso non monetario. Posizioni chiuse che hanno subito trasferimenti non sono presentate come cicli conclusi mediante vendite. I report di esportazione non sono lotti reimportabili.

Limiti: trasferimenti tra intermediari o rapporti differenti, transito pluriegiornaliero, cambio intestatario, oneri di trasferimento, basi fiscali divergenti, rettifica congiunta e valorizzazione dei flussi non monetari ancora da implementare. L'inserimento retrodatato è rifiutato se altera il costo aggregato/realizzi o i flussi del registro successivo. La registrazione è CLI locale; API/PWA dedicate seguono in 9.R.3e. Nessuna attivazione produttiva.


## 9.R.3c.2a — Trasferimenti completati tra rapporti e transito storico

Estensione del registro dei trasferimenti: date di uscita e ricezione distinte (entrambe già avvenute), depositi dello stesso o di distinti rapporti amministrati. Nel JSON del piano, receivedOn è facoltativa (default: date). Per rapporti distinti sono obbligatori confirmFiscalContinuity=true, fiscalBasisRef e receivedCost; il costo ricevuto deve coincidere con il costo trasferito. Sono dichiarazioni documentali dell'operatore, non una certificazione automatica delle condizioni di neutralità. Le minusvalenze non vengono trasferite da questa operazione: i rapporti fiscali restano indipendenti.

Durante il periodo storico di transito, la quantità e il costo sono conservati nel totale contabile e separati dalle posizioni disponibili nei depositi. I valori completi di patrimonio e del perimetro interessato sono indisponibili, non ridotti del titolo in transito; la serie storica presenta lacune. Proiezioni di incassi sospese o parziali, nessuna attribuzione inventata di proventi. Le due gambe e i documenti sono verificati in caricamento; una gamba mancante non equivale a un transito. Le operazioni sul medesimo strumento durante il transito sono bloccate. Niente registrazione di un'uscita ancora in attesa di ricezione, trasferimento a costo divergente, rettifica congiunta, compensazione di proventi nel transito o cambio di regime/intestatario: richiedono workflow distinti. Retrodatazioni ammesse solo quando conservano la parità contabile del registro completo. Ancora copia v3, non produzione.


## 9.R.3d.1 — Frazionamento e raggruppamento documentati

Registro dedicato agli eventi societari a identità invariata e senza conguaglio monetario: split e reverse split di strumenti quotati per unità, rapporto razionale tra interi positivi, conversione esatta entro 18 decimali. L'anteprima elabora tutti i depositi aperti alla data dell'evento, non soltanto un deposito scelto, con quantità prima/dopo e costo invariato. La conferma è atomica, con identificativo evento, documento, attore, motivazione e revisione. Il replay controlla la copertura di tutte le posizioni, le gambe adiacenti, la formula di conversione, le quantità e i costi antecedenti e la presenza dell'audit. Non genera liquidità, redditi o imposte; il riferimento di prezzo unitario che attraversa lo split non è considerato una serie comparabile. Sono rifiutate le conversioni non rappresentabili esattamente, i regolamenti pendenti, i trasferimenti in transito e le retrodatazioni che alterano costi/realizzi. I precedenti frazionamenti del registro restano consultabili; i nuovi eventi devono passare dal registro dedicato, non da una modifica generica o da import CSV.

CLI locale: node tools/custody-corporate.js list COPIA.db | preview COPIA.db PIANO.json | commit COPIA.db PIANO.json APPROVAL. Piano JSON: revision, instrumentId, date ISO, numerator, denominator (nuove unità / vecchie unità), source, reference, reason, actor, confirmNoCash=true e confirmSameIdentity=true. Le conferme dell'operatore non sostituiscono la documentazione fiscale. Rimangono non supportati in questo specifico registro fusioni, scissioni/spin-off, rimborsi parziali di capitale, diritti, frazioni liquidate e modifica congiunta/reversal degli eventi. Nessuna attivazione produttiva.


## 9.R.3e.1 — Registro eventi e condizioni nell'interfaccia locale

La tredicesima vista v3 unifica trasferimenti titoli completati, split/raggruppamenti e registro temporale dei contratti. Il registro delle condizioni permette consultazione per data e cutoff audit, documentazione della base iniziale, nuova decorrenza, rettifica dell'ultima versione e attivazione separata; campi e piano cedolare completi, date e decimali secondo formato italiano. Le condizioni non supportate dal motore restano candidate e l'anteprima di attivazione le rifiuta. Trasferimenti e split espongono quantità/costi e richiedono le attestazioni documentali prima dell'anteprima e della conferma. Nessuna scrittura al momento dell'anteprima; l'operatore viene determinato dalla sessione passkey e la conferma è vincolata al digest. Nessun fallback v2, retry automatico dopo esito incerto, storage browser dei documenti o promozione produttiva. Restano aperti i casi non supportati indicati nei sottoblocchi precedenti; questa vista non li rende implicitamente operativi.

## 9.R.3d.2 — Fusioni con concambio

Per il solo caso di concambio integrale senza conguaglio e continuità fiscale documentata, la copia v3 locale supporta anteprima, scrittura atomica, audit, rilettura e API/PWA. Collaudo sintetico completo: https://github.com/nickg1093/Portafoglio/actions/runs/46684726675. Restano esclusi conguagli e basi divergenti, e i rendimenti individuali senza valore di mercato del flusso. Nessuna certificazione reale o promozione produttiva.

## 9.R.3d.3 — Scissioni e spin-off

Caso ristretto a un derivato, quantità originaria invariata, assenza di conguaglio, basi documentate e stessa valuta/deposito. API e registro PWA v3 locali, audit separato e collaudo sintetico completo: https://github.com/nickg1093/Portafoglio/actions/runs/46688203081. Nessuna certificazione reale o promozione produttiva.

## 9.R.3d.4 — Rimborsi parziali di capitale

Caso ristretto unitario EUR, quantità invariata, riduzione di costo documentata, accredito regolato e fiscalità documentata a zero per il salvataggio; ritenute non nulle solo in anteprima. Collaudo sintetico completo: https://github.com/nickg1093/Portafoglio/actions/runs/46691130386. Nessuna promozione produttiva.
