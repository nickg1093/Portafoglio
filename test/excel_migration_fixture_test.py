"""Synthetic XLSX -> v1 -> v2 -> independent v3 copy; no private data in CI."""
import hashlib
import json
import sqlite3
import subprocess
import sys
import tempfile
import zipfile
from contextlib import closing
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from import_excel import migrate, SCHEMA, NS, REL
from reconcile_excel import reconcile
from import_excel_test import check
from ledger_excel_test import run as check_ledger

NAMES = ['Anagrafica','Movimenti','Parametri','Posizioni','Allocazione','Zainetto',
         'Calendario','Storico','Archivio chiusi','Piani cedolari','Indici',
         'Prezzi web','Rendimenti','Report annuale','Simula acquisto','Dashboard','Vendi adesso']

def fixture(path):
    wb = ET.Element(NS+'workbook')
    sheets = ET.SubElement(wb, NS+'sheets')
    rels = ET.Element('Relationships')
    data = {n: {} for n in NAMES}
    data['Anagrafica'][6] = dict(A='TEST', B='Synthetic', C='IE00B4L5Y983', E='ETF', F='A', G='Unità', H='EUR')
    data['Movimenti'][6] = dict(A='2026-01-05', B='TEST', C='Acquisto', D=10, E=100, H=2, I=0,
        P=('1000',), Q=('2',), R=('0',), S=('10',), T=('0',), U=('0',), V=('1002',),
        X=('0',), AB=('0',), AC=('-1002',), AD=('-1002',), AK=('1',), AM=('1',))
    data['Movimenti'][7] = dict(A='2026-02-02', B='TEST', C='Vendita', D=2, E=110, H=1, I=0, K=3,
        P=('220',), Q=('1',), R=('0',), S=('-2',), T=('10',), U=('1002',), V=('-200.4',),
        X=('18.6',), AB=('3',), AC=('219',), AD=('216',), AK=('1',), AM=('1',))
    data['Movimenti'][8] = dict(A='2026-03-02', B='TEST', C='Dividendo', F=5,
        P=('0',), Q=('0',), R=('0',), S=('0',), T=('8',), U=('801.6',), V=('0',),
        X=('0',), AB=('1.3',), AC=('5',), AD=('3.7',))
    data['Posizioni'][6] = dict(A=('TEST',), E=('8',), F=('801.6',), G=('100.2',), Q=('3.7',), X=('1002',))
    for r in range(5,16):
        data['Parametri'][r] = dict(B='Synthetic parameter '+str(r))
    data['Parametri'][5]['C'] = 0.26
    data['Parametri'][12]['C'] = '2026-03-03'
    data['Parametri'][38] = dict(B='Secret fixture', C='DO_NOT_IMPORT_SYNTHETIC_TOKEN')
    data['Allocazione'][5] = dict(B='Conto sintetico', C=1000, D='Broker')
    data['Allocazione'][15] = dict(B='A Synthetic', E=1)
    data['Indici'][6] = dict(A='2026-01-01', B=101.2, C=2025, D=102, E=2025)
    data['Zainetto'][6] = dict(A=2025, B=2029, C=100)
    data['Calendario'][5] = dict(A='2026-04-01', B='TEST', C='Dividendo', D=0.01)
    data['Storico'][5] = dict(A='2026-03-03', B=880, C=1000, E=1002, F=78.4)
    data['Archivio chiusi'][5] = dict(A='Synthetic past holding', B='IE00B4L5Y983', C='2025-01-01', D='2025-12-01', E=100, F=110, G=10, H=0.1, I=0.1)
    data['Report annuale'][2] = dict(A=2026, B=('10',))
    data['Dashboard'][2] = dict(A='Synthetic cached evidence', B=('1880',))
    data['Rendimenti'][2] = dict(BB=('0.01',))
    data['Simula acquisto'][5] = dict(C='IE00B4L5Y983')
    data['Vendi adesso'][2] = dict(A='TEST', B=('10',))
    with zipfile.ZipFile(path, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        for i, name in enumerate(NAMES, 1):
            ident = 'rId'+str(i)
            ET.SubElement(sheets, NS+'sheet', {'name': name, 'sheetId': str(i), REL+'id': ident})
            ET.SubElement(rels, 'Relationship', {'Id': ident, 'Target': 'worksheets/sheet'+str(i)+'.xml'})
            ws = ET.Element(NS+'worksheet')
            sd = ET.SubElement(ws, NS+'sheetData')
            for n, vals in sorted(data[name].items()):
                row = ET.SubElement(sd, NS+'row', {'r': str(n)})
                for col, val in vals.items():
                    cell = ET.SubElement(row, NS+'c', {'r': col+str(n)})
                    if isinstance(val, tuple):
                        if col == 'A' and name == 'Posizioni':
                            cell.set('t', 'str')
                        ET.SubElement(cell, NS+'f').text = '0'
                        ET.SubElement(cell, NS+'v').text = val[0]
                    elif isinstance(val, str):
                        cell.set('t', 'inlineStr')
                        ET.SubElement(ET.SubElement(cell, NS+'is'), NS+'t').text = val
                    else:
                        ET.SubElement(cell, NS+'v').text = str(val)
            z.writestr('xl/worksheets/sheet'+str(i)+'.xml', ET.tostring(ws))
        z.writestr('xl/workbook.xml', ET.tostring(wb))
        z.writestr('xl/_rels/workbook.xml.rels', ET.tostring(rels))

def node(*args):
    p = subprocess.run(['node', *map(str,args)], cwd=ROOT, capture_output=True, text=True)
    return p

def main():
    with tempfile.TemporaryDirectory() as d:
        d=Path(d)
        xlsx, v1, original, staged = d/'fixture.xlsx', d/'v1.db', d/'original.db', d/'staged.db'
        fixture(xlsx)
        digest = hashlib.sha256(xlsx.read_bytes()).digest()
        check(xlsx)
        check_ledger(xlsx)
        import os
        env={**os.environ,'PORTAFOGLIO_SYNTHETIC_TEST':'1'}
        prepared=d/'prepared'
        cmd_prepare=[sys.executable,str(ROOT/'tools/prepare_migration.py'),str(xlsx),str(prepared)]
        prep=subprocess.run(cmd_prepare,capture_output=True,text=True,env=env)
        assert prep.returncode==0, prep.stderr+prep.stdout
        report=json.loads(prep.stdout)
        assert report['status']=='review_required' and not report['productionReady']
        assert report['custodyIssues']==['custody-mapping']
        assert report['sourceUnchanged'] and report['externalEvidenceRequired']
        assert json.loads((prepared/'migration-report.json').read_text(encoding='utf-8'))==report
        snapshots={f.name:f.read_bytes() for f in prepared.iterdir()}
        again=subprocess.run(cmd_prepare,capture_output=True,text=True,env=env)
        assert again.returncode==1 and snapshots=={f.name:f.read_bytes() for f in prepared.iterdir()}
        assert hashlib.sha256(xlsx.read_bytes()).digest()==digest
        corrupt=d/'corrupt.xlsx'
        corrupt.write_bytes(b'not a workbook')
        faildir=d/'failed-preparation'
        failed=subprocess.run([sys.executable,str(ROOT/'tools/prepare_migration.py'),str(corrupt),str(faildir)],capture_output=True,text=True,env=env)
        assert failed.returncode==1 and json.loads((faildir/'migration-report.json').read_text())['status']=='blocked'

        with closing(sqlite3.connect(v1)) as db, db:
            db.executescript(SCHEMA.read_text(encoding='utf-8'))
            migrate(xlsx, db)
            assert db.execute('SELECT count(*) FROM movements').fetchone()[0] == 3
            assert db.execute("SELECT count(*) FROM movements WHERE settlement_date IS NULL AND account_id IS NULL").fetchone()[0] == 3
            assert db.execute("SELECT count(*) FROM accounts WHERE opening_balance IS NULL AND opening_date IS NULL").fetchone()[0] == 1
            assert db.execute("SELECT count(*) FROM tax_opening_losses WHERE intermediary IS NULL").fetchone()[0] == 1
        v1_bytes = v1.read_bytes()
        cmd = [sys.executable, str(ROOT/'tools/stage_market.py')]
        p = subprocess.run([*cmd, str(v1), str(original)], capture_output=True, text=True)
        assert p.returncode == 0, p.stderr
        assert json.loads(p.stdout)['schema'] == 2
        assert v1.read_bytes() == v1_bytes
        v2_bytes = original.read_bytes()
        p = subprocess.run([*cmd, str(v1), str(original)], capture_output=True, text=True)
        assert p.returncode == 1 and original.read_bytes() == v2_bytes
        wrong = d/'wrong.db'
        p = subprocess.run([*cmd, str(original), str(wrong)], capture_output=True, text=True)
        assert p.returncode == 1 and not wrong.exists()
        sidecar = Path(str(wrong) + '-wal')
        sidecar.write_bytes(b'preserve')
        p = subprocess.run([*cmd, str(v1), str(wrong)], capture_output=True, text=True)
        assert p.returncode == 1 and not wrong.exists() and sidecar.read_bytes() == b'preserve'
        assert v1.read_bytes() == v1_bytes
        assert reconcile(xlsx, original)['technicalParity']
        assert not reconcile(xlsx, original)['productionReady']
        baseline = original.read_bytes()
        p=node('tools/stage-custody.js',original,staged)
        assert p.returncode==0, p.stderr
        assert json.loads(p.stdout)['unmapped']==3
        p=node('tools/reconcile-custody.js',original,staged)
        assert p.returncode==1, p.stderr
        result=json.loads(p.stdout)
        assert result['issues']==['custody-mapping'], result['issues']
        assert all(c['status']=='pass' for c in result['checks'] if c['id']!='custody-mapping')
        assert original.read_bytes()==baseline
        assert hashlib.sha256(xlsx.read_bytes()).digest()==digest

        # Full dossier integration, using only the workbook created above.
        # The production command stays local-only; this subprocess receives
        # only synthetic temp files, with no CI marker or remote credentials.
        broker, positions, dossier = d/'broker.csv', d/'positions.csv', d/'dossier'
        broker.write_text("""Conto : synthetic;;;;;;;;;;;
Dal : 01-01-2026;;;;;;;;;;;
al : 03-03-2026;;;;;;;;;;;
Data operazione;Data valuta;Tipo operazione;Ticker;Isin;Protocollo;Descrizione;Quantità;Importo euro;Importo Divisa;Divisa;Riferimento ordine
05-01-2026;07-01-2026;Acquisto;TEST;IE00B4L5Y983;P1;;10;-1000;0;EUR;A
05-01-2026;07-01-2026;Commissioni;TEST;IE00B4L5Y983;P2;;0;-2;0;EUR;A
02-02-2026;04-02-2026;Vendita;TEST;IE00B4L5Y983;P3;;2;220;0;EUR;B
02-02-2026;04-02-2026;Commissioni;TEST;IE00B4L5Y983;P4;;0;-1;0;EUR;B
02-02-2026;04-02-2026;Rit. etf;TEST;IE00B4L5Y983;P5;;0;-3;0;EUR;B
02-03-2026;03-03-2026;Incasso dividendi italia;TEST;IE00B4L5Y983;P6;;0;5;0;EUR;
02-03-2026;03-03-2026;Ritenuta dividendi italia;TEST;IE00B4L5Y983;P7;;0;-1,3;0;EUR;
""",encoding='utf-8')
        positions.write_text("""Conto : synthetic;;;;;;;;;;;;;;
Data estrazione : 2026/03/03 18:00:00;;;;;;;;;;;;;;
Strumento;Ticker;Isin;Prezzo;Trend %;Quantita;Valore di carico;Valore attuale;Gain/Loss €;Gain/Loss %;Gain/Loss € Intraday;Prezzo medio;Bid;Ask;Divisa
Synthetic;TEST;IE00B4L5Y983;110;0;8;801,6;880;78,4;0;0;100,2;0;0;EUR
""",encoding='utf-8')
        before_dossier={f:f.read_bytes() for f in (staged,broker,positions,xlsx)}
        local_env={k:v for k,v in os.environ.items() if k not in ('GITHUB_ACTIONS','RENDER','PORTAFOGLIO_DB') and not k.startswith(('MARKET_','PORTAFOGLIO_ARCHIVE_'))}
        cmd_dossier=[sys.executable,str(ROOT/'tools/prepare_reconciliation.py'),str(staged),str(broker),str(positions),str(dossier)]
        res=subprocess.run(cmd_dossier,capture_output=True,text=True,env=local_env)
        assert res.returncode==0,res.stderr+res.stdout
        summary=json.loads(res.stdout)
        assert summary['sourceUnchanged'] and summary['templateStatus']=='created'
        assert summary['candidateMovements']==3 and not summary['productionReady']
        r=json.loads((dossier/'broker-report.json').read_text(encoding='utf-8'))
        assert r['counts']['movementStatuses']=={'candidate':3}
        assert r['positions'][0]['status']=='quantity_match' and r['positions'][0]['costStatus']=='match'
        candidates=json.loads((dossier/'documented-candidates.json').read_text(encoding='utf-8'))
        assert candidates[2]['proposedFields']['actualTax']=='1.3'
        assert 'actualTax' not in candidates[1]['proposedFields']
        assert all('settlementDate' in p['proposedFields'] for p in candidates)
        assert all(f.read_bytes()==b for f,b in before_dossier.items())
        snap={f.name:f.read_bytes() for f in dossier.iterdir()}
        assert subprocess.run(cmd_dossier,capture_output=True,text=True,env=local_env).returncode==1
        assert snap=={f.name:f.read_bytes() for f in dossier.iterdir()}
        denied=d/'live-denied'
        assert subprocess.run([*cmd_dossier[:-1],str(denied)],capture_output=True,text=True,env={**local_env,'PORTAFOGLIO_DB':str(staged)}).returncode==1
        assert not denied.exists()
        # One-command local preparation, from Excel to the full private dossier.
        bundle=d/'cutover'
        cmd_bundle=[sys.executable,str(ROOT/'tools/prepare_cutover.py'),str(xlsx),str(broker),str(positions),str(bundle)]
        res=subprocess.run(cmd_bundle,capture_output=True,text=True,env=local_env)
        assert res.returncode==0,res.stderr+res.stdout
        bundle_report=json.loads(res.stdout)
        assert bundle_report['sourceUnchanged'] and bundle_report['baselineUnchanged']
        assert bundle_report['counts']['movements']==3 and not bundle_report['productionReady']
        assert 'fiscal-loss-cutoff' in bundle_report['blockedChecks']
        assert 'sourceHashes' not in bundle_report and 'archiveHashes' not in bundle_report
        assert json.loads((bundle/'preflight.json').read_text())['productionReady'] is False
        assert (bundle/'migration'/'staged-v3.db').is_file()
        assert (bundle/'reconciliation'/'review-fields.json').is_file()
        assert all(f.read_bytes()==b for f,b in before_dossier.items())
        snap={str(f.relative_to(bundle)):f.read_bytes() for f in bundle.rglob('*') if f.is_file()}
        assert subprocess.run(cmd_bundle,capture_output=True,text=True,env=local_env).returncode==1
        assert snap=={str(f.relative_to(bundle)):f.read_bytes() for f in bundle.rglob('*') if f.is_file()}
        # Full local-only cash import CLI, reading the actual synthetic CSV
        # rather than accepting manually supplied monetary values.
        cashdb,cashcsv,planfile=d/'cash-batch.db',d/'cash-statement.csv',d/'cash-plan.json'
        with closing(sqlite3.connect(cashdb)) as db, db:
            for schema in ('001_initial.sql','002_market_data.sql','003_custody.sql'):
                db.executescript((ROOT/'db'/'migrations'/schema).read_text(encoding='utf-8'))
            db.executescript("""INSERT INTO accounts(id,name,currency,opening_balance,opening_date) VALUES(1,'Synthetic','EUR','100','2025-12-31');
INSERT INTO financial_intermediaries VALUES(1,'Broker',NULL,'Synthetic document');
INSERT INTO fiscal_relationships VALUES(1,1,'Tax','amministrato','Synthetic document');
INSERT INTO cash_account_relationships VALUES(1,1,1,'Synthetic document');""")
        cashcsv.write_text("""Conto : synthetic;;;;;;;;;;;
Dal : 01-01-2026;;;;;;;;;;;
al : 03-03-2026;;;;;;;;;;;
Data operazione;Data valuta;Tipo operazione;Ticker;Isin;Protocollo;Descrizione;Quantità;Importo euro;Importo Divisa;Divisa;Riferimento ordine
03-01-2026;03-01-2026;Conferimento con bonifico;;;C1;;0;30;30;EUR;
12-01-2026;31-12-2025;Bollo portafoglio titoli*;;;C2;;0;-4;-4;EUR;
""",encoding='utf-8')
        def cash_call(*args,environment=local_env):
            return subprocess.run(['node',*map(str,args)],cwd=ROOT,capture_output=True,text=True,env=environment)
        info=cash_call('tools/custody-finance.js','cash',cashdb)
        assert info.returncode==0,info.stderr
        plan=dict(revision=json.loads(info.stdout)['revision'],statementSha256=hashlib.sha256(cashcsv.read_bytes()).hexdigest(),
                  statementAccount='synthetic',accountId=1,rows=[5,6],actor='Synthetic',
                  mappingEvidence='Synthetic account document',reason='Synthetic import',confirmExternalFunding=True)
        planfile.write_text(json.dumps(plan),encoding='utf-8')
        initial=cashdb.read_bytes()
        cmd=['tools/cash-batch.js','preview',cashdb,cashcsv,planfile]
        prv=cash_call(*cmd)
        assert prv.returncode==0,prv.stderr+prv.stdout
        assert cashdb.read_bytes()==initial
        preview=json.loads(prv.stdout)
        assert preview['rows']==2 and not preview['productionReady']
        assert cash_call(*cmd,environment={**local_env,'RENDER':'true'}).returncode==1
        assert cash_call(*cmd,environment={**local_env,'PORTAFOGLIO_DB':str(cashdb)}).returncode==1
        apply_cmd=['tools/cash-batch.js','commit',cashdb,cashcsv,planfile]
        assert cash_call(*apply_cmd,'f'*64).returncode==1
        assert cashdb.read_bytes()==initial
        saved=cash_call(*apply_cmd,preview['approval'])
        assert saved.returncode==0,saved.stderr+saved.stdout
        with closing(sqlite3.connect(cashdb)) as db:
            assert db.execute('SELECT operation,operation_date,settlement_date,amount_eur FROM movements ORDER BY id').fetchall()==[
                ('Versamento','2026-01-03','2026-01-03','30'),('Imposta di bollo','2026-01-12','2025-12-31','4')]
            assert db.execute("SELECT count(*) FROM audit_log WHERE entity='cash_batch_row'").fetchone()[0]==2
            assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
        info=cash_call('tools/custody-finance.js','cash',cashdb)
        result=json.loads(info.stdout)
        assert result['liquidity']['value']=='126' and all(not e['editable'] for e in result['events'])
        plan['revision']=result['revision']
        planfile.write_text(json.dumps(plan),encoding='utf-8')
        assert cash_call(*cmd).returncode==1
        assert hashlib.sha256(cashcsv.read_bytes()).hexdigest()==plan['statementSha256']
        with closing(sqlite3.connect(original)) as db, db:
            db.execute("UPDATE movements SET price='101' WHERE id=1")
        result=reconcile(xlsx,original)
        assert not result['technicalParity']
        assert [c['table'] for c in result['checks'] if c['status']=='blocked']==['movements']
        with closing(sqlite3.connect(original)) as db, db:
            db.execute("UPDATE movements SET price='100' WHERE id=1")
            db.execute("UPDATE import_rows SET cached_json='{}' WHERE sheet='Movimenti' AND row_no=6")
        assert [c['table'] for c in reconcile(xlsx,original)['checks'] if c['status']=='blocked']==['import_rows']
        assert hashlib.sha256(xlsx.read_bytes()).digest()==digest
        print('PASS: synthetic Excel import, cached accounting parity, strict v2 baseline, independent v3 copy, unknown custody gate and detected divergence')

if __name__=='__main__':
    main()
