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
