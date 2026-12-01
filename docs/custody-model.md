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
