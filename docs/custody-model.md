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
