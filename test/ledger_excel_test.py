"""Import the real workbook in memory and test the JavaScript ledger against cached results.
No financial data written to disk or printed. Python standard library + Node.js.
"""
import json
from pathlib import Path
import sqlite3
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from import_excel import migrate, SCHEMA


def run(path):
    with sqlite3.connect(':memory:') as db:
        db.row_factory = sqlite3.Row
        db.executescript(SCHEMA.read_text(encoding='utf-8'))
        migrate(path, db)
        instruments = [dict(r) for r in db.execute('''
            SELECT i.*, json_extract(a.cached_json,'$.AL') AS legacy_structure
            FROM instruments i JOIN import_rows a ON a.sheet='Anagrafica'
              AND json_extract(a.input_json,'$.A')=i.ticker ORDER BY i.id''')]
        movements = [dict(r) for r in db.execute('''
            SELECT m.*, a.cached_json FROM movements m JOIN import_rows a
              ON a.batch_id=m.import_batch_id AND a.sheet='Movimenti' AND a.row_no=m.source_row
            ORDER BY m.operation_date,m.sequence_no''')]
        positions = [dict(r) for r in db.execute('''
            SELECT i.id, json_extract(a.cached_json,'$.E') AS qty,
              json_extract(a.cached_json,'$.F') AS cost, json_extract(a.cached_json,'$.G') AS pmc,
              json_extract(a.cached_json,'$.Q') AS referenceProceedsNet,
              json_extract(a.cached_json,'$.X') AS invested
            FROM instruments i JOIN import_rows a ON a.sheet='Posizioni'
              AND COALESCE(json_extract(a.cached_json,'$.A'),json_extract(a.input_json,'$.A'))=i.ticker''')]
        assert len(movements)==db.execute('SELECT count(*) FROM movements').fetchone()[0]
        assert len(instruments)==len(positions)==db.execute('SELECT count(*) FROM instruments').fetchone()[0]
        fixture = json.dumps(dict(instruments=instruments,movements=movements,positions=positions))
        subprocess.run(['node',str(ROOT/'test/ledger.test.js'),'--imported'],input=fixture,text=True,check=True)


if __name__ == '__main__':
    run(Path(sys.argv[1]))
