# Capitolo 9 — Stato al 01/12/2026

Aggiornamento operativo del 1 dicembre: il workbook è stato elaborato localmente su copie indipendenti. La parità tecnica iniziale e il ripristino del backup cifrato v3 sono stati verificati. La riconciliazione documentale e l'autorizzazione al passaggio definitivo restano aperte. Gli esiti del pilot sintetico sono nella [roadmap operativa](roadmap-operativa.md#verifiche-operative-del-1-dicembre-2026).

## Perimetro e stato

Il gestionale SQLite v3 è un ambiente locale di prova separato dal gestionale attivo. Non è un archivio certificato, né un sistema già autorizzato alla sostituzione di Excel. Il capitolo 9 ha completato le funzioni ordinarie del gestionale e i relativi collaudi sintetici; la chiusura integrale resta condizionata ai limiti espliciti sotto elencati.

| Blocco | Stato |
|---|---|
| 9.1–9.12 | Moduli gestionali sviluppati e sottoposti a test; v2 e interfaccia v3 mantengono perimetri distinti. |
| 9.R.1 | Flussi effettivi separati dalle stime fiscali, rendimenti e controllo sessioni; sicurezza completa nel capitolo 10. |
| 9.R.2 | Modello multi-deposito, conti, rapporti fiscali, associazioni, movimenti, valorizzazioni, calendario, storico, import/export e gate di migrazione in copia v3. Riconciliazione effettiva non eseguita. |
| 9.R.3 | Condizioni temporali, attivazioni supportate, trasferimenti titoli completati, split e raggruppamenti esatti, registro eventi nella PWA v3. Eventi complessi ancora non supportati. |
| 9.R.4 | Riduzione del lavoro duplicato, prova al limite attuale (100 strumenti, 100 conti, 2.000 movimenti); non estesi i limiti strutturali. |
| 9.R.5 | Confronto read-only Excel–SQLite e test sintetico completo della catena di migrazione; confronto con il patrimonio reale ancora non effettuato. |

## Risultati verificati

- Codice verificato: 2d868ea69650dfdbf13ec1b5b2a5c8be8bfbf36b.
- Workflow UI e backend: https://github.com/nickg1093/Portafoglio/actions/runs/46673251611 — esito positivo: 36 suite Node e 1 suite Python, 110 combinazioni v2 e 130 v3 (5 viewport, 2 temi).
- Test di carico finale: 100 strumenti, 100 conti, 100 depositi, 2.000 movimenti/posizioni, 131 sessioni, 13.100 osservazioni. Contesto 36 ms, replay 69 ms, sintesi 152 ms, storico 2.386 ms, RSS 180 MiB. Misure sintetiche sul runner GitHub, non una garanzia di latenza o RAM in produzione.
- Workflow mercati sul precedente commit di codice 8ce11f7fd65eb403208c439d11287036d665a750: https://github.com/nickg1093/Portafoglio/actions/runs/46672269824 — esito positivo. Le lacune e fonti provvisorie rimangono tali.

## Procedura locale, senza dati personali in GitHub

Usare Node 22 e Python 3.10+ con SQLite compatibile con le tabelle STRICT. Tutti i percorsi dei dati devono stare fuori dalla repository, in un'area privata e protetta. Non usare l'archivio attivo come destinazione, non committare file Excel/SQLite e non caricarli nei workflow.

1. Su copia decifrata, salvata e chiusa del workbook originale: `python tools/import_excel.py "<workbook.xlsx>" "<nuovo-v1.db>"`. L'import non sovrascrive un archivio esistente.
2. Verifica baseline: `python tools/reconcile_excel.py "<workbook.xlsx>" "<nuovo-v1.db>"`. Il controllo confronta tutte le tabelle dello schema iniziale, escludendo dispositivi e audit; confronta anche le celle archiviate e il digest del file, ignorando solo l'istante di importazione. Non ricalcola le formule Excel. Non certifica la loro correttezza.
3. Per il confronto del motore contabile con i risultati Excel salvati: `python test/ledger_excel_test.py "<workbook.xlsx>"`. Gli altri test fiscali e di rendimento richiedono i rispettivi input/profili documentali. Consultare la documentazione dei motori.
4. Creare una nuova baseline v2 senza modificare il v1: `python tools/stage_market.py "<nuovo-v1.db>" "<baseline-v2.db>"`. Usare un v1 chiuso, privo di file WAL/SHM/journal; lo strumento rifiuta destinazioni esistenti, controlla integrità e conservazione delle tabelle originarie. Conservare il v2 come baseline immutabile. Il nuovo passaggio deve superare il collaudo sintetico aggiornato; non certifica dati reali.
5. Creare la copia indipendente: `node tools/stage-custody.js "<baseline-v2.db>" "<copia-v3.db>"`.
6. Effettuare le associazioni e la riconciliazione documentale, senza dedurre il deposito dal nome o dal conto. `node tools/reconcile-custody.js "<baseline-v2.db>" "<copia-v3.db>"` verifica la parità tecnica iniziale e l'integrità dei dati originari. Le associazioni mancanti bloccano l'esito. Le successive operazioni/rectifiche reali non vanno confuse con questa parità di migrazione.
7. Conservare entrambi i report; un esito review_required non autorizza la promozione. Prima di dismettere Excel occorrono i capitoli 10–12.

## Limiti aperti (non considerati completati)

- 9.R.3: fusioni, scissioni/spin-off, rimborsi parziali di capitale, diritti, frazioni liquidate, cambio identità/intestatari o regime, costo ricevuto divergente, trasferimenti non ancora ricevuti, rettifica congiunta/reversal di eventi e valorizzazione dei flussi non monetari per rendimenti individuali. Le condizioni contrattuali non supportate dal motore restano candidate. Non simulare questi eventi con acquisti e vendite fittizi.
- 9.R.4: oltre i limiti attuali è necessaria una progettazione specifica (paginazione, replay/checkpoint invalidabili, test di crescita). Il test con 2.000 movimenti non prova capacità a 50.000 movimenti o 500 strumenti, né carico concorrente o consumo complessivo del server.
- 9.R.5: il file reale non è stato accessibile nel presente collaudo. Il workbook, gli estratti conto, le date valuta, i costi e le basi fiscali effettive devono essere confrontati localmente; saldi, rendimenti e patrimonio reale non certificati.
- Funzioni avanzate rispetto all'Excel: verificare parità funzionale per i casi d'uso reali e le funzionalità ancora prive di evidenza, incluse liquidazione ipotetica e rendimenti netti a scadenza, benchmark total return, checkpoint TWR, import di estratti conto, tariffari, flussi societari complessi.
- Capitoli 10–12: persistenza remota cifrata e verificata prima della conferma delle scritture, ripristino, sicurezza passkey e revoca, runtime mercato, copertura dati ufficiali, riconciliazione reale, carico/continuità Render e pubblicazione controllata.

Nessun deploy Render, modifica del patrimonio reale o attivazione automatica della v3 è stata eseguita in questo intervento. Il software rimane fail-closed nei casi non supportati, e le lacune non vengono sostituite da risultati inventati.

## 9.R.3d.2a — Anteprima concambio senza conguaglio (collaudo sintetico superato)

Il modulo `lib/custody-merger-preview.js` prepara soltanto una simulazione read-only di concambio integrale fra due strumenti unitari distinti, nella stessa valuta e con ISIN detenuti distinti. Richiede evidenza per tutti i depositi, rapporto amministrato, rapporto razionale esatto entro 18 decimali, quantità ricevute e costi documentati identici al replay. Distingue eventuali posizioni già presenti nello strumento ricevente. Blocca storico non associato, regolamenti incerti, transiti e movimenti contestuali o successivi. Non decide la neutralità fiscale: taxStatus=not_determined. Non esiste commit, API o UI di registrazione del concambio in questo sottoblocco. Il risultato non è un movimento contabile, né una certificazione. La fase resta aperta fino a replay, fiscalità, valutazioni, rendimenti, audit atomico e interfaccia verificati.

## 9.R.3d.2b — Replay contabile opt-in del concambio (collaudo sintetico superato)

Il nucleo ledger accetta le due gambe di concambio solo con allowCorporateExchanges=true, mai attivato dai consumer ordinari. Uscita integrale e ricezione contigua, stessa data, stesso identificativo e conto sintetico, valuta uguale, rapporto razionale esatto e costo conservato. Nessun movimento monetario fittizio, realizzo o commissione; non è una determinazione di neutralità fiscale. Il test copre anche la vendita successiva del titolo ricevente. La coppia orfana, i costi/rapporti incoerenti e i campi monetari vengono rifiutati. Non esiste ancora persistenza, integrazione con custodia, API o PWA: rimangono necessari validazione documentale, audit atomico, fiscalità e sospensione dei rendimenti non riconciliati. Collaudo anteprima precedente: https://github.com/nickg1093/Portafoglio/actions/runs/46677288891.

## 9.R.3d.2c — Replay multi-deposito in anteprima (collaudo sintetico superato)

L'anteprima costruisce esclusivamente in memoria coppie di gambe per ogni deposito e richiama il replay di custodia con allowMergerPreview=true. Il replay verifica la copertura di tutte le posizioni originarie, l'ordine atomico dell'intero evento, le quantità e i costi precedenti, il rapporto amministrato, valuta e identità degli strumenti. Confronta posizioni finali, costo complessivo, flussi effettivi e lacune con lo storico invariato. Il percorso ordinario non abilita l'opzione; il caricamento da SQLite non riconosce eventi di concambio, e non vi è un percorso di scrittura. Il trattamento fiscale e i rendimenti individuali restano non determinati. Collaudo replay precedente: https://github.com/nickg1093/Portafoglio/actions/runs/46678122977.

## 9.R.3d.2d — Evidenza e proiezione fiscale del concambio (collaudo sintetico superato)

Anteprima estesa con fiscalEvidence facoltativa: un documento per deposito/rapporto amministrato, medesimi intestatari, continuità fiscale, costo fiscale di uscita e ricevuto coincidenti con i costi contabili, ritenute, imponibili e minusvalenze create/usate pari a zero documentato. Non è un accertamento legale o fiscale; i casi divergenti, mancanti o fuori periodo restano esclusi. Le gambe vengono proiettate nel motore fiscale in memoria per il solo caso documentato, senza modifica dei pool o dei certificati reali. Nessun movimento è salvabile. Restano da integrare rendimenti, registrazione, audit, rilettura e UI. Collaudo multi-deposito: https://github.com/nickg1093/Portafoglio/actions/runs/46678841721.

## 9.R.3d.2e — Rendimenti e perimetro del concambio (collaudo sintetico superato)

Il motore performance riconosce le coppie documentate di gambe non monetarie: patrimonio e complesso dei titoli non ricevono flussi fittizi, e le classi restano calcolabili solo se entrambe le gambe ricadono nella stessa classe. Il rendimento individuale e delle classi attraversate resta indisponibile in assenza del valore di mercato del flusso; il costo fiscale o contabile non viene usato come sua proxy. Coppie orfane, non documentate, non contigue, in depositi distinti o con flusso monetario bloccano i risultati. L'anteprima espone la revisione dei perimetri e i depositi interessati, senza produrre valori di mercato inventati. Restano da collegare i dati persistiti, lo storico e i filtri PWA al registro degli eventi; nessuna scrittura ancora autorizzata. Collaudo fiscale: https://github.com/nickg1093/Portafoglio/actions/runs/46679331833.

## 9.R.3d.2f — Registrazione atomica locale del concambio (collaudo sintetico superato)

La conferma vincolata al digest richiede documento fiscale completo, attore e motivazione. Scrive tutte le gambe, associazioni e audit in BEGIN IMMEDIATE; rilettura verifica revisioni, completezza, identità, storico dei due titoli ed evidenza fiscale. Replay e proiezione fiscale sono verificati prima del commit. Le gambe sono protette nel registro generico; correzioni storiche che invalidano il digest non sono ammesse. Lo storico esclude i flussi fittizi, le chiusure per concambio e blocca perimetri attraversati senza valore di mercato. Rimane ambiente v3 locale: nessuna API/PWA di scrittura per il concambio, nessuna persistenza remota o certificazione. Collaudo rendimenti: https://github.com/nickg1093/Portafoglio/actions/runs/46680172521.

## 9.R.3d.2g — API e interfaccia PWA locale del concambio (collaudo sintetico superato)

Le rotte /api/v3/mergers/preview e /commit riusano le protezioni di origine, passkey e actor server-side della copia locale. La sezione Eventi mostra registro fusioni, form per tutti i depositi aperti dello strumento originario, quantità e costi documentati, attestazioni fiscali e conferma separata vincolata al digest. Date e decimali tramite controlli italiani condivisi. Nessuna scrittura in anteprima, nessun retry automatico dopo esito incerto, nessuna modifica isolata delle gambe dai registri generici. Test HTTP su SQLite separato e browser con motori effettivi. Perimetro limitato a concambio integrale documentato senza conguagli né divergenze fiscali; nessuna promozione produttiva, riconciliazione reale ancora necessaria. Collaudo precedente: https://github.com/nickg1093/Portafoglio/actions/runs/46681113663.

Collaudo conclusivo 9.R.3d.2a–2g: https://github.com/nickg1093/Portafoglio/actions/runs/46684726675 (API e Chrome inclusi). Resta il perimetro ristretto documentato.

## 9.R.3d.3a — Anteprima scissione/spin-off (collaudo sintetico superato)

Solo scissione con quantità originaria invariata, un titolo derivato unitario con ISIN distinto e stessa valuta, nessun conguaglio, medesimo deposito e regime amministrato. Tutti i depositi aperti devono documentare quantità ricevuta e ripartizione assoluta del costo; la somma del costo trattenuto e attribuito deve coincidere esattamente con il costo originario, incluse eventuali posizioni già detenute nel ricevente. Nessuna inferenza fiscale o di prezzo, nessuna scrittura o replay della scissione. Restano replay contabile, integrazione fiscale e rendimenti, registrazione e UI. I test sintetici usano SQLite query_only e verificano l'invarianza integrale del database.

## 9.R.3d.3b–3c — Replay contabile e multi-deposito dello spin-off (collaudo sintetico superato)

Gambe Scissione costo uscita e Scissione titoli entrata, opt-in esclusivamente in memoria: la prima mantiene le quantità del titolo originario e trasferisce soltanto il costo documentato; la seconda riceve quantità e costo. Rapporto esatto, costo pregresso, coppie adiacenti, copertura di tutti i depositi, nessun cash e nessun realizzo. Verifica del replay completo nell'anteprima, incluse posizioni riceventi preesistenti e vendite successive nei test del motore. Non sono ancora supportate scrittura, fiscalità e rendimenti. Il test 3a è stato corretto per evitare transazioni annidate (b746f77).

## 9.R.3d.3d–3e — Evidenze fiscali e rendimenti dello spin-off (collaudo sintetico superato)

Il caso documentato richiede per ogni deposito costo fiscale precedente, residuo sul titolo originario e costo attribuito al derivato esattamente coincidenti con le basi contabili, identità degli intestatari, rapporto amministrato e imponibili, ritenute, minusvalenze create/usate pari a zero documentato. Non è una classificazione fiscale automatica. Il motore dei rendimenti verifica le coppie per tipo, non accetta commistioni di concambi e scissioni; a livello aggregato il flusso non monetario è interno, mentre per strumenti e classi attraversate resta indispensabile il valore di mercato. Nessuna scrittura o risultato certificato. Collaudo 3a: https://github.com/nickg1093/Portafoglio/actions/runs/46686862169.

## 9.R.3d.3f–3g — Persistenza atomica, API e PWA spin-off (collaudo sintetico superato)

Registro separato custody_spinoff_v1, con digest di conferma, audit legato a tutte le gambe, identità, storico e documenti fiscali; rilettura e proiezione contabile/fiscale verificate prima del commit. Le gambe sono protette dai registri generici. Lo storico distingue flussi non monetari e non attribuisce rendimenti individuali senza valore di mercato. API locali /spinoffs/preview e /commit con passkey e actor lato server, form italiano e registro dedicato nella PWA, conferma separata. Test di rollback, manomissione, duplicati, storico, HTTP e Chrome. Perimetro ristretto: un derivato, quantità originaria invariata, assenza di conguaglio, costi fiscali concordanti e stessa valuta/deposito. Nessuna promozione produttiva o certificazione reale.

Collaudo conclusivo 9.R.3d.3a–3g: https://github.com/nickg1093/Portafoglio/actions/runs/46688203081 (API e Chrome inclusi).

## 9.R.3d.4a–4c — Anteprima e replay del rimborso parziale di capitale (collaudo sintetico superato)

Caso ristretto: strumento unitario EUR, quantità invariata, accredito già regolato in data evento, conto monetario EUR dello stesso rapporto amministrato, tutti i depositi documentati, riduzione di costo pari al lordo e non superiore al costo residuo. Ritenuta effettiva e netto espliciti, quadratura in centesimi; nessuna inferenza fiscale, nessun realizzo né provento ordinario contabile, nessuna compravendita fittizia. Replay opt-in verifica posizione e flussi monetari per conto, anche se condiviso, in memoria. Test di vendita successiva, evidenze, limiti e query_only. Restano integrazione fiscale, rendimenti, persistenza e UI. Non supportati rimborsi con annullamento di unità, nominale variabile, eccedenza del costo, valuta diversa o regolamento differito.

## 9.R.3d.4d–4e — Fiscalità documentata e rendimenti dei rimborsi di capitale (collaudo sintetico superato)

Anteprima contabile anche con ritenute registrate non nulle; la proiezione fiscale abilitata al futuro salvataggio è limitata a costo fiscale pregresso/residuo documentati coincidenti con la contabilità, restituzione di capitale pari al lordo e imponibili, ritenute, perdite create/usate pari a zero documentato. Non è una classificazione fiscale automatica. Il rimborso è flusso positivo nel perimetro titoli e interno nel patrimonio complessivo; il TWR richiede checkpoint documentati, non una chiusura giornaliera inventata. Incassi storici comprendono il capitale restituito senza classificarlo come reddito ordinario. La serie di riferimento attraversata dall'evento è esclusa finché non riconciliata. Collaudo 4a–4c: https://github.com/nickg1093/Portafoglio/actions/runs/46689009560.

## 9.R.3d.4f–4g — Persistenza atomica, API e PWA dei rimborsi di capitale (collaudo sintetico superato)

Registro separato custody_capital_return_v1: digest con evidenze e saldo ricostruito, actor server-side, protezione delle gambe, controllo duplicato per evento e riferimenti accredito, segnalazione/blocco di versamenti generici coincidenti con importi del rimborso, conferma che l'accredito non sia già registrato. Scrittura in transazione e verifica fiscale/contabile prima del commit. Il caso salvabile richiede saldo iniziale precedente all'evento e quadratura del conto dopo il rimborso. API /capital-returns/preview e /commit locali e form italiano con deposito/conto, importi effettivi e basi documentate, registro e conferma separata. Test di rollback, duplicati, storico, HTTP, Chrome. Non supportate per la scrittura basi/ritenute non nulle, eccedenze, regolamenti differiti, variazione nominale o quantità. Nessuna certificazione reale o promozione produttiva.

Collaudo conclusivo 9.R.3d.4a–4g: https://github.com/nickg1093/Portafoglio/actions/runs/46691130386 (API, rate limit e Chrome inclusi).

## 9.R.3d.5a — Anteprima ciclo di vita dei diritti di opzione (collaudo sintetico superato)

Caso ristretto: assegnazione gratuita documentata di diritti interi con ISIN distinto, strumento Azione unitario EUR, diritto di tipo Diritto di opzione (anagrafica sintetica diretta; editor da estendere), rapporto e prezzo di sottoscrizione documentati, sottoscrizione della stessa azione. Ogni deposito amministrato documenta costo trattenuto/attribuito, esercizi e vendite parziali, scadenza esplicita dell'intero residuo, conti EUR dello stesso rapporto. Le azioni e il costo aumentano in esercizio per corrispettivo, spese e costo dei diritti consumati; la vendita e scadenza mostrano soltanto risultato economico ante imposte, non minusvalenze fiscali. Riparto proporzionale a 18 decimali con ultimo residuo esatto. Nessuna scadenza presunta, nessuna compravendita fittizia, nessun replay delle nuove operazioni nel registro ordinario, nessuna quadratura del saldo o scrittura. Esclusi diritti acquistati o già registrati, altri movimenti contestuali/successivi sulle due anagrafiche, frazioni, valuta, diverso strumento sottoscritto, regolamento differito (da documentare esplicitamente nei passi seguenti). Restano replay, fiscalità, rendimenti, persistenza, API/PWA e riconciliazione reale.

## 9.R.3d.5b–5c — Replay contabile dei diritti e flussi multi-deposito (collaudo sintetico superato)

Sei operazioni dedicate, non compravendite ordinarie, abilitate esclusivamente nel replay ipotetico in memoria. Assegnazione ed esercizio hanno coppie adiacenti nello stesso deposito; il costo ripartito e quello consumato sono verificati con precisione esatta e arrotondamento del costo medio a 18 decimali. L'esercizio aggiunge costo del diritto, pagamento e spese al titolo; vendita e scadenza realizzano risultato contabile separato dalla fiscalità. Verifica delle posizioni e dei flussi per conto rispetto alla simulazione, compresi residui e scadenze non confermate. Nessuna quadratura di estratti conto, persistenza o proiezione fiscale ancora. Collaudo 5a corretto: asserzione del messaggio di rifiuto (1b5d016).

## 9.R.3d.5d–5e — Evidenze fiscali e rendimenti dei diritti (collaudo sintetico superato)

Regolamento in data evento esplicito per esercizio e vendita. Evidenza distinta per assegnazione e ogni azione, costi fiscali concordanti e imponibili/ritenute/minusvalenze pari a zero documentato, risultato economico di cessione/scadenza nullo nel caso ristretto. I casi con utili, perdite, imposte o basi divergenti restano simulabili contabilmente ma non fiscalmente autorizzati alla scrittura. Rendimenti: coppie assegnazione/esercizio verificate, mantenuti addebito di sottoscrizione e incasso netto/lordo della vendita; nessun apporto esterno al patrimonio; strumenti e classi attraversate sospesi senza valorizzazione del flusso non monetario. TWR richiede checkpoint. Nessuna scrittura ancora.

## 9.R.3d.5f — Persistenza atomica dei diritti (collaudo sintetico superato)

Solo ciclo integralmente chiuso con evidenze fiscali a zero e basi coincidenti, nessuna duplicazione di addebiti/accrediti, saldo monetario ricostruito e verificato per data e conto. Manifest deterministico delle gambe, audit separato custody_rights_v1, verifica delle revisioni, identità, storico e delle evidenze alla rilettura; nessuna modifica isolata. Commit in transazione e confronto replay e fiscalità. I cicli aperti e i casi fiscali non nulli restano senza scrittura. Storico: coppie non monetarie bloccano perimetri parziali, conservando incassi e sottoscrizioni. I diritti non sono acquistabili tramite il registro ordinario. Ancora da collegare API e UI. Collaudo 5b–5c: https://github.com/nickg1093/Portafoglio/actions/runs/46694194359.

## 9.R.3d.5g — API e interfaccia PWA diritti (collaudo sintetico superato)

Anagrafica v3 con Diritto di opzione unitario EUR e scadenza obbligatoria; operazioni ordinarie sul diritto bloccate. Registro Eventi e condizioni, modulo con depositi e azioni aggiungibili/rimuovibili, controlli italiani, evidenze facoltative per sola anteprima, conferma separata disponibile soltanto per ciclo chiuso documentato e quadratura positiva. API /rights/preview e /commit con sessione passkey e actor lato server, nessun accesso al database attivo. Test HTTP in router separato (limite 120 invariato), browser con anteprima incompleta senza conferma e ciclo chiuso, convivenza con altri eventi. Limite prudenziale 132 controlli monetari data/conto; riconciliazione separata oltre il limite. Nessuna certificazione reale o promozione produttiva. Collaudi 5d–5e https://github.com/nickg1093/Portafoglio/actions/runs/46694865538 e 5f https://github.com/nickg1093/Portafoglio/actions/runs/46695737624.

Collaudo conclusivo 9.R.3d.5a–5g: https://github.com/nickg1093/Portafoglio/actions/runs/46696592169.

## 9.R.3d.5h — Diritti con effetti fiscali documentati (collaudo sintetico superato)

Estensione al caso ordinario documentato di redditi diversi con base fiscale coincidente con il risultato contabile di vendita/scadenza, effettiva ritenuta, minusvalenze create/usate esplicite; nessun automatismo sulla natura del reddito. Replay fiscale completo in sola lettura con zainetto antecedente riconciliato, confronto degli eventi già registrati e dei residui, blocco di sovrapposizioni fiscali intragiornaliere, approvazione vincolata al risultato fiscale, verifica atomica dopo scrittura. I casi a zero preesistenti restano compatibili. Restano esclusi basi divergenti, altri trattamenti, effetti fiscali non documentati, cicli aperti e regolamento differito. Test sintetico con utilizzo 5, plus 9, ritenuta 1,04, perdita successiva 40. Nessuna certificazione reale.

## 9.R.3d.6a–6c — Liquidazione delle frazioni da raggruppamento (collaudo sintetico superato)

Caso ristretto: azione EUR con unità intere iniziali, stesso ISIN, raggruppamento con quantità intera ricevuta e frazione razionale ridotta esatta, inclusi depositi senza frazione e liquidazione dell'intera posizione. Costo frazione proporzionale arrotondato a 18 decimali e costo residuo verificati con documento; accredito effettivo, spese e ritenute distinte, regolamento in data evento, conto dello stesso rapporto amministrato. Operazione dedicata nel replay opt-in: conserva quantità, costi, risultati e flussi per deposito e conto; nessuna vendita fittizia, nessun prezzo inventato, nessuna scrittura o qualificazione fiscale. Restano fiscalità, rendimento, persistenza, API/PWA, regolamento differito e casi con ISIN diverso/conguaglio di fusione.

Collaudo 6a–6c: https://github.com/nickg1093/Portafoglio/actions/runs/46698225970.

## 9.R.3d.6d–6f — Fiscalità, rendimenti e persistenza delle frazioni (collaudo sintetico superato)

Evidenze fiscali per tutti i depositi, ordine esplicito coerente con le gambe, costo fiscale coincidente, trattamento ordinario documentato per redditi diversi, ritenute e perdite create/usate riconciliate con lo zainetto antecedente. Replay fiscale dell'intero archivio in sola lettura, nessun effetto retroattivo non riconciliato, confronto integrale delle proiezioni e trasferimenti prima/dopo scrittura. Accredito positivo nel perimetro titoli e interno nel patrimonio, benchmark escluso se attraversa l'evento, TWR subordinato a checkpoint. Salvataggio locale atomico con audit, controllo duplicato e saldi, protezione delle gambe, identità, storico e fiscalità. Test di rollback, zainetto, manomissione e rendimenti. Restano API/PWA, casi con basi divergenti, conguagli di fusione e regolamenti differiti. Nessuna certificazione reale.

## 9.R.3d.6g — API e interfaccia PWA liquidazione frazioni (collaudo sintetico superato)

API locali /fractions/preview e /commit, protezioni sessione e approvazione lato server, registro Eventi e condizioni. Modulo italiano per quantità intere, frazione razionale ridotta, costi, accrediti, ordine e trattamento fiscale documentati; anteprima senza scritture possibile anche senza evidenze fiscali, conferma separata solo dopo quadrature. Test HTTP e Chrome, coesistenza con eventi precedenti. Nessuna promozione produttiva. Collaudo dei motori 6d–6f: https://github.com/nickg1093/Portafoglio/actions/runs/46700642911.

Collaudo conclusivo 6a–6g: https://github.com/nickg1093/Portafoglio/actions/runs/46701285054.

## 9.R.3d.7a–7c — Concambio con conguaglio monetario (collaudo sintetico superato)

Anteprima e replay opt-in di concambio tra azioni unitarie EUR con ISIN distinti; rapporto rappresentabile entro 18 decimali, intera posizione originaria per deposito, costo originario ripartito documentalmente tra azioni ricevute e parte monetaria, nessuna ripartizione presunta. Coppie adiacenti dedicate, copertura di tutti i depositi, risultato economico sul conguaglio, accredito effettivo distinto da spese e ritenute, conto del medesimo rapporto, regolamento contestuale, riferimenti univoci nel singolo evento. Verifica posizioni, costo aggregato e flussi per conto. Nessuna scrittura o qualificazione fiscale, nessuna fusione con pagamento a debito o frazione non rappresentabile. Restano fiscalità, rendimento, saldo/duplicati storici, persistenza e API/PWA.

Collaudo 7a–7c: https://github.com/nickg1093/Portafoglio/actions/runs/46708464225.

## 9.R.3d.7d–7f — Fiscalità, rendimenti e persistenza del concambio monetario (collaudo sintetico superato)

Caso documentato di basi fiscali coincidenti e trattamento ordinario dei redditi diversi, ordine esplicito, ritenute e minusvalenze riconciliate con zainetto antecedente. La gamba ricevente resta neutra, la gamba uscente conserva il conguaglio. Flussi aggregati mantengono l'accredito senza apporto esterno, perimetri individuali sospesi senza valorizzazione non monetaria. Audit separato, manifest delle gambe, protezione delle revisioni, controllo duplicato e saldi, verifica della proiezione fiscale prima/dopo commit in transazione. Restano API/PWA, basi divergenti, conguagli a debito e regolamenti differiti. Nessuna certificazione reale.

Collaudo 7d–7f: https://github.com/nickg1093/Portafoglio/actions/runs/46709843152.

## 9.R.3d.7g — API e interfaccia PWA concambio con conguaglio (collaudo sintetico superato)

API locali /merger-cash/preview e /commit, conferma autenticata e actor lato server, registro dedicato, form italiano per azioni originaria/ricevente, ripartizione del costo, conguaglio facoltativo per deposito, evidenze fiscali e saldi. Anteprima senza scritture possibile anche senza evidenze fiscali; nessuna conferma se non riconciliato. Test HTTP e Chrome e convivenza con eventi precedenti. Nessuna promozione produttiva; restano basi divergenti, conguagli a debito e regolamenti differiti.

Collaudo conclusivo 7a–7g: https://github.com/nickg1093/Portafoglio/actions/runs/46711463833.

## 9.R.3d.8a — Successione ISIN documentata (collaudo sintetico superato)

Caso ristretto di azione EUR, unità, rapporto 1:1, ISIN distinti, nuova anagrafica priva di movimenti, stesso strumento economico e intestatari documentati. Riutilizza il replay di concambio non monetario con sottotipo esplicito identity_successor, audit, evidenze fiscali a zero e atomicità già collaudati; nessuna modifica dell'anagrafica originaria. Vincolo temporale: nessuna operazione precedente/contestuale sul successore o contestuale/successiva sull'origine fuori dalle gambe documentate. Verificato sia nel replay in memoria sia nella rilettura. Blocco se calendario futuro o condizioni versionate da riconciliare. Registro e form dedicati, stessa API dei concambi, nessuna promozione produttiva. Restano cambi ticker a ISIN invariato, strumenti diversi, condizioni temporali di intestatari e regime fiscale, trasferimenti con basi divergenti e valorizzazioni individuali.

Test HTTP e Chrome dedicati alla successione ISIN: anteprima senza scritture, approvazione vincolata all'attore, separazione dal registro fusioni, rifiuto del vecchio ISIN dopo la decorrenza, compatibilità con eventi esistenti. Il test di carico HTTP usa istanza separata e mantiene il limite operativo invariato.

Collaudo conclusivo 8a: https://github.com/nickg1093/Portafoglio/actions/runs/46714462977.

## 9.R.3d.8b–8g — Ticker, intestatari e transizioni di rapporto (collaudo sintetico superato, perimetro ristretto)

Registro append-only custody_identity_v1 con catena di revisioni, decorrenza, fonte, attore, motivazione. Alias ticker documentato e consultabile alla data, visualizzazione attuale distinta dal ticker anagrafico usato per fonti e replay; nessuna modifica automatica di mercato. Evidenza iniziale degli intestatari con codice pseudonimo H-... e riferimento documentale, non dati personali. Transizione tra record distinti dello stesso intermediario solo con origine amministrata, posizioni/conti/residui fiscali riconciliati a zero, destinazione non movimentata, saldi di apertura zero e attestazioni; nessun trasferimento implicito di attività, basi o minusvalenze. Vincoli temporali nei movimenti e nelle relazioni, impronta delle fonti di chiusura, audit atomico e replay invariato. Destinazione non amministrata esplicitamente fuori dal motore fiscale. Casi con attività o residui aperti in anteprima bloccante, cambi in corso non supportati; non si considera questo perimetro equivalente a migrazione patrimoniale reale. API e PWA locali con test sintetici. Nessuna certificazione reale o promozione produttiva.

Rafforzamento 8g: test HTTP e Chrome della transizione effettiva a saldo zero e del blocco con attività residue, vincoli anche sulle osservazioni monetarie prima dell'apertura e sulla prima decorrenza degli intestatari. Lettura delle evidenze fiscali limitata a 4000 record per il controllo; oltre il limite riconciliazione separata. Correzione del conflitto di identificatore del router nel commit 87ae9cf70118992d7ea7d580f56052b134560e31; controllo dello stato disabilitato del form catalogo nello stesso evento JS, per evitare una race nel test Chrome.

Collaudo conclusivo 8a–8g: https://github.com/nickg1093/Portafoglio/actions/runs/46716950763.

## 9.R.3d.9a–9c — Divergenza delle basi e trasferimenti in transito (in collaudo)

Anteprima economica di trasferimento con basi fiscali documentate divergenti, distinta dalla registrazione ordinaria: nessuna attestazione di continuità fiscale inventata o approvazione restituita; nessuna scrittura. Trasferimenti in transito reali per depositi dello stesso rapporto amministrato: uscita autonoma, ricezione in data successiva con nuova evidenza, quantità e costo invariati, catena audit open/receive immutabile e approvazione per attore. Nessuna ricezione futura simulata; aggregate quantità e costi comprendono il transito, saldi invariati, valorizzazioni incomplete e nuovi movimenti sul titolo bloccati fino alla ricezione. Storico compatibile con trasferimenti già completati. API locali; test sintetici di rollback, storico, duplicati, ricezione divergente e sola lettura. Restano interfaccia e collaudi dedicati, trasferimenti in transito tra rapporti distinti, contabilizzazione fiscale delle basi divergenti, ricezioni parziali e regolamenti monetari differiti degli eventi societari. Nessuna certificazione reale.

Interfaccia 9.R.3d.9a–9c: azioni distinte per uscita, ricezione effettiva, revisione delle basi fiscali divergenti senza conferma di scrittura. Test HTTP/Chrome di isolamento dell'archivio, conferma vincolata all'attore, transito visibile e chiusura successiva. Il perimetro fiscale divergente resta esclusivamente diagnostico. Corretto identificatore duplicato nella fixture nel commit 22274368c6a19007696bb2d7976ff96f2acf9f8e.

Collaudo conclusivo 9a–9c: https://github.com/nickg1093/Portafoglio/actions/runs/46719258926.

## 9.R.3d.9d — Base fiscale separata per trasferimenti (in collaudo, perimetro ristretto)

Trasferimento integrale contestuale di azioni unitarie EUR tra rapporti amministrati, destinazione senza posizione, attestazioni distinte per costo fiscale originario e ricevuto, documentazione del trattamento senza imposte o minusvalenze al trasferimento. Il costo economico resta invariato; replay indipendente della base fiscale ricevuta e ripartizione esatta nelle vendite parziali/totali. Evidenza fiscale successiva obbligatoria e coerente con imponibile e data valuta; nuove acquisizioni o eventi societari sulla posizione divergente non supportati fino a chiusura. Impronta dello storico, controlli di integrità e rollback. Non è certificazione fiscale reale e non si presume neutralità. Interfaccia di registrazione e gestione casi più ampi ancora da completare.

Interfaccia 9d: form dedicato con attestazioni esplicite, registro dei costi economici e fiscali, basi residue e imponibili da riconciliare nella sezione Fiscalità. Test HTTP/Chrome dedicati. Collaudo dei motori: https://github.com/nickg1093/Portafoglio/actions/runs/46720705885. Correzione del conflitto di identificatori nel commit 43a29fa7a8b3da34cd19be13e9db8789823f1835.

Collaudo conclusivo 9d: https://github.com/nickg1093/Portafoglio/actions/runs/46721611199.

## 9.R.3d.9e — Ricezioni frazionate e transito tra rapporti amministrati (in collaudo)

Lifecycle v2 opzionale, compatibile con v1: unica uscita, ricezioni documentate append-only, quantità residua e costo con arrotondamento cumulativo esatto, dati fiscali documentati di partenza e ricezione coincidenti con costo economico per rapporti distinti, nessuna cessione o flusso monetario implicito. Blocco delle altre operazioni sul titolo durante il transito, storico del residuo e audit della catena delle ricezioni. Nessuna inferenza fiscale e nessun trasferimento delle minusvalenze. API già protette; PWA e test end-to-end da integrare. Restano basi divergenti durante transito, altri regimi e regolamenti monetari differiti.

Interfaccia 9e: scelta ricezioni frazionate, attivazione automatica della modalità frazionata per rapporti distinti, attestazioni fiscali per uscita e ogni ricezione, quantità/costi residui dal replay server e registro delle singole ricezioni. Test HTTP e Chrome. Motori collaudati: https://github.com/nickg1093/Portafoglio/actions/runs/46722328214.

Collaudo conclusivo 9e: https://github.com/nickg1093/Portafoglio/actions/runs/46722807095.

## 9.R.3d.9f.1 — Rimborso di capitale con accredito differito già avvenuto (in collaudo)

Data evento e accredito effettivo distinte, nello stesso anno verificato, con conferma documentale dell'accredito. Riduzione del costo alla data evento; cassa e proiezione fiscale alla data di accredito. Saldi storici intermedi senza incasso anticipato e totale patrimoniale completo sospeso in presenza di regolamenti pendenti; controllo duplicati sulla data valuta. Audit e rollback, API/PWA e test sintetici. Nessuna scrittura di accrediti futuri o ignoti, nessuna assunzione fiscale automatica. Restano lifecycle di accredito non ancora ricevuto, conguagli/frazioni/diritti con regolamenti differiti, cross-year e riconciliazione reale.

Collaudo conclusivo 9f.1: https://github.com/nickg1093/Portafoglio/actions/runs/46731770618.

## 9.R.3d.9f.2 — Credito di capitale maturato e accredito effettivo (in collaudo, motore)

Caso ristretto: importo documentato a costo fiscale coincidente, tutti i depositi, nessuna ritenuta prevista dal documento; apertura di credito con riduzione del costo alla data evento, data valuta e imposta effettiva assenti, nessun flusso monetario, patrimonio totale sospeso. Conferma separata dell'incasso integrale nella stessa annualità, importo esatto, riferimento effettivo, data valuta, revisione e audit append-only open/receive, aggiornamento atomico delle sole date/ritenute e impronte delle gambe. Nessun movimento sul titolo nel periodo pendente, nessuna ricezione parziale o divergente, nessun calcolo fiscale presunto; saldo ricostruito e rollback verificati. API esistente /capital-returns/preview e /commit con kind receive; interfaccia e collaudi completi da completare.

Motore 9f.2: collaudo completo https://github.com/nickg1093/Portafoglio/actions/runs/46733469498; corretto caricamento del registro validato. Interfaccia: azioni distinte per credito maturato e incasso, senza esposizione di ritenute o accrediti fittizi, conferma integrale per tutti i depositi. Scenari HTTP e Chrome dedicati, in collaudo.

Collaudo conclusivo 9f.2: https://github.com/nickg1093/Portafoglio/actions/runs/46734097073 (70 passaggi).

## 9.R.3d.9f.3 — Frazioni e conguagli con accredito differito già avvenuto (in collaudo)

Estensione dei moduli frazioni e concambi misti. Data dell'evento distinta dalla data valuta comune dei soli flussi monetari, stessa annualità 2021–2026 e accredito effettivo documentato. Le gambe senza denaro conservano la data dell'evento. Costo e quantità alla data evento, liquidità e proiezione fiscale delle gambe monetarie alla data accredito. Saldi intermedi senza anticipazione e totale patrimoniale sospeso durante il regolamento, vincoli audit e duplicati alla data valuta, conservazione delle regole fiscali documentali. Test separati contestuali/differiti, rollback e storico. Non supportati incassi ancora pendenti, più date per evento, regolamenti tra annualità o conguagli a debito. Nessuna certificazione reale.

Collaudo conclusivo 9f.3: https://github.com/nickg1093/Portafoglio/actions/runs/46735308352 (72 passaggi).

## 9.R.3d.9f.4 — Regolamenti differiti dei diritti, ciclo documentato (in collaudo)

Esercizio e vendita dei diritti: quantità e costo alla data operazione, pagamento/incasso alla data valuta effettiva, anche distinta per azione e deposito. Conferma documentale, stessa annualità 2021–2026, date non future, manifest con data valuta vincolata al replay e audit. Gambe non monetarie invarianti. Proiezione fiscale alla data valuta e verifica del pool; rendimento con blocchi temporali durante il regolamento, senza inferire valore dei flussi non monetari. UI con attestazione e data valuta. Test separati esercizio differito a base zero e vendita imponibile dopo scadenza, rollback e duplicati. Restano ciclo ancora aperto, regolamento futuro/ignoto, attribuzione a diversa data fiscale documentale, annualità diverse e riconciliazione reale.

Collaudo conclusivo 9f.4: https://github.com/nickg1093/Portafoglio/actions/runs/46736567465 (successo sul commit 56ff527).

## 9.R.3d.9g — Riconciliazione incrociata (collaudo sintetico superato, perimetro ristretto)

Tre scenari sul medesimo archivio sintetico per ciascuna catena: diritti e rimborso di capitale con regolamenti differiti sul medesimo conto e rapporto fiscale; concambio con conguaglio seguito da raggruppamento e liquidazione delle frazioni; scissione seguita da credito di capitale e incasso effettivo. Verificati quantità, costi residui, liquidità storica, minusvalenze, conservazione delle righe fiscali e rollback. Collaudi completi: https://github.com/nickg1093/Portafoglio/actions/runs/46737538474 e https://github.com/nickg1093/Portafoglio/actions/runs/46738413485. Non costituiscono riconciliazione con estratti conto reali, né estensione ai casi contrattuali ancora esclusi.

## 9.R.3e.1–2 — Analisi preventiva delle rettifiche congiunte (collaudo sintetico superato)

Identificazione delle gambe di un evento protetto da qualsiasi movimento membro; lista conservativa delle operazioni contestuali o successive, con regolamento successivo o ignoto, e dei legami diretti con strumenti, conti e rapporti fiscali. Revisione obbligatoria e replay integrale prima dell'analisi. API locale autenticata GET /event-impact, nessuna autorizzazione di scrittura o endpoint commit. Test di sola lettura, revisione obsoleta, richiesta non valida, isolamento e assenza di scritture. Collaudi: https://github.com/nickg1093/Portafoglio/actions/runs/46738718587 e https://github.com/nickg1093/Portafoglio/actions/runs/46738856372.

## 9.R.3e.3–4 — Interfaccia diagnostica e simulazione controfattuale (collaudo sintetico superato nel perimetro ristretto)

PWA Eventi: analisi di rettifica con selezione evento, gambe, candidati paginati e indicazione esplicita di sola lettura. Il runner browser sintetico richiede il routing della nuova API; aggiornato nel commit 33a28ce. Simulazione interna del solo raggruppamento con liquidazione delle frazioni terminale e regolato, senza operazioni dipendenti o identità documentate: overlay temporaneo del registro privo delle gambe, confronto replay quantità/costi e flussi cumulativi, proiezione fiscale e verifica del pool. Nessun saldo bancario osservato simulato, nessun rendimento presunto, nessuna cancellazione o storno. Per gli altri tipi e per gli eventi non terminali la simulazione rimane bloccata. Collaudo complessivo avviato: https://github.com/nickg1093/Portafoglio/actions/runs/46739703933. Resta necessario progettare un eventuale storno documentato e append-only, con rettifica congiunta, riconciliazione e regressioni, prima di ogni scrittura.

CI: il gruppo di concorrenza UI è per SHA, non globale; revisioni diverse possono completare i propri collaudi, duplicati della stessa revisione possono essere annullati. La quota GitHub resta un vincolo. Gli stati conclusivi si verificano sul workflow associato al commit, non su un esito di una revisione differente.


Chiusura del perimetro 9.R.3e in sola lettura: simulazioni estese ai casi terminali di split, frazioni, concambio con/senza conguaglio, scissione, capitale e diritti, con blocco dei casi dipendenti e fiscalità non riconciliata esplicitata. API e PWA collaudate: https://github.com/nickg1093/Portafoglio/actions/runs/46740712647. Gli storni effettivi e i rendimenti individuali avanzati sono rinviati. Consultare [la roadmap operativa](roadmap-operativa.md) per i gate di sostituzione di Excel.
