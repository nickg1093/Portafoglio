"""Offline historical preview; prints counts only, never holdings or monetary values."""
from collections import Counter
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
import json
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from import_excel import workbook


def run(path):
    sheets, epoch = workbook(path)
    def dec(v): return None if v in (None, '') else format(Decimal(v), 'f')
    instruments = [{'id': i['A'], 'instrument_type': i['E'], 'isin_held': i.get('C')}
                   for n,(i,c) in sheets['Anagrafica'].items() if n >= 6 and i.get('A')]
    moves = []
    for n,(i,c) in sheets['Movimenti'].items():
        if n < 6 or not i.get('A'): continue
        moves.append(dict(instrument_id=i.get('B'), sequence_no=n, operation=i['C'],
                          operation_date=(epoch+timedelta(days=int(Decimal(i['A'])))).date().isoformat(),
                          amount_eur=dec(i.get('F')), accrued_eur=dec(i.get('G')),
                          actual_tax_eur=dec(i.get('K')), original_tax_eur=dec(c.get('AA'))))
    moves.sort(key=lambda m:(m['operation_date'],m['sequence_no']))
    code = "const f=require('./lib/fiscal'); const x=JSON.parse(require('node:fs').readFileSync(0,'utf8')); console.log(JSON.stringify(f.estimateImported(x.moves,x.instruments)));"
    out = subprocess.run(['node','-e',code],cwd=ROOT,text=True,capture_output=True,check=True,
                         input=json.dumps(dict(moves=moves,instruments=instruments)))
    result = json.loads(out.stdout)
    assert len(result)==len(moves)
    for m,r in zip(moves,result):
        assert r['sequence']==m['sequence_no']
        actual=m['actual_tax_eur']
        assert (r['actual'] is None)==(actual is None)
        if actual is not None: assert Decimal(r['actual'])==Decimal(actual)
    compared = [r for r in result if r['estimated'] is not None and r['original'] is not None]
    print(json.dumps(dict(movements=len(result),sources=Counter(r['source'] for r in result),
                          actual=sum(r['actual'] is not None for r in result),compared=len(compared),
                          withinCent=sum(abs(Decimal(r['estimated'])-Decimal(r['original']))<=Decimal('0.01') for r in compared))))


if __name__ == '__main__':
    run(Path(sys.argv[1]))
