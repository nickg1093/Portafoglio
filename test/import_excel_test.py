"""Run against the owner's decrypted workbook; never commit the input or output."""
import json
import sqlite3
import sys
from pathlib import Path
from decimal import Decimal

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from import_excel import migrate, workbook, SCHEMA


def new_db():
    db = sqlite3.connect(':memory:')
    db.executescript(SCHEMA.read_text(encoding='utf-8'))
    return db


def check(path):
    sheets, _ = workbook(path)
    expected = {r: (i, c) for r, (i, c) in sheets['Movimenti'].items() if r >= 6 and i.get('A') not in (None, '')}
    db = new_db()
    migrate(path, db)
    assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
    assert not db.execute('PRAGMA foreign_key_check').fetchall()
    assert db.execute('SELECT count(*) FROM movements').fetchone()[0] == len(expected)
    archived = db.execute("SELECT row_no,input_json,cached_json FROM import_rows WHERE sheet='Movimenti'").fetchall()
    assert len(archived) == len(expected)
    for r, inputs, cached in archived:
        assert (json.loads(inputs), json.loads(cached)) == expected[r]
    for r, comm, tax in db.execute('SELECT source_row,commission_eur,actual_tax_eur FROM movements'):
        for col, value in [('H', comm), ('K', tax)]:
            original = expected[r][0].get(col)
            assert (value is None) == (original is None)
            if original is not None: assert Decimal(value) == Decimal(original)
    secret = sheets['Parametri'].get(38, ({}, {}))[0].get('C')
    assert not secret or all(secret not in str(row) for row in db.execute('SELECT input_json,cached_json FROM import_rows'))
    assert migrate(path, db) == {'already_imported': True}
    assert db.execute('SELECT count(*) FROM movements').fetchone()[0] == len(expected)
    db.close()
    if expected:
        db = new_db()
        db.execute("CREATE TRIGGER reject_test BEFORE INSERT ON movements BEGIN SELECT RAISE(ABORT,'test failure'); END")
        db.commit()
        try: migrate(path, db)
        except sqlite3.IntegrityError: pass
        else: raise AssertionError('Expected injected failure')
        for table in ('import_batches','instruments','movements'):
            assert db.execute(f'SELECT count(*) FROM {table}').fetchone()[0] == 0
        db.close()
    print('PASS: integrity, raw movement rows, overrides, secret exclusion, idempotence, rollback')


if __name__ == '__main__':
    check(Path(sys.argv[1]))
