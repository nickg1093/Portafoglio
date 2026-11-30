"""Offline replay of imported SQLite rows. Optional local public instrument profiles.
Only aggregate counts are printed; no balances, ISINs, tax amounts or credentials.
"""
from collections import Counter
from decimal import Decimal
from pathlib import Path
import json
import sqlite3
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from import_excel import migrate, SCHEMA


def run(path, profiles=None):
    with sqlite3.connect(':memory:') as db:
        db.row_factory = sqlite3.Row
        db.executescript(SCHEMA.read_text(encoding='utf-8'))
        migrate(path, db)
        instruments = [dict(r) for r in db.execute('SELECT * FROM instruments')]
        moves = [dict(r) for r in db.execute('''SELECT m.*, a.cached_json FROM movements m
                    JOIN import_rows a ON a.batch_id=m.import_batch_id AND a.sheet='Movimenti'
                    AND a.row_no=m.source_row ORDER BY m.operation_date,m.sequence_no''')]
        assert len(moves)==db.execute('SELECT count(*) FROM movements').fetchone()[0]
        # Imported broker snapshot is provisional reconciliation evidence, not a certified scope.
        # Only test the unchanged snapshot if it postdates the full movement history.
        losses = [dict(r) for r in db.execute('SELECT origin_year,expiry_year,as_of_date,residual FROM tax_opening_losses')]
        scopes = []
        if losses and len({l['as_of_date'] for l in losses}) == 1 and losses[0]['as_of_date'] and all(m['operation_date'] < losses[0]['as_of_date'] for m in moves):
            assert all(l['expiry_year']==l['origin_year']+4 for l in losses)
            scopes = [dict(id='legacy-preview',regime='amministrato',asOf=losses[0]['as_of_date'],
                           losses=[dict(year=l['origin_year'],remaining=l['residual']) for l in losses])]
        code = "const x=JSON.parse(require('node:fs').readFileSync(0,'utf8')); const {reconstruct}=require('./lib/fiscal-ledger'); const r=reconstruct({...x,profileFor:i=>x.profiles[i?.isin_held]??null}); console.log(JSON.stringify({rows:r.rows,pools:r.pools,rssMiB:Math.round(process.memoryUsage.rss()/1048576)}));"
        out = subprocess.run(['node','-e',code],cwd=ROOT,text=True,capture_output=True,check=True,
                             input=json.dumps(dict(movements=moves,instruments=instruments,profiles=profiles or {},scopes=scopes,asOf='2026-11-30')))
        result=json.loads(out.stdout)
        if scopes:
            assert not result['pools'][0]['blocked']
            actual_lots={l['year']:Decimal(l['remaining']) for l in result['pools'][0]['losses']}
            expected_lots={l['year']:Decimal(l['remaining']) for l in scopes[0]['losses'] if l['year']+4>=2026 and Decimal(l['remaining'])>0}
            assert actual_lots==expected_lots
        by_sequence={m['sequence_no']:m for m in moves}
        assert len(result['rows'])==len(moves)
        for r in result['rows']:
            m=by_sequence[r['sourceSequence']]
            for k,raw in [('actual',m['actual_tax_eur']),('fttActual',m['tobin_eur'])]:
                assert (r[k] is None)==(raw is None)
                if raw is not None: assert Decimal(r[k])==Decimal(raw)
        compared=[r for r in result['rows'] if r['estimated'] is not None and r['original'] is not None]
        print(json.dumps(dict(movements=len(moves),status=Counter(r['status'] for r in result['rows']),
            unresolved=Counter(r['reason'] for r in result['rows'] if r['estimated'] is None),
            actual=sum(r['actual'] is not None for r in result['rows']),
            effective=sum(r['effective'] is not None for r in result['rows']),
            snapshotPreserved=len(result['pools'][0]['losses']) if scopes else None,compared=len(compared),withinCent=sum(abs(Decimal(r['estimated'])-Decimal(r['original']))<=Decimal('0.01') for r in compared),rssMiB=result['rssMiB'])))

if __name__=='__main__':
    run(Path(sys.argv[1]), json.loads(Path(sys.argv[2]).read_text()) if len(sys.argv)>2 else None)
