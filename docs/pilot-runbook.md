# Collaudo Render separato e passaggio controllato

## Stato e confini

Il servizio attivo gestionefinanze.onrender.com non viene modificato. Il pilot usa esclusivamente dati sintetici, una repository separata e un hostname dedicato. Non è un sistema di produzione, né può ricevere l'Excel reale. I dati finanziari reali devono restare locali finché non è superata la riconciliazione documentale.

## Unica configurazione iniziale dello storage di test

1. Creare una repository privata GitHub denominata `Portafoglio-archive-test`, con branch principale main e README iniziale. Non usare Portafoglio o Portafoglio-cache.
2. Creare un token fine-grained limitato esclusivamente alla repository di test, con permesso Contents read/write; conservare il token in un gestore password. Non incollarlo nelle chat, nel codice o nei log. Generare una chiave indipendente di 32 byte con un generatore crittografico (esempio locale: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`); conservare anche la chiave separatamente e non condividerla.
3. Nella sessione locale impostare PORTAFOGLIO_ARCHIVE_TEST_REPO, PORTAFOGLIO_ARCHIVE_TEST_TOKEN e PORTAFOGLIO_ARCHIVE_TEST_KEY. Eseguire, dalla repository aggiornata con Node 22, `node tools/archive-remote-smoke.js --confirm-synthetic`. Il programma crea e verifica due revisioni cifrate, recupera il database dopo riavvio e rifiuta una revisione obsoleta. Non stampa token, chiavi o dati patrimoniali. Se si interrompe dopo la pubblicazione, non rilanciarlo su un archivio non vuoto: verificare lo stato con l'operatore, senza cancellare o sovrascrivere.

## Servizio Render di prova

Creare un nuovo Web Service privato rispetto ai dati, con nome portafoglio-pilot (l'endpoint HTTPS è pubblico ma i dati richiedono una passkey). Il codice arriva da nickg1093/Portafoglio, branch main, piano free, regione Frankfurt, build `npm ci --omit=dev`, start `npm start`, Node 22, health check /healthz, auto deploy disabilitato. Verificare quota mensile condivisa: non aggiungere keep-alive.

Variabili:
- PORTAFOGLIO_HOSTED_PILOT=1
- PORTAFOGLIO_ARCHIVE_TEST_REPO, PORTAFOGLIO_ARCHIVE_TEST_TOKEN, PORTAFOGLIO_ARCHIVE_TEST_KEY: stessi valori del collaudo
- SETUP_CODE: valore casuale lungo almeno 16 caratteri, distinto dalla chiave archivio
- NODE_VERSION=22
- opzionali SESSION_IDLE_MIN=15 e SESSION_MAX_HOURS=12.

Non impostare ONEDRIVE_URL, LOCAL_XLSX, XLSX_PASSWORD, EXCEL_TOKEN, PASSKEYS, PORTAFOGLIO_DB o PORTAFOGLIO_V3_STAGE_DB. Il pilot non avvia il server se il ripristino non riesce. Dopo la prima registrazione la passkey è persistita, e non occorre copiarla a mano. Registrare un secondo dispositivo di fiducia e verificare la revoca di un dispositivo di prova, senza revocare l'unico accesso rimasto.

Mercati (facoltativo per il primo collaudo pilot): PORTAFOGLIO_PILOT_MARKET=1, MARKET_CACHE_REPO, MARKET_CACHE_TOKEN e MARKET_CACHE_KEY, con repository, token e chiave distinti da quelli dell'archivio. Usare dati di mercato pubblici; verificare copertura e freschezza, non soltanto esito del ciclo. Nessun aggiornamento del solo mercato deve produrre un commit dell'archivio finanziario.

## Gate prima della produzione

- Verificare effettivo login/registrazione/revoca da browser sul pilot, operazioni ordinarie sintetiche, riavvio e recupero, concorrenza, perdita della risposta remota, limiti di memoria e latenza. Esito incerto: sospendere e verificare prima di ripetere una registrazione.
- Preparare le copie del workbook reale fuori da GitHub e Render con `python tools/prepare_migration.py "<copia.xlsx>" "<cartella-nuova-privata>"`. Completare documentazione custodia, conti, date valuta, imposte e saldi iniziali; usare il nuovo strumento locale di evidenza storica solo se il perimetro è compatibile. Le lacune del workbook e il regime fiscale vanno verificati sugli estratti conto.
- Riconciliare saldi, quantità, costi, fiscalità e rendimenti con le evidenze reali. Confermare le funzionalità essenziali, la copertura dati degli strumenti reali e i limiti di dimensione dell'archivio; definire recupero chiave e rollback. 
- Solo dopo: repository privata di produzione separata, credenziali dedicate, procedura di inizializzazione reale verificata, attivazione del servizio definitivo e dismissione dell'Excel attivo dopo approvazione. La modalità pilot non accetta un archivio di produzione e non rappresenta una promozione.

Non inviare segreti in chat e non usare il repository del codice o il cache prezzi per l'archivio patrimoniale.
