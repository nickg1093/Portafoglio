"""Read-only, offline workbook-to-SQLite baseline reconciliation.

No personal data in stdout. This is a strict initial-import parity gate, not a
migration, certification, or reconciliation of subsequent legitimate edits.
"""
import argparse
import json
import sqlite3
import sys
from pathlib import Path
from import_excel import migrate, SCHEMA

# Device credentials and audit history are not workbook data. V2 market cache
# tables are outside the workbook baseline; the legacy imported market tables
# themselves are checked, along with every other workbook-derived table.
EXCLUDED = {'devices', 'audit_log'}

def quote(name):
    return '"' + name.replace('"', '""') + '"'

def columns(db, table):
    return [r[1] for r in db.execute('PRAGMA table_info(' + quote(table) + ')')]

def compare(a, b, table):
    ca, cb = columns(a, table), columns(b, table)
    if not ca or ca != cb:
        return {'status': 'blocked', 'reason': 'schema'}
    # Import time is intentionally variable; batch identity and source digest
    # are not. Compare exact SQLite strings, NULLs, IDs and source row JSON.
    cols = [c for c in ca if not (table == 'import_batches' and c == 'imported_at')]
    order = ','.join(map(quote, cols))
    query = 'SELECT ' + order + ' FROM ' + quote(table) + ' ORDER BY ' + order
    from itertools import zip_longest
    missing = object()
    counts = [0, 0]
    differences = 0
    for x, y in zip_longest(a.execute(query), b.execute(query), fillvalue=missing):
        counts[0] += x is not missing
        counts[1] += y is not missing
        differences += x != y
    return {'status': 'pass' if differences == 0 else 'blocked',
            'expectedRows': counts[0], 'archiveRows': counts[1], 'differentRows': differences}

def reconcile(workbook, database):
    workbook, database = Path(workbook).resolve(strict=True), Path(database).resolve(strict=True)
    if workbook.samefile(database) or not database.is_file():
        raise ValueError('Independent files required')
    source = sqlite3.connect(':memory:')
    target = sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)
    try:
        source.executescript(SCHEMA.read_text(encoding='utf-8'))
        migrate(workbook, source)
        target.execute('PRAGMA query_only=ON')
        target.execute('PRAGMA trusted_schema=OFF')
        target.execute('PRAGMA foreign_keys=ON')
        target.execute('BEGIN')
        version = target.execute('PRAGMA user_version').fetchone()[0]
        if version not in (1, 2):
            raise ValueError('Expected original v1/v2 archive')
        if target.execute('PRAGMA integrity_check(1)').fetchone()[0] != 'ok' or target.execute('PRAGMA foreign_key_check').fetchone():
            raise ValueError('Archive integrity check failed')
        tables = [r[0] for r in source.execute("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name") if r[0] not in EXCLUDED]
        checks = [dict(table=t, **compare(source, target, t)) for t in tables]
        parity = all(c['status'] == 'pass' for c in checks)
        return {'status': 'review_required' if parity else 'blocked', 'schema': version,
                'technicalParity': parity, 'checks': checks,
                'externalEvidenceRequired': True, 'certified': False, 'productionReady': False}
    finally:
        target.close()
        source.close()

if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('workbook', type=Path)
    p.add_argument('database', type=Path)
    args = p.parse_args()
    try:
        r = reconcile(args.workbook, args.database)
        print(json.dumps(r, ensure_ascii=False))
        sys.exit(0 if r['technicalParity'] else 1)
    except Exception as e:
        print('Reconciliation failed (' + type(e).__name__ + '); no financial values logged.', file=sys.stderr)
        sys.exit(1)
