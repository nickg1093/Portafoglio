"""Read exact, eligible monetary rows from an intermediary statement.
Output is for the local parent process only, not a financial approval.
"""
import json
from pathlib import Path
import sys
from reconcile_broker import load_movements

def cash_document(path):
    d=load_movements(path)
    rows=[]
    for r in d['rows']:
        op={'Conferimento con bonifico':'Versamento','Bollo portafoglio titoli*':'Imposta di bollo'}.get(r['kind'])
        if op is None:
            continue
        if r['isin'] or r['qty']!=0 or (r['cash']<=0 if op=='Versamento' else r['cash']>=0):
            raise ValueError('CASH_ROW_SCOPE')
        if not r['protocol']:
            raise ValueError('CASH_PROTOCOL_REQUIRED')
        rows.append(dict(line=r['line'],protocol=r['protocol'],operation=op,date=r['day'],settlementDate=r['value_date'],amount=format(abs(r['cash']),'f')))
    return dict(sha256=d['sha256'],account=d['account'],sheet=d.get('sheet'),rows=rows)

if __name__=='__main__':
    try:
        if len(sys.argv)!=2:
            raise ValueError('ARGUMENTS')
        print(json.dumps(cash_document(Path(sys.argv[1])),ensure_ascii=False))
    except Exception:
        print('Documento monetario non valido.',file=sys.stderr)
        sys.exit(1)
