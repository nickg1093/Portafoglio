"""Stage a private, independent SQLite v2 copy from a verified v1 baseline."""
import argparse
import hashlib
import json
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

MIGRATION = Path(__file__).resolve().parents[1] / 'db/migrations/002_market_data.sql'

def check(db, version):
    if db.execute('PRAGMA user_version').fetchone()[0] != version:
        raise ValueError('Unexpected schema version')
    if db.execute('PRAGMA integrity_check(1)').fetchone()[0] != 'ok':
        raise ValueError('Integrity check failed')
    if db.execute('PRAGMA foreign_key_check').fetchone():
        raise ValueError('Foreign key check failed')

def quote(name):
    return '"' + name.replace('"', '""') + '"'

def digests(db, tables):
    result = {}
    for table in tables:
        name = quote(table)
        columns = db.execute('PRAGMA table_info(' + name + ')').fetchall()
        order = ','.join(quote(c[1]) for c in columns)
        h = hashlib.sha256()
        n = 0
        for row in db.execute('SELECT * FROM ' + name + ' ORDER BY ' + order):
            h.update(repr(row).encode('utf-8'))
            h.update(b'\n')
            n += 1
        result[table] = (n, h.hexdigest())
    return result

def sidecars(file):
    return [Path(str(file) + s) for s in ('-wal', '-shm', '-journal')]

def stage(source, target):
    source = Path(source).resolve(strict=True)
    target = Path(os.path.abspath(target))
    if not source.is_file() or source == target:
        raise ValueError('Invalid source or target')
    if any(os.path.lexists(p) for p in [target, *sidecars(target)]):
        raise FileExistsError('Target or sidecar exists')
    if any(os.path.lexists(p) for p in sidecars(source)):
        raise ValueError('Use a closed v1 copy without sidecars')
    created = False
    try:
        with closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True)) as src:
            src.execute('PRAGMA query_only=ON')
            check(src, 1)
            fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            created = True
            os.close(fd)
            with closing(sqlite3.connect(target.as_uri() + '?mode=rw', uri=True)) as dst:
                src.backup(dst)
                dst.execute('PRAGMA foreign_keys=ON')
                check(dst, 1)
                tables = [r[0] for r in dst.execute(
                    "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
                before = digests(dst, tables)
                dst.executescript(MIGRATION.read_text(encoding='utf-8'))
                check(dst, 2)
                if digests(dst, tables) != before:
                    raise ValueError('Legacy data changed')
        return dict(status='staged', schema=2, legacyTablesPreserved=len(tables),
                    certified=False, productionReady=False)
    except BaseException:
        if created:
            for file in [target, *sidecars(target)]:
                file.unlink(missing_ok=True)
        raise

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('target', type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(stage(args.source, args.target)))
    except Exception as exc:
        print('Migrazione v2 non riuscita (' + type(exc).__name__ +
              '); nessuna sovrascrittura autorizzata.', file=sys.stderr)
        return 1
    return 0

if __name__ == '__main__':
    sys.exit(main())
