# Portafoglio — visualizzatore da smartphone

**Priorità attuale:** [roadmap operativa per sostituire Excel](docs/roadmap-operativa.md), con migrazione controllata, persistenza e verifica dei dati prima del deploy.

> **Stato del progetto al 01/12/2026:** il gestionale SQLite v3 è disponibile in ambiente locale di prova, separato dal servizio attivo. Consultare [stato e procedura di riconciliazione del capitolo 9](docs/chapter-9-status.md) prima di usare i dati reali o migrare. Le indicazioni storiche sul visualizzatore Excel qui sotto descrivono il sistema precedente, non certificano la parità funzionale del nuovo gestionale.

Pagina web (protetta da password) che mostra il portafoglio con **prezzi aggiornati in automatico**,
per qualsiasi strumento presente nel foglio Anagrafica di `Investimenti_Pro.xlsx`.

- **Posizioni, costi, proventi, minusvalenze, target, calendario** → letti dal file Excel su OneDrive
  (ogni 3 minuti al massimo). Il file Excel resta l'unico posto dove registri le operazioni.
- **Prezzi** → in cascata, per ogni strumento:
  1. Yahoo Finance (azioni, ETF, ETC di qualsiasi borsa): simbolo da "Codice borsa" (es. `XMIL:ENI` → `ENI.MI`),
     altrimenti ricerca automatica per ISIN;
  2. Simple Tools for Investors, CSV di fine giornata (titoli di Stato e sovranazionali, per ISIN di quotazione);
  3. Borsa Italiana, scheda dello strumento (URL in Anagrafica): copre BTP, BTP Valore/Italia, obbligazioni, certificati;
  4. prezzo salvato nell'Excel, se tutte le fonti falliscono (la pagina lo segnala).
- **Cambi** per titoli in valuta da Yahoo (`EURUSD=X` …).
- Calcoli identici al file Excel: rateo ACT/ACT a data valuta T+2, imposte 26% / 12,5% / quota titoli di Stato,
  redditi di capitale vs diversi, zainetto, regola del 48,08%, premi fedeltà, bollo; il TER è mostrato solo come informazione (è già nel prezzo).

## Cosa trovi nella pagina (sola consultazione)
- **Sintesi**: patrimonio, variazione del giorno, allocazione vs target, netto se vendi tutto, posizioni, prossimi incassi.
- **Scheda strumento**: grafico (1M–1A), posizione, tasse se vendi, **rendimento a scadenza** calcolato in autonomia
  (lordo/netto, con premio fedeltà, con ipotesi d'inflazione per i titoli indicizzati) e confrontato con i valori pubblicati
  da Borsa Italiana e Simple Tools for Investors, caratteristiche, eventi futuri, proventi per anno, movimenti.
- **Movimenti**: registro completo con filtri per tipo, strumento e anno.
- **Calendario**: cedole, rivalutazioni, premi e rimborsi futuri alle date di pagamento, con le stime segnalate.
- **Simula**: acquisto (anche di strumenti che non hai: basta l'ISIN) e vendita, con prezzo attuale, commissioni, Tobin tax,
  rateo, nuovo prezzo medio, pesi e allocazione prima/dopo, tasse e zainetto, rendimento a scadenza netto delle obbligazioni.
  Solo calcolo: nessun ordine, nulla viene salvato.
- **Fisco**: minusvalenze e scadenze, costi che paghi vs TER già nel prezzo, report annuale, posizioni chiuse.

### Titoli trattati per struttura (un unico motore: `lib/strutture.js`)
| Struttura | Rateo | Flussi | Fiscalità |
|---|---|---|---|
| Fisso (BTP, OLO, Bund, corporate) | ACT/ACT ICMA | cedola fissa | cedole al 12,5%/26%, plus/minus redditi diversi |
| Step-up (BTP Valore, BTP Più, Futura) | ACT/ACT col tasso del periodo | piano dal foglio *Piani cedolari*; premio fedeltà; rendimento anche al rimborso anticipato (BTP Più) | premio 12,5% |
| Zero coupon / BOT | nessuno | rimborso a 100 | scarto di emissione maturato = reddito di capitale (pro rata), resto plus/minus; BOT: rendimento semplice ACT/360 e composto |
| BTP Italia | reale × CI senza minimo | cedola reale × CI e rivalutazione semestrale, minimo CI = 1 | rivalutazione 12,5%; CI pagato in acquisto nel costo fiscale |
| BTP€i | reale × CI | cedole sul capitale rivalutato, capitale rivalutato a scadenza (minimo 100) | rivalutazione a scadenza 12,5% |
| CCTeu / Variabile | ACT/360 (CCTeu) | cedola in corso; future stimate uguali | come i fissi |

Coefficiente di indicizzazione con la formula del MEF: numero indice = I(m-3) + (g-1)/gg × [I(m-2) - I(m-3)], troncato alla
6ª e arrotondato alla 5ª cifra; CI = NI / NI base, idem. Cambio base FOI 2015→2025 con il raccordo ISTAT 1,214.
Verificato su valori ufficiali (`npm run test:strutture`): CI 1,02709 (BTP Italia mar-2028 al 14/09/2026), 1,02777
(nov-2028 al 22/11/2026), NI 120,03333 e 119,36452 (mag-2026), cedole reali 278,62 €, 168,03 €, 560,41 €, rateo Borsa
Italiana 0,30939. Indici FOI: foglio **Indici** dell'Excel + ultimo mese scaricato in automatico dall'ISTAT.
Date di regolamento e pagamento sul calendario TARGET2 (festività incluse). `npm run test:excel` confronta le formule
dell'Excel con il motore JavaScript.

### Dati di mercato (web app ed Excel)
Prezzi e anagrafica di qualsiasi ISIN da **Borsa Italiana** (scheda dello strumento, trovata dall'ISIN: prezzo, nome,
tipologia, struttura, godimento, scadenza, cedola, periodicità, lotto, TER, rendimenti a scadenza) e da **Simple Tools
for Investors** (tabella rendimenti completa e CSV di fine giornata); Yahoo Finance solo di riserva e per i cambi.
`node tools/prova-fonti.js IT0005532723 IE00B4L5Y983` mostra cosa arriva da ogni fonte.

L'Excel riceve gli stessi dati dalla web app con la query **DatiMercato** (`PowerQuery_DatiMercato.txt`): imposta su
Render `EXCEL_TOKEN` (almeno 32 caratteri) e lo stesso valore nel foglio Parametri. Senza `EXCEL_TOKEN` la rotta
`/api/excel/mercato` non esiste; con il token restituisce solo dati di mercato pubblici (nessun dato del portafoglio).

### Leggi e parametri: un solo punto da aggiornare
Aliquote per tipo di strumento, Tobin tax per anno, bollo, commissione standard e ipotesi d'inflazione sono nel foglio
**Parametri** dell'Excel: la web app li legge da lì. Dal 1° gennaio (nuova Legge di Bilancio) o dopo 6 mesi dall'ultima
verifica (Parametri → "Normativa verificata al") Excel e pagina mostrano un avviso finché non controlli e aggiorni la data.

Nuovo strumento? Basta aggiungerlo in Anagrafica con l'ISIN (e, per BTP/certificati, l'URL di Borsa Italiana).

## Sicurezza (leggi prima di pubblicare)

**Si entra solo da dispositivi registrati, con il loro sblocco** (passkey): impronta o Face ID sul telefono,
Windows Hello sul PC (impronta, volto **o solo il PIN del PC**: funziona anche senza lettore di impronte),
Touch ID o password del Mac. Niente password da ricordare, niente app di autenticazione.
Da un computer non registrato: il browser mostra un QR, lo inquadri con il telefono registrato e confermi con l'impronta.

**Cosa vede chi non è autorizzato:** solo la pagina di accesso. Codice, stili e dati del portafoglio non vengono
mai inviati prima dell'accesso: con gli strumenti per sviluppatori o leggendo il sorgente non c'è nulla da estrarre.

| Protezione | Come |
|---|---|
| Accesso | Passkey (standard WebAuthn/FIDO2): la chiave segreta resta nel chip sicuro del dispositivo; sul server solo la chiave pubblica. Sblocco del dispositivo (biometria/PIN) **obbligatorio** |
| Anti phishing | La passkey funziona solo sul tuo indirizzo: un sito falso non può usarla |
| Nuovi dispositivi | Solo con codice monouso valido 10 minuti, generato da un dispositivo già autorizzato. `SETUP_CODE` vale solo finché non esiste nessun dispositivo |
| Anti forza bruta | 5 errori per IP → blocco 15 minuti; 30 errori totali in un'ora → blocco per tutti; ritardo casuale |
| Sessioni | ID casuale a 256 bit solo sul server; cookie `__Host-` HttpOnly, Secure, SameSite=Strict; scade dopo 15 min di inattività e comunque dopo 12 ore; logout e riavvio la annullano |
| Pagina | Content-Security-Policy senza script inline né risorse esterne, HSTS, no-store, anti-iframe, noindex; si svuota dopo 5 minuti in background |
| File Excel | Link OneDrive solo nelle variabili del server. Consigliato cifrare il file (`XLSX_PASSWORD`) |

Lettura dell'Excel con ExcelJS (la libreria `xlsx` su npm ha vulnerabilità note senza correzione); `npm audit`: 0 vulnerabilità.
Gli URL di Borsa Italiana presi dall'Excel sono accettati solo se su `borsaitaliana.it`.

Test inclusi: `npm run test:security` (23 controlli HTTP) e `npm run test:e2e` (18 scenari in Chrome con
impronta simulata: dispositivo sconosciuto, invito riusato, SETUP_CODE dopo il primo dispositivo, riavvio,
passkey giusta senza impronta/PIN…).

### Cifrare il file Excel (consigliato)
Excel su PC/Mac → File → Informazioni → Proteggi cartella di lavoro → **Crittografa con password**, poi metti la
password in `XLSX_PASSWORD`. Il file cifrato si apre con Excel per PC, Mac e telefono (chiede la password), non
con Excel per il web; salva a mano dopo le modifiche.

### Cosa resta fuori dal controllo di qualsiasi app
- Chi ha in mano un tuo dispositivo **e** sa sbloccarlo (impronta/PIN) può entrare, come per la tua banca.
- Chi controlla il tuo account **Render, GitHub o Microsoft** può modificare le variabili o leggere il file:
  attiva la verifica in due passaggi su tutti e tre (lì puoi usare le passkey).
- Se perdi un dispositivo: rimuovilo dalla pagina (sezione Dispositivi) da un altro dispositivo e aggiorna `PASSKEYS`.
  Se li perdi tutti: su Render svuota `PASSKEYS`, rigenera `SETUP_CODE` e registra di nuovo.

## 0. Primo dispositivo (dopo la pubblicazione, punto 2)
1. Su Render → servizio → **Environment**: copia il valore di `SETUP_CODE` (generato da Render).
2. Apri l'indirizzo del servizio dal telefono → **Registra un nuovo dispositivo** → incolla il codice, dai un nome → conferma con l'impronta.
3. La pagina mostra il valore di `PASSKEYS`: copialo su Render → Environment → `PASSKEYS` → Save (il servizio si riavvia).
4. Per il PC: dal telefono, in fondo al portafoglio, **Aggiungi un dispositivo** → sul PC inserisci il codice →
   conferma con Windows Hello (PIN va benissimo) → aggiorna di nuovo `PASSKEYS` con il valore mostrato.

## 1. Link OneDrive del file
1. Su OneDrive (web o app) → `Investimenti_Pro.xlsx` → **Condividi**.
2. Impostazioni del link: **Chiunque abbia il link** · **Può visualizzare** → **Copia**.
3. Tieni il link segreto: lo inserirai solo come variabile d'ambiente su Render.

Importante: i valori letti sono quelli **salvati da Excel**. Dopo aver registrato operazioni, salva il file
(Excel su PC/web/app salva in automatico su OneDrive).

## 2. Pubblicazione su Render
1. Crea un repository GitHub privato con questa cartella (senza `node_modules`).
2. Render → **New → Blueprint** → scegli il repository (usa `render.yaml`).
   In alternativa **New → Web Service**: build `npm ci`, start `npm start`.
3. Variabili d'ambiente:
   - `SETUP_CODE` — la genera Render da solo (usata solo per il primo dispositivo)
   - `ONEDRIVE_URL` — il link copiato al punto 1
   - `PASSKEYS` — vuota all'inizio: la compili dopo aver registrato i dispositivi (punto 0)
   - `XLSX_PASSWORD` — se hai cifrato il file (consigliato)
   - facoltative: `SESSION_IDLE_MIN` (default 15), `SESSION_MAX_HOURS` (default 12), `PRICE_TTL_MIN` (default 5), `XLSX_TTL_MIN` (default 3)
4. Apri l'indirizzo `https://<nome>.onrender.com` dal telefono → Condividi → **Aggiungi a schermata Home**.

Piano gratuito (Free): il servizio si spegne dopo 15 minuti senza visite e la prima apertura successiva attende
circa un minuto. Le ore gratuite (750 al mese) sono condivise da tutti i servizi Free dello stesso account:
non usare servizi di "ping" per tenerlo sveglio se hai altri servizi Free, si esaurirebbero e Render li sospenderebbe
tutti fino al mese successivo. Sempre acceso: Render → servizio → Settings → Instance Type → **Starter**
(o `plan: starter` in `render.yaml`). Nient'altro cambia.

Non cambiare l'indirizzo del servizio dopo aver registrato i dispositivi: le passkey sono legate all'indirizzo.

## Se il link OneDrive non funziona
Il server prova tre modi di scaricare il file. Se OneDrive li blocca tutti, la pagina mostra l'errore e il pulsante
**Carica il file Excel**: carichi l'xlsx dal telefono e i prezzi restano automatici.
Il file caricato resta solo in memoria (mai su disco) e si perde quando il servizio si riavvia.

## Prova in locale
Copia `Investimenti_Pro.xlsx` in questa cartella, poi (Windows, Mac o Linux, Node.js 22):
```
npm install
npm run locale                                    # http://localhost:3000, solo da questo computer; il codice per
                                                  # registrare il dispositivo compare nel terminale
npm test                                          # calcoli con prezzi simulati
npm run test:strutture                            # motore titoli contro valori ufficiali MEF / Borsa Italiana
npm run test:excel                                # formule Excel = motore della web app
npm run test:security                             # 23 controlli di sicurezza HTTP
npm run test:e2e                                  # 18 scenari con impronta simulata (Python + Playwright)
```

## Note
- Prezzi in genere ritardati di 15 minuti (Yahoo) o di fine giornata (Borsa Italiana, Simple Tools for Investors).
- Le fonti sono siti pubblici senza API ufficiale: se uno cambia formato, si passa alla fonte successiva.
- Stime informative: fanno fede le imposte applicate dal broker.
