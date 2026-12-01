"""Offline regression against saved Excel terminal values (NOT current quotes).
Requires Node and Python standard library. No balances or ISINs printed.
"""
from collections import Counter
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
import json
import sqlite3
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'tools'))
from import_excel import migrate, workbook, SCHEMA


def run(path, profiles=None):
    sheets,epoch=workbook(path)
    def data(s,r):
        a,b=sheets[s][r];return {**b,**a}
    def dec(v): return None if v in (None,'') else format(Decimal(v),'f')
    def date(v): return (epoch+timedelta(days=int(Decimal(v)))).date().isoformat()
    end=date(data('Parametri',3)['C'])
    with sqlite3.connect(':memory:') as db:
        db.row_factory=sqlite3.Row
        db.executescript(SCHEMA.read_text(encoding='utf-8'));migrate(path,db)
        instruments=[dict(r) for r in db.execute('SELECT * FROM instruments')]
        moves=[dict(r) for r in db.execute('''SELECT m.*,a.cached_json FROM movements m JOIN import_rows a
            ON a.batch_id=m.import_batch_id AND a.sheet='Movimenti' AND a.row_no=m.source_row
            ORDER BY m.operation_date,m.sequence_no''')]
        positions={data('Posizioni',r).get('A'):data('Posizioni',r) for r in range(6,31) if r in sheets['Posizioni']}
        vals={};expected={};missing_prices=0
        for i in instruments:
            p=positions[i['ticker']];k='instrument:'+str(i['id'])
            vals[k]={'complete':True,'gross':{'start':'0','end':dec(p.get('M')),'basis':'market','source':'Excel saved M'},
                     'net':{'start':'0','end':dec(p.get('T')),'basis':'liquidation','source':'Excel saved T'}}
            expected[k]={'gross':dec(p.get('Z')),'net':dec(p.get('AA'))}
            if Decimal(p['E'])>0 and (p.get('H') in ('',None) or Decimal(p['H'])<=0):
                missing_prices+=1
                vals[k]['gross']['end']=vals[k]['net']['end']=None
        rates=data('Rendimenti',2)
        for k,g,n in [('securities','BB','BC'),('class:A','BD','BE'),('class:O','BF','BG'),('class:C','BH','BI'),('class:M','BJ','BK')]:
            expected[k]={'gross':dec(rates.get(g)),'net':dec(rates.get(n))}
        period={'start':min(m['operation_date'] for m in moves),'end':end}
        code="const x=JSON.parse(require('node:fs').readFileSync(0,'utf8'));const {reconstruct}=require('./lib/fiscal-ledger');const {performanceReport}=require('./lib/performance');const f=reconstruct({...x,asOf:x.period.end,profileFor:i=>x.profiles[i?.isin_held]??null});for(const v of Object.values(x.valuations))v.estimated=v.net;const r=performanceReport({...x,fiscal:f});console.log(JSON.stringify({report:r,rows:f.rows.length,rssMiB:Math.round(process.memoryUsage.rss()/1048576)}));"
        out=subprocess.run(['node','-e',code],cwd=ROOT,text=True,capture_output=True,check=True,input=json.dumps(dict(instruments=instruments,movements=moves,profiles=profiles or {},period=period,valuations=vals)))
        result=json.loads(out.stdout);groups=result['report']['groups'];stats=Counter()
        for k,ref in expected.items():
            for mode in ('gross','net'):
                if ref[mode] is None:continue
                if k not in groups:stats[mode+'_missing']+=1;continue
                actual=groups[k]['estimated' if mode=='net' else mode]['xirr']['value']
                if actual is None:stats[mode+'_missing']+=1;continue
                stats[mode+'_compared']+=1
                delta=abs(Decimal(actual)-Decimal(ref[mode]))
                if delta<=Decimal('0.000001'):stats[mode+'_within_1e-6']+=1
                if delta<=Decimal('0.0001'):stats[mode+'_within_1bp']+=1
        assert groups['portfolio']['net']['xirr']['value'] is None
        assert all(g[m]['twr']['value'] is None for g in groups.values() for m in ('gross','net'))
        assert result['rows']==len(moves)
        # Fail on comparable rate regressions; the scope remains limited to this legacy convention.
        for mode in ('gross','net'):
            assert stats[mode+'_compared']==stats[mode+'_within_1e-6'], 'Comparable XIRR differs from saved Excel' 
        print(json.dumps(dict(stats=stats,rows=result['rows'],scopes=len(groups),missingPrices=missing_prices,rssMiB=result['rssMiB'])))

if __name__=='__main__':
    run(Path(sys.argv[1]),json.loads(Path(sys.argv[2]).read_text()) if len(sys.argv)>2 else None)
