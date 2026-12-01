# Roadmap operativa — sostituzione di Excel

Decisione del 01/12/2026: privilegiare il gestionale quotidiano e una migrazione reversibile. Il capitolo 9 sulle funzioni ordinarie è implementato; le simulazioni di rettifica in sola lettura (casi terminali documentati) hanno superato il workflow 46740712647. Lo storno avanzato non diventa un requisito generale di lancio: resta bloccato. Non è autorizzata alcuna migrazione automatica.

## Gate indispensabili (ordine operativo)

1. Preparazione locale del workbook chiuso e delle copie SQLite indipendenti; parità tecnica import, formule contabili salvate e replay. Un unico comando: `python tools/prepare_migration.py "<copia.xlsx>" "<nuova-cartella-privata>"`. Richiede Python e Node 22, cartella esterna al repository e con accessi privati. Il report è preliminare: non autorizza la promozione. Nessun dato reale in GitHub o CI.
2. Associazione documentata di depositi, intermediari, conti, date valuta, basi fiscali, minusvalenze, saldi iniziali e riscontro degli estratti. Controllo delle funzioni quotidiane realmente usate (acquisto, vendita, cedole, rimborso, fiscalità, prezzi, rendimento, calendario, import/export). Ogni divergenza materiale blocca il passaggio; non inventare valori mancanti.
3. Persistenza cifrata dell'archivio privato su storage durevole, separato dalla cache mercati e dal codice; restore verificato, scritture confermate solo dopo persistenza, gestione conflitti, guasti e riavvio. Non abilitare v3 su Render prima di questi controlli.
4. Sicurezza passkey, revoca, sessioni, isolamento dell'archivio, protezione dei segreti, carico compatibile con 512 MB; prova end-to-end con archivio sintetico remoto e ripristino.
5. Confronto finale con il patrimonio reale, chiusura del workbook come fonte attiva, salvataggio copia immutabile e migrazione controllata previa approvazione. Excel rimane disponibile per rollback finché la nuova piattaforma non è validata.

## Rinviato

Storni societari complessi, rendimenti individuali di flussi non monetari non valutati, nuove casistiche societarie marginali, capacità oltre 100 strumenti/conti e 2.000 movimenti, analisi avanzate non necessarie al portafoglio corrente. Se un caso rinviato è effettivamente presente nel patrimonio o indispensabile alle operazioni normali, torna automaticamente tra i gate di lancio. Nessun valore fittizio o fallback silenzioso.

## Stato

- CI 46740712647: successo sul commit 82ea8ce (74 passaggi).
- Preparazione locale in un comando: nuovo intervento da collaudare.
- La v3 è ancora una copia di prova locale. Nessun nuovo deploy, attivazione, cancellazione di Excel o modifica dei dati reali.

- Infrastruttura: implementata la base locale per snapshot v3 AES-256-GCM con identità archivio autenticata, limite 32 MiB, verifica SQLite/replay e restore esclusivo. Test sintetico in CI. Non è ancora persistenza remota né conferma durevole delle scritture; nessuna attivazione Render.

- Backup locale verificato: CI 46741459046. Nuovo trasporto remoto per archivio cifrato su repository privata dedicata, distinta dal codice e dalla cache prezzi; aggiornamento non forzato e verifica rilettura. Test sintetici in CI, nessuna repository di dati reali configurata. Il coordinatore delle scritture e il collaudo remoto effettivo restano indispensabili.

- CI 46742694319 e 46742877021: trasporto GitHub e coordinatore durevole superati su servizio remoto simulato (76 e 77 passaggi). La scrittura avviene su copia candidata, pubblicazione con controllo della revisione e rilettura; esito ambiguo sospende l'archivio. L'API v3 è collegata al coordinatore in modalità locale, in collaudo.
- Verifica reale separata: `node tools/archive-remote-smoke.js --confirm-synthetic`, con repository privata dedicata e inizializzata su main, nome terminante in `-archive-test`, solo README facoltativo e nessun archivio. Variabili locali riservate `PORTAFOGLIO_ARCHIVE_TEST_REPO`, `PORTAFOGLIO_ARCHIVE_TEST_TOKEN` (accesso Contents limitato al repo di test), `PORTAFOGLIO_ARCHIVE_TEST_KEY` (32 byte casuali in esadecimale). Il programma genera dati sintetici, pubblica due revisioni cifrate, verifica ripristino dopo riavvio e rifiuto di una revisione obsoleta. Non usa il file reale, non sovrascrive un archivio preesistente e non può attivare Render. La prova effettiva non è ancora eseguita; configurazione dedicata da predisporre. Misurare dimensione e latenza del database reale prima di promozione (limite 32 MiB e crescita della storia Git).

- Collaudi completi 46743382431 e 46743589976 superati. Modalità hosted pilot separata, esclusivamente sintetica, con avvio subordinato al ripristino, HTTPS/host e sessione passkey, nessun accesso alle API legacy o a Excel. Non abilitata sul servizio attivo. Richiede un servizio Render distinto con hostname portafoglio-pilot*.onrender.com e repository di test dedicata. Test in CI; nessuna prova Render effettiva.

- Pilot: registrazione iniziale passkey e contatore WebAuthn archiviati cifrati prima della conferma; codice di bootstrap non riutilizzabile dopo riavvio, nessuna copia manuale di PASSKEYS nel pilot. Gestione di ulteriori dispositivi e revoca durevole ancora da completare. La configurazione legacy resta invariata.

- Pilot: inviti monouso con autorità dell'emittente, persistenza prima della conferma, revoca durevole di altri dispositivi (non l'ultimo o il dispositivo corrente), annullamento delle sessioni e degli inviti del dispositivo revocato. UI dispositivi separata. In collaudo; il vero WebAuthn remoto resta da verificare.

- Runtime mercato: cache pubblica separata e temporanea, con sola anagrafica pubblica e prima data necessaria alla copertura; acquisizione fuori dal lock finanziario, vista read-only sulle osservazioni e nessun commit del database finanziario per il solo aggiornamento dei prezzi. Test sintetico in CI; collegamento al runtime Render e cache remota effettiva da collaudare.

- Collaudi completi sicurezza pilot 46744356330, 46744681407 e 46745211038 superati (80–81 passaggi). Runtime mercato collegato in modo opt-in al pilot con cache separata, intervallo 5 minuti durante il funzionamento, stato visibile e credenziali distinte dall'archivio. Variabili: PORTAFOGLIO_PILOT_MARKET=1, MARKET_CACHE_REPO, MARKET_CACHE_TOKEN, MARKET_CACHE_KEY. Nessun aggiornamento su Render effettivo fino a configurazione e prova remota. Test browser dedicato ai dispositivi e allo stato mercato in CI.

- Migrazione reale: nuovo strumento locale per completare in lotto conto, deposito, data valuta e ritenuta effettiva dei movimenti ordinari importati, preservando import_batch_id, source_row e celle/formule storiche. Richiede evidenza esplicita per tutti i movimenti e rapporti già configurati; blocca divergenze di costo/quantità, non cambia valori già documentati. Comandi: `node tools/enrich-imported-movements.js template <staged-v3.db> <nuovo-piano.json>`, poi `preview` con il piano compilato, infine `commit` con l'approvazione risultante. Non sostituisce la riconciliazione post-enrichment con gli estratti conto. Non supporta flussi puramente monetari o eventi societari nell'import iniziale; richiede una procedura specifica se presenti. Test sintetico in CI.

- Collaudi completi overlay e collegamento pilot 46745887364 e 46746153385 superati (82 passaggi), workflow mercati 46745887347 superato con diagnostica storica stretta opzionale non eseguita. Procedura unica di configurazione e verifica reale: [runbook pilot](pilot-runbook.md). La repository di archivio e il token dedicato non sono stati creati; la configurazione Render attiva rimane invariata.

## Verifiche operative del 1 dicembre 2026

- Il workflow [46747003631](https://github.com/nickg1093/Portafoglio/actions/runs/46747003631) è concluso con successo sul commit `6bf5a5e`. Il successivo `452a9db` modificava soltanto la documentazione. Il workflow [46748444870](https://github.com/nickg1093/Portafoglio/actions/runs/46748444870) ha verificato le fonti pubbliche su `452a9db`.
- Archivio privato di prova `nickg1093/Portafoglio-archive-test` predisposto su `main`. Avvio remoto subordinato alle credenziali dedicate, al collaudo sintetico e all'esito del ripristino su Render. Blueprint del pilot isolato in `render.pilot.yaml`, con piano Free, health check e deploy manuale.
- Corretto il ripristino su Windows e verificati localmente integrità dello snapshot, ripristino, conflitto e guasti simulati, passkey e revoca a livello API e browser sintetico. La prova di registrazione e revoca con WebAuthn sull'hostname Render è un gate aperto.
- Quotazioni correnti riscontrate su 11 strumenti, sei provvisorie. FOI coperto da gennaio 2010 a ottobre 2026, HICP Eurostat riscontrato a ottobre 2026. Gli storici autorizzati di obbligazioni e certificato e la persistenza del ciclo sul pilot restano da verificare. Il ciclo segnala eventuali lacune della cache.
- Preparazione locale v1/v2/v3 su copie indipendenti e parità tecnica iniziale verificate. Backup cifrato e ripristino v3 verificati in locale con confronto logico. La produzione resta subordinata agli estratti dell'intermediario, al riscontro di custodia, liquidità, fiscalità e rendimenti e alla prova di recupero con chiave separata. Il [runbook](pilot-runbook.md#backup-passaggio-e-rollback) definisce il passaggio a un solo sistema di scrittura e il riallineamento in caso di rollback.
