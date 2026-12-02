# Collaudo Render separato e passaggio controllato

## Stato e confini

Il servizio attivo gestionefinanze.onrender.com non viene modificato. Il pilot usa esclusivamente dati sintetici, una repository separata e un hostname dedicato. Non è un sistema di produzione, né può ricevere l'Excel reale. I dati finanziari reali devono restare locali finché non è superata la riconciliazione documentale.

## Unica configurazione iniziale dello storage di test

1. Verificare che `nickg1093/Portafoglio-archive-test` sia privata, con branch principale `main` e README iniziale. È stata predisposta il 1 dicembre 2026 per il collaudo sintetico.
2. Creare un token fine-grained limitato esclusivamente alla repository di test, con permesso Contents read/write; conservare il token in un gestore password. Non incollarlo nelle chat, nel codice o nei log. Generare una chiave indipendente di 32 byte con un generatore crittografico (esempio locale: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`); conservare anche la chiave separatamente e non condividerla.
3. Nella sessione locale impostare `PORTAFOGLIO_ARCHIVE_TEST_REPO`, `PORTAFOGLIO_ARCHIVE_TEST_TOKEN` e `PORTAFOGLIO_ARCHIVE_TEST_KEY`. Eseguire con Node 22 `node tools/archive-remote-smoke.js --confirm-synthetic`. Il programma verifica tre revisioni cifrate, il ripristino, il rifiuto del writer obsoleto e il recupero da due guasti simulati, uno prima della pubblicazione e uno dopo la pubblicazione con conferma persa. La diagnostica restituisce solo stati. Se si interrompe dopo la pubblicazione, verificare la revisione e ripristinarla in una copia prima di decidere come riprendere. L'inizializzazione rifiuta un archivio già presente.

## Servizio Render di prova

Creare un nuovo Web Service dal solo Blueprint `render.pilot.yaml` con auto-sync disabilitato. Il servizio `portafoglio-pilot` usa HTTPS con autenticazione passkey, branch `main`, piano Free da 512 MB, regione Frankfurt e health check `/healthz`. Gli aggiornamenti si pubblicano manualmente dopo la verifica della revisione. Il pilot usa la quota Free del workspace e il ciclo mercati opera mentre l'istanza è sveglia.

Variabili:
- PORTAFOGLIO_HOSTED_PILOT=1
- PORTAFOGLIO_ARCHIVE_TEST_REPO, PORTAFOGLIO_ARCHIVE_TEST_TOKEN, PORTAFOGLIO_ARCHIVE_TEST_KEY: stessi valori del collaudo
- SETUP_CODE: valore casuale lungo almeno 16 caratteri, distinto dalla chiave archivio
- NODE_VERSION=22
- opzionali SESSION_IDLE_MIN=15 e SESSION_MAX_HOURS=12.

Non impostare ONEDRIVE_URL, LOCAL_XLSX, XLSX_PASSWORD, EXCEL_TOKEN, PASSKEYS, PORTAFOGLIO_DB o PORTAFOGLIO_V3_STAGE_DB. Il pilot non avvia il server se il ripristino non riesce. Dopo la prima registrazione la passkey è persistita, e non occorre copiarla a mano. Registrare un secondo dispositivo di fiducia e verificare la revoca di un dispositivo di prova, senza revocare l'unico accesso rimasto.

Mercati (facoltativo per il primo collaudo pilot): PORTAFOGLIO_PILOT_MARKET=1, MARKET_CACHE_REPO, MARKET_CACHE_TOKEN e MARKET_CACHE_KEY, con repository, token e chiave distinti da quelli dell'archivio. Usare dati di mercato pubblici; verificare copertura e freschezza, non soltanto esito del ciclo. Nessun aggiornamento del solo mercato deve produrre un commit dell'archivio finanziario.

La cache pubblica esistente è aggiornata dal workflow `Market cache refresh`, pianificato alle 20:17 UTC nei giorni feriali. Le sue credenziali rimangono nei Repository Secrets. Il servizio pilota di questo collaudo usa solo l'archivio sintetico dedicato.

## Gate prima della produzione

- Verificare effettivo login/registrazione/revoca da browser sul pilot, operazioni ordinarie sintetiche, riavvio e recupero, concorrenza, perdita della risposta remota, limiti di memoria e latenza. Esito incerto: sospendere e verificare prima di ripetere una registrazione.
- Preparare le copie del workbook reale fuori da GitHub e Render con `python tools/prepare_migration.py "<copia.xlsx>" "<cartella-nuova-privata>"`. Completare documentazione custodia, conti, date valuta, imposte e saldi iniziali; usare il nuovo strumento locale di evidenza storica solo se il perimetro è compatibile. Le lacune del workbook e il regime fiscale vanno verificati sugli estratti conto.
- Riconciliare saldi, quantità, costi, fiscalità e rendimenti con le evidenze reali. Confermare le funzionalità essenziali, la copertura dati degli strumenti reali e i limiti di dimensione dell'archivio; definire recupero chiave e rollback. 
- Solo dopo: repository privata di produzione separata, credenziali dedicate, procedura di inizializzazione reale verificata, attivazione del servizio definitivo e dismissione dell'Excel attivo dopo approvazione. La modalità pilot non accetta un archivio di produzione e non rappresenta una promozione.

## Backup, passaggio e rollback

1. Dopo la riconciliazione documentale, fissare una data e una revisione di chiusura. Verificare hash e leggibilità del workbook chiuso e conservare una copia immutabile insieme alle evidenze. Registrare la revisione del codice, la revisione dell'archivio cifrato e la data di chiusura in un verbale locale.
2. Esportare uno snapshot cifrato SQLite dalla copia approvata. Custodire la chiave separatamente con un metodo recuperabile da un secondo dispositivo autorizzato. Su un percorso nuovo eseguire il ripristino e controllare schema v3, `integrity_check`, `foreign_key_check`, replay e parità logica. Ripetere la verifica con la revisione remota esatta prima di aprire le scritture.
3. Ottenere l'approvazione al cambio, mantenere Excel e il servizio precedente disponibili in lettura e aprire un solo percorso di scrittura. Verificare sul nuovo servizio accesso e revoca, stato dell'archivio, controlli contabili e un ciclo operativo riconciliato. Conservare traccia delle operazioni successive al passaggio per un eventuale riallineamento.
4. In caso di esito incerto, bloccare le scritture sul nuovo servizio e annotare l'ultima revisione confermata. Ripristinare la revisione remota in una copia indipendente. Confrontare audit, movimenti e regolamenti con la copia Excel di chiusura e con gli estratti conto. Prima di riaprire Excel alla scrittura, riportare o riconciliare su copia ogni registrazione già confermata da SQLite e verificare la parità. Se la verifica fallisce, mantenere entrambi in sola lettura fino al chiarimento. Conservare le revisioni per la diagnosi.

Non inviare segreti in chat e non usare il repository del codice o il cache prezzi per l'archivio patrimoniale.

## Proiezione mercati in sola lettura (opzionale, non ancora attivata)

Il workflow esistente può pubblicare un payload autenticato AES-256-GCM in un namespace `projection/v1/` della stessa repository privata di cache, solo dopo i controlli obbligatori e il round-trip della cache originale. Configurare una nuova chiave AES indipendente `MARKET_PROJECTION_KEY` nei Repository Secrets e nel gestore credenziali locale; **non cambiare MARKET_CACHE_KEY**. Creare un nuovo token fine-grained limitato alla sola repository cache con Contents **read-only**, per Render. Impostare nel solo pilot `PORTAFOGLIO_PILOT_MARKET_READER=1`, `MARKET_PROJECTION_REPO=nickg1093/Portafoglio-cache`, `MARKET_PROJECTION_TOKEN` (read-only), `MARKET_PROJECTION_KEY` (nuova chiave). Non configurare `MARKET_CACHE_TOKEN` né `MARKET_CACHE_KEY` in Render in questa modalità; tenere `PORTAFOGLIO_PILOT_MARKET=0`. Il lettore ripristina le osservazioni senza contattare le fonti e senza scrivere né il cache remoto né l'archivio finanziario. Un errore mantiene i dati già disponibili e segnala indisponibilità; la freschezza dei singoli prezzi deriva dalle osservazioni. Verificare un workflow manuale, un ciclo pianificato e il ripristino sul pilot prima di considerare il gate superato. Nessun dato di portafoglio è pubblicato nel payload.

## Riconciliazione su copia locale

1. Conservare il workbook e la copia v3 iniziale; generare il report con `python tools/reconcile_broker.py <staged-v3.db> <movimenti.csv> <posizioni.csv> <nuovo-report.json>`. I CSV sono riscontri, non sostituiscono Excel. Esaminare `cashEvidence` separatamente per bonifici e bollo; verificare sovrapposizioni e documentazione prima di inserire qualsiasi movimento. Un ordine può contenere più eseguiti. Le date e ritenute proposte non sono applicate automaticamente.
2. Configurare rapporti e conti con evidenza, conservare copia prima dell'enrichment, applicare soltanto il piano approvato mediante `enrich-imported-movements.js`, quindi `node tools/reconcile-enrichment.js <copia-prima.db> <copia-dopo.db>`.
3. Completare il registro liquidità e le osservazioni dei saldi di chiusura, poi eseguire `node tools/preflight-production.js <copia-v3-chiusa.db> <AAAA-MM-GG>`. La data deve essere quella del confronto documentale. Il preflight non attiva la produzione e non sostituisce la verifica indipendente.

## Preparazione del rilascio definitivo (non eseguire senza approvazione)

Dopo la riconciliazione, congelare una copia v3 chiusa, il workbook esatto importato e gli otto documenti/report di evidenza. In una directory privata esterna al codice preparare `approval.json` con le sole chiavi `approval`, `manifest`, `evidenceFiles`. `approval` deve essere `APPROVE_RECONCILED_PRODUCTION_CANDIDATE`, espresso dall'operatore dopo verifica; non generarlo automaticamente. `manifest` contiene `version:1`, `repo` (repo privata `*-archive-production`), `origin` (HTTPS del servizio `portafoglio-production*.onrender.com`), `cutoff`, `candidateSha256`, `workbookSha256`, `codeRevision` (SHA Git a 40 caratteri del codice verificato), `reviewedAt` ISO UTC, `evidence` (SHA-256 dei documenti per `positions`, `cash`, `tax`, `custody`, `returns`, `market`, `recovery`, `rollback`). `evidenceFiles` associa gli stessi otto nomi ai percorsi locali dei documenti; gli hash sono verificati. Conservare file, hash e approvazione fuori da GitHub.

1. Con nuova chiave AES indipendente `PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY`, eseguire localmente `node tools/prepare-production-release.js <copia-v3.db> <workbook.xlsx> <approval.json> <nuovo-pacchetto.enc>`. Non modifica gli input, non pubblica, restituisce hash del pacchetto, ID di rilascio e verifica di ripristino. Conservare pacchetto e chiave separatamente.
2. Dopo approvazione specifica della pubblicazione, creare repository privata dedicata con `main` e al più README, token Contents read/write dedicato. Configurare in sessione locale `PORTAFOGLIO_ARCHIVE_PRODUCTION_REPO`, `PORTAFOGLIO_ARCHIVE_PRODUCTION_TOKEN`, `PORTAFOGLIO_ARCHIVE_PRODUCTION_KEY`, `PORTAFOGLIO_PRODUCTION_ORIGIN`, `PORTAFOGLIO_PRODUCTION_RELEASE_ID`. Eseguire `node tools/initialize-production-archive.js <pacchetto.enc> <SHA256-pacchetto> --confirm-initialize-reviewed-archive`. Rifiuta repo già inizializzata e ripristina la revisione riletta. Un esito incerto impone verifica, mai ripetizione cieca.
3. Solo dopo l'approvazione del cambio applicare `render.production.yaml` al servizio separato, non al pilot o al servizio legacy, impostando ID rilascio e segreti dedicati, non quelli del pilot. Il lettore mercati deve essere verificato e le credenziali di proiezione configurate. La modalità production rifiuta l'archivio sintetico e il record di rilascio mancante/disallineato. Mantenere il sistema precedente in sola lettura dopo il cambio e verificare accesso, ripristino e operazioni prima di abbandonare Excel. Nessun avvio effettivo è stato effettuato con questa configurazione.

### Recupero locale di una revisione

Da una postazione fidata, con chiave recuperata dal backup separato e token Contents anche solo read, eseguire `node tools/recover-production-archive.js <head-o-SHA-Git-a-40-caratteri> <nuova-copia-privata.db>` con le variabili production già definite. Il programma verifica privacy del repository, blob Git, autenticazione AES, integrità SQLite e identità del rilascio; non effettua alcuna scrittura remota. Non sostituisce un database esistente. Per un rollback, confrontare audit e movimenti successivi, poi seguire il verbale di riallineamento: non pubblicare automaticamente un vecchio snapshot. Registrare almeno due dispositivi fidati e conservare la chiave separatamente. La perdita di tutte le passkey richiede una procedura offline di recupero accessi ancora da definire; non è risolta dal semplice restore del database.

### Perdita di tutti i dispositivi

Conservare almeno due passkey su dispositivi indipendenti. Solo in emergenza, sospendere il servizio production e verificare che non abbia istanze attive; salvare la revisione corrente e ripristinarla in una copia locale per controllo. Da postazione fidata generare nel gestore locale un codice casuale di 32 byte in esadecimale (`PORTAFOGLIO_RECOVERY_CODE`), mai in chat/log o argomenti CLI. Con chiave AES e token Contents RW dell'archivio definitivo, eseguire localmente `node tools/arm-production-device-recovery.js <SHA-corrente> --confirm-service-suspended-and-revoke-all`. Il comando verifica il rilascio, revoca tutte le passkey senza cancellarne le tracce e pubblica un'autorizzazione cifrata di durata un'ora. Nessuna scrittura finanziaria. Se la conferma è incerta, rileggere la revisione, non ripetere alla cieca. Riavviare il servizio solo dopo la verifica della revisione; nella normale schermata di registrazione inserire il codice di recupero e creare una passkey WebAuthn con verifica utente. Il codice non è una password d'accesso, è monouso e consumato atomicamente con il salvataggio della nuova passkey. Eliminare la copia locale del codice dopo l'uso, registrare un secondo dispositivo e controllare audit. Se scade, ripetere la procedura offline con nuovo codice e revisione aggiornata. Non esiste endpoint web per attivare il recupero. Test sintetico, da collaudare su archivio separato e servizio arrestato prima del lancio reale.

### Dossier unico di riconciliazione locale

`python tools/prepare_reconciliation.py <staged-v3.db> <movimenti.csv> <posizioni.csv> <nuova-directory-privata>` esegue il confronto, salva report completo, `review-fields.json` con soli campi non confermati e, se supportato, il template di enrichment con `documented-candidates.json` (proposte separate; non modifica il template né applica i dati). Verifica hash e assenza di sidecar prima/dopo. Un controvalore obbligazionario può includere rateo e spese: la base di riscontro (lordo con commissioni collegate oppure solo capitale) resta esplicita. Il confronto delle posizioni aggregate con un singolo deposito richiede verifica del perimetro. I file restano fuori dal repository e non devono essere caricati su GitHub. Non implica autorizzazione, conferma fiscale o contabile.

Il dossier accetta anche file `.xlsx` con lo stesso tracciato degli estratti CSV supportati (metadati testuali e intestazioni invariate, un solo foglio corrispondente per documento). Il numero di riga è quello del foglio originale; il report include il nome del foglio e SHA-256 del documento, non dell'eventuale conversione. Le celle con formule, identificativi numerici o contenuti attivi sono rifiutate. I PDF restano evidenze da esaminare: non usare un'estrazione non verificata come movimento contabile.
