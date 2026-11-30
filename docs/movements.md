# Fase 9.4 — Registro movimenti (SQLite locale)

Il registro non dipende da Excel e usa `GET/POST /api/movements` con autenticazione e controllo dell'origine. Supporta acquisti, vendite, rimborsi, cedole, dividendi, premi, altri proventi, spese, bollo e frazionamenti. Versamenti/prelievi già registrati sono consultabili, ma la loro gestione è rinviata alla fase 9.5.

- Decimali testuali; data operazione effettiva, data valuta facoltativa, costi e cambi espliciti. Imposte mancanti restano null, non zero. Il motore non certifica le basi fiscali mancanti.
- Transazione BEGIN IMMEDIATE; riproduzione integrale del ledger in ordine data/sequenza prima del COMMIT; rollback se incompatibile con storico, quantità o conto. Limite attuale 2.000 movimenti coerente con la sintesi.
- Conflitti ottimistici via revisione SHA256, possibili duplicati bloccati salvo conferma motivata, nessuna cancellazione irreversibile via API.
- Rettifica di un import: record originale e riferimenti batch/riga conservati nell'audit; celle originali immutate; record attivo scollegato dai risultati Excel obsoleti. Valori recuperati da formule/celle Excel da confermare contro l'intermediario. L'importatore non sovrascrive un archivio esistente.
- Ricalcolo contabile sul registro, invalidazione cache di sintesi/anagrafica dopo salvataggio; i motori di sintesi e storico leggono direttamente i movimenti aggiornati. La sintesi rimane riferita alla precedente sessione completata di mercato, non a una valorizzazione intraday. Cash e TWR esatto non sono anticipati.
- UI in italiano, date GG/MM/AAAA, decimali con virgola, selettori condivisi, dettaglio, filtri per data/tipo/strumento, conferma effettiva del server e input mantenuto in caso di errore.

`node test/movement-register.test.js` e `node test/ui-responsive.test.js` usano esclusivamente database sintetici in memoria. Il workflow UI esegue entrambe le suite e le regressioni di sintesi/anagrafica. Nessun deploy o trasferimento di dati patrimoniali; la durabilità dell'archivio resta fase 10.
