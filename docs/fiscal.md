# Fase 6 — Fiscalità (modulo offline, non attivo nel server)

Versione verificata il 30/11/2026. Ambito: persona fisica residente in Italia, fuori dall'attività d'impresa, regime amministrato, eventi 2021–2026. Non è un sistema dichiarativo, non certifica le imposte del broker. Il 2027 è deliberatamente fuori intervallo fino a revisione normativa. Non usare dati fiscali simulati come addebiti effettivi.

## Riferimenti e regole

- TUIR, DPR 917/1986, artt. 44, 45, 67, 68: distinzione redditi di capitale e diversi, determinazione delle basi. [Testo ufficiale](https://www.normattiva.it/eli/id/1986/12/31/086U0917/CONSOLIDATED)
- DL 66/2014, art. 3: aliquota ordinaria 26%; titoli pubblici agevolati e base dei redditi diversi al 48,08%. D.Lgs. 239/1996 per il trattamento dei relativi interessi e premi. [Articolo 3](https://www.normattiva.it/atto/caricaDettaglioAtto?atto.articolo.numero=3&atto.articolo.sottoArticolo=1&atto.codiceRedazionale=14G00079&atto.dataPubblicazioneGazzetta=2014-04-24)
- Circolare Agenzia delle Entrate 19/E del 27/06/2014: per OICR riduzione del 51,92% della quota fiscalmente riferibile ai titoli pubblici, anche per perdite. La percentuale del semestre di realizzo va accertata. [MEF](https://def.finanze.it/DocTribFrontend/getPrassiDetail.do?id=%7B7953D773-A884-4630-A7EB-EF5187839207%7D)
- D.Lgs. 461/1997, art. 6: compensazione dei redditi diversi nel rapporto fiscale pertinente, entro il quarto periodo d'imposta successivo. FIFO per anno di scadenza come criterio di gestione; i saldi certificati sono riferiti alla chiusura della data indicata, non retroattivi.
- L. 228/2012 art. 1 c. 491; DM 21/02/2013 art. 6; L. 199/2025 art. 1 c. 29: FTT azionaria ordinaria 0,1% su mercati regolamentati/MTF e 0,2% OTC fino al 2025, 0,2% e 0,4% dal 2026. Occorre la base netta giornaliera e l'effettiva assoggettabilità, non il prefisso ISIN. Derivati e altre fattispecie non supportati.
- DPR 642/1972 tariffa art. 13 c. 2-bis e 2-ter (disciplina storica), DM 24/05/2012 e normativa di riordino vigente: stima bollo domestico annuale ordinario 0,2% prodotti finanziari; 34,20 euro per conto corrente di persona fisica se ricorrono le condizioni di giacenza media complessiva. Il saldo istantaneo non è una giacenza media. Non comprende esenzioni particolari, frazioni di periodo, IVAFE o bollo speciale.

## Contratto del modulo

`replayFiscal` riceve eventi ordinati per data fiscale e sequenza, con componenti esplicitamente classificate e basi fiscali già determinate; non calcola da solo costo fiscale specifico, rateo, scarto, ritenute estere o classificazioni contrattuali. Un evento incerto può bloccare la disponibilità dello zainetto successivo nel suo rapporto; gli importi effettivi restano distinti dai calcoli.

`estimateImported` è soltanto una vista storica provvisoria: imposte sulle cedole pubbliche e dividendi ipotizzati domestici calcolate sul lordo importato, senza validare nazionalità fiscale, basi o certificazioni. Non muta alcuno zainetto. Gli acquisti ordinari senza componenti di reddito hanno imposta sul reddito pari a zero nella vista; FTT separata. I casi non risolti restituiscono null, non zero.

`tobin` e `annualBollo` richiedono le basi descritte, non stimano da sole l'assoggettabilità o la rendicontazione. I calcoli usano BigInt a 18 decimali con arrotondamento monetario al centesimo; i criteri del singolo broker possono divergere.

## Test

```
node test/fiscal.test.js
python test/fiscal_excel_test.py "Investimenti_Pro.xlsx"
```

Per il secondo comando serve una copia leggibile (non cifrata). Stampa solo conteggi; non pubblicare workbook o dati. La preview confronta il calcolo con la colonna AA, non dimostra conformità fiscale del file.

## Condizioni ancora aperte

Confermare regime, rapporti fiscali e saldi certificati, date di regolamento, trattamento dei certificati e ritenute effettive, ratei/disaggi e quote white list storiche. Integrare la serie ufficiale FOI/HICP e verificare le condizioni di emissione prima del ricalcolo dei flussi indicizzati. Integrare determinazione delle basi con ledger/database e simulatore prima dell'attivazione in produzione. Nessuna riscrittura dello storico, nessun accesso a servizi esterni o deploy da questo modulo.

## Integrazione contabile (completamento incrementale)

`lib/fiscal-ledger.js` espone `reconstruct` e `buildFiscalEvent`. La prima legge gli strumenti e i movimenti importati, tramite il ledger calcola la contabilità in ordine operazione, quindi riordina gli eventi fiscali per data e sequenza. Non scrive sul DB e non usa la quotazione attuale per ricostruire un dato storico. Per archivi molto grandi usare il costruttore per evento e un ordinamento persistente prima del replay; l'attuale replay offline conserva una lista compatta degli eventi e dei risultati (O(n)).

### Contratto degli input

- `profileFor(instrument,movement)`: profilo riferito alla data dell'evento, `kind: equity|bond|fund|derivative|etc`, `treatment: ordinary|public|fund`, `source`, `verified`. Non usare lo status white list o la residenza fiscale dedotti solo dall'ISIN. La classificazione automatica da anagrafica è esclusivamente provvisoria.
- `inputFor(movement,instrument)`: `date` fiscale effettiva, `fiscalSequence` nell'ordine dell'intermediario a parità di data, `scope` (rapporto fiscale confermato), `basesSource`, `basesConfirmed`. Se la data fiscale manca, data operazione come proxy con avviso.
- `bases`: importi EUR in stringhe decimali, `capital` (reddito di capitale non negativo), `other` (reddito diverso con segno), `adjustment` (conguaglio documentato). Per un'obbligazione in vendita/rimborso servono sia la componente diversa sia quella capitale/conguaglio, incluso zero esplicito se assente. Per un acquisto con conguaglio, usare adjustment, non other. Alternativa: `bondCalculation` con `equalization: {interest,discount}` e, in cessione, `disposal: {proceeds,cost,accruedAtSale,accruedAtCost,expenses}`. Corrispettivo e costo devono essere lordi per la quantità ceduta; le spese non vanno conteggiate due volte.
- `fundDifference`: differenziale fiscale certificato dell'OICR con segno, non P/L contabile generico; `whiteListShare` quota fiscalmente applicabile al periodo di realizzo tra 0 e 1. Il guadagno OICR è capitale e la perdita è diversa. Per le ritenute estere occorrono la base imponibile italiana e gli importi esteri documentati: non inferire la base dal lordo o dalla residenza supposta.
- `ftt`: esito documentato di assoggettabilità, data regolamento, categoria mercato, identificativo gruppo univoco. Base netta verificata oppure eseguiti completi dello stesso gruppo con quantità, prezzo EUR in acquisto, lato, data e mercato. Art. 4 DM 21/02/2013: saldo positivo per soggetto/strumento/regolamento per prezzo medio ponderato di acquisto; art. 6 aliquota per mercato. Dal 2026: anche D.Lgs.174/2024 art.42 come modificato dalla L.199/2025. Operazioni miste tra categorie di mercato, derivati soggetti a FTT e casi speciali richiedono un calcolo verificato separatamente. La FTT stimata non sovrascrive i costi contabilizzati dal ledger.
- `scopes`: uno per rapporto amministrato con saldo di chiusura certificato, anno di origine e residuo equivalente 26%. Non sommare automaticamente rapporti diversi dello stesso intermediario. Un saldo importato non certificato può essere usato soltanto in una preview esplicitamente separata.

### Regole e output

Art.68 c.6 TUIR: ai fini dei redditi diversi, rimuovere i redditi di capitale maturati e non riscossi dal corrispettivo e dal costo. Il conguaglio sul rateo e sullo scarto, se il meccanismo D.Lgs.239/1996 è applicabile e confermato, è una componente distinta; un accredito è negativo. Per titoli indicizzati la quantificazione storica degli importi richiede ancora gli indici FOI/HICP e le condizioni ufficiali (fase 8). Per gli ETF armonizzati non compensare un guadagno OICR come reddito diverso; usare la quota white list storica, non quella corrente. Per azioni/ETC/derivati la base diversa deve essere confermata, inclusi costi fiscalmente rilevanti.

Ogni riga distingue `actual` (imposta registrata), `estimated` (calcolo), `original` (vecchia formula), `effective` (registrata se presente, altrimenti calcolo), `gross`, `netEffective`, `fttActual`, `fttLegacy`, `fttEstimated`, data fiscale, sequenza e flags. Lo stato è calculated, provisional, pending oppure reconcile. I valori null sono indisponibili, non zero; i netti calcolati non sono saldi bancari certificati. La sintesi annuale restituisce totali separati e conteggi di copertura, non interpreta una somma parziale come un totale completo. Lo zainetto si blocca per i movimenti incerti che possono modificarlo o per una differenza di imposta sui redditi diversi; il residuo mostrato di un pool bloccato non è affidabile per nuove compensazioni.

### Verifiche

```
node test/fiscal.test.js
node test/fiscal-ledger.test.js
python test/fiscal_ledger_excel_test.py "Investimenti_Pro.xlsx" "/percorso/privato/profili.json"
```

Il secondo argomento Python è facoltativo: JSON locale indicizzato per ISIN con profili documentati, non versionare il file. I test stampano solo conteggi; il confronto non certifica le imposte né ricostruisce da solo perdite pregresse non documentate. Sono stati verificati sia il percorso contabile sia il nuovo replay integrato. La serie storica di indici e le basi mancanti restano prerequisiti per il collaudo finale. Riferimenti ufficiali aggiuntivi: [DM 21/02/2013 art.4](https://def.finanze.it/DocTribFrontend/getArticoloDetailFromResultList.do?codiceOrdinamento=200000400000000&id=%7BA53D271A-BF66-41E9-88D3-A402A409B915%7D&idAttoNormativo=%7B8B13A8C1-E520-48E4-92EB-32FC53F2208A%7D), [art.6](https://def.finanze.it/DocTribFrontend/getAttoNormativoDetail.do?ACTION=getArticolo&articolo=Articolo+6&codiceOrdinamento=200000600000000&id=%7B8B13A8C1-E520-48E4-92EB-32FC53F2208A%7D), [L.199/2025](https://www.normattiva.it/eli/id/2025/12/30/25G00212/ORIGINAL). Nessuna attivazione server o modifica dell'interfaccia in questa fase.
