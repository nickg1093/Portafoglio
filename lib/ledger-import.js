'use strict';
const { replay, historicalMovement } = require('./ledger');

// Storage-neutral adapter: supply instrument rows and chronological movement rows
// from SQLite (JOIN import_rows by batch, sheet='Movimenti' and source_row).
// Never treats a legacy estimated tax as an actual debit. No network or DB writes.
function replayImported(instruments, movements, onMovement = () => {}) {
  const warningRows = [];
  const indexed = new Set(['BTP Italia', 'BTP€i']);
  const master = instruments.map(i => ({ ...i, indexed: indexed.has(i.structure) || indexed.has(i.legacy_structure) }));
  function* resolved() {
    for (const row of movements) {
      if (row.import_batch_id == null || row.source_row == null || typeof row.cached_json !== 'string') {
        throw new Error('Riferimento storico mancante');
      }
      const cached = JSON.parse(row.cached_json);
      if (!cached || typeof cached !== 'object' || Array.isArray(cached)) throw new Error('Archivio storico non valido');
      if (typeof cached.O === 'string' && cached.O.trim()) warningRows.push(row.source_row);
      yield historicalMovement(row, cached);
    }
  }
  const result = replay(master, resolved(), onMovement);
  return { ...result, warningRows };
}
module.exports = { replayImported };
