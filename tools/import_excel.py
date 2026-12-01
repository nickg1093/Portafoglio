"""One-off offline XLSX -> SQLite migration. Python 3.10+, standard library only."""
import argparse
import hashlib
import io
import json
import posixpath
import re
import sqlite3
import sys
import zipfile
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from xml.etree import ElementTree as ET

NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
REL = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
SCHEMA = Path(__file__).resolve().parents[1] / 'db/migrations/001_initial.sql'


def workbook(path):
    with zipfile.ZipFile(path) as z:
        entries = z.infolist()
        if len(entries) > 10000 or len({i.filename for i in entries}) != len(entries):
            raise ValueError('Invalid XLSX entries')
        if sum(i.file_size for i in entries) > 200_000_000:
            raise ValueError('XLSX expanded size exceeds limit')
        def xml(p):
            raw = z.read(p)
            if b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
                raise ValueError('XML declarations not supported')
            return ET.fromstring(raw)
        root = xml('xl/workbook.xml')
        prop = root.find(NS+'workbookPr')
        epoch = datetime(1904, 1, 1) if prop is not None and prop.get('date1904') in ('1', 'true') else datetime(1899, 12, 30)
        rels = {r.get('Id'): r.get('Target') for r in xml('xl/_rels/workbook.xml.rels')}
        strings = []
        if 'xl/sharedStrings.xml' in z.namelist():
            strings = [''.join(t.text or '' for t in s.iter(NS+'t')) for s in xml('xl/sharedStrings.xml')]
        sheets = {}
        for sheet in root.find(NS+'sheets'):
            target = rels[sheet.get(REL+'id')]
            target = target.lstrip('/') if target.startswith('/') else posixpath.normpath('xl/'+target)
            rows = {}
            for row in xml(target).find(NS+'sheetData'):
                inputs, cached = {}, {}
                for c in row.findall(NS+'c'):
                    col = re.match(r'[A-Z]+', c.get('r')).group()
                    v = c.findtext(NS+'v'); typ = c.get('t', 'n')
                    if typ == 's' and v is not None: v = strings[int(v)]
                    elif typ == 'inlineStr': v = ''.join(t.text or '' for t in c.iter(NS+'t'))
                    elif typ == 'e': v = {'excel_error': v}
                    elif typ == 'b': v = v == '1'
                    if c.find(NS+'f') is not None: cached[col] = v
                    elif v not in (None, ''): inputs[col] = v
                if inputs or cached: rows[int(row.get('r'))] = (inputs, cached)
            sheets[sheet.get('name')] = rows
        return sheets, epoch


def migrate(path, db):
    # Parse and hash the same immutable byte snapshot, even if the workbook changes on disk.
    with path.open('rb') as source:
        raw = source.read(64 * 1024 * 1024 + 1)
    if len(raw) > 64 * 1024 * 1024:
        raise ValueError('XLSX compressed size exceeds limit')
    digest = hashlib.sha256(raw).hexdigest()
    sheets, epoch = workbook(io.BytesIO(raw))
    del raw
    required = {'Anagrafica','Movimenti','Parametri','Posizioni','Allocazione','Zainetto','Calendario','Storico','Archivio chiusi','Piani cedolari','Indici','Prezzi web','Rendimenti','Report annuale','Simula acquisto','Dashboard','Vendi adesso'}
    if required - sheets.keys(): raise ValueError('Missing required worksheets')
    def data(s, r):
        i, c = sheets[s].get(r, ({}, {})); return {**c, **i}
    def rows(s, start, key, end=None):
        return [(r,data(s,r)) for r,(i,c) in sheets[s].items() if r>=start and (end is None or r<=end) and i.get(key) not in (None,'')]
    def dec(v):
        if v in (None,''): return None
        x = Decimal(str(v))
        if not x.is_finite(): raise ValueError('Non-finite number')
        return format(x,'f')
    def integer(v):
        if v in (None,''): return None
        x=Decimal(str(v))
        if not x.is_finite() or x != x.to_integral_value(): raise ValueError('Invalid integer')
        return int(x)
    def day(v):
        if v in (None,''): return None
        if isinstance(v,str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}',v): return datetime.fromisoformat(v).date().isoformat()
        return (epoch+timedelta(days=float(dec(v)))).date().isoformat()
    def stamp(v):
        if v in (None,''): return None
        return (epoch+timedelta(days=float(dec(v)))).isoformat(timespec='seconds')
    def text(v):
        if v in (None,''): return None
        if not isinstance(v,str): raise ValueError('Invalid text cell')
        return v.strip() or None
    now=datetime.now(timezone.utc).isoformat()
    counts={}
    def put(table, **kw):
        cur=db.execute(f"INSERT INTO {table} ({','.join(kw)}) VALUES ({','.join('?' for _ in kw)})",tuple(kw.values()))
        counts[table]=counts.get(table,0)+1
        return cur.lastrowid
    def archive(s,r,allowed=None):
        i,c=sheets[s][r]
        if allowed is not None: i={k:v for k,v in i.items() if k in allowed}; c={k:v for k,v in c.items() if k in allowed}
        put('import_rows',batch_id=batch,sheet=s,row_no=r,input_json=json.dumps(i,ensure_ascii=False),cached_json=json.dumps(c,ensure_ascii=False))
    with db:
        db.execute('BEGIN IMMEDIATE')
        if db.execute('SELECT 1 FROM import_batches WHERE sha256=?',(digest,)).fetchone(): return {'already_imported':True}
        # A different workbook must not silently overwrite an existing portfolio.
        if any(db.execute(f'SELECT 1 FROM {t} LIMIT 1').fetchone() for t in ('import_batches','instruments','movements','accounts')): raise ValueError('Database already contains portfolio data')
        batch=put('import_batches',sha256=digest,imported_at=now)
        instruments={}; maturity={}; quote_isin={}
        for r,d in rows('Anagrafica',6,'A'):
            g=d.get; tk=text(g('A'))
            fields={'name':text(g('B')),'isin_held':text(g('C')),'isin_quote':text(g('D')) or text(g('C')),'instrument_type':text(g('E')),'asset_class':text(g('F')),'quotation':text(g('G')),'currency':text(g('H')),'intermediary':text(g('K')),'exchange_code':text(g('L')),'market_url':text(g('M')),'structure':text(g('P')),'coupons_per_year':integer(g('R'))}
            for k,c in {'fx_manual':'I','nominal_unit':'J','manual_price':'N','coupon_rate':'Q','issue_price':'U','loyalty_rate':'V','base_index':'X','manual_index_ratio':'Y','buy_commission':'Z','sell_commission':'AA','whitelist_share':'AB','ter':'AC','target_weight':'AD'}.items(): fields[k]=dec(g(c))
            for k,c in {'manual_price_date':'O','maturity_date':'S','accrual_start':'T','early_redemption_date':'W'}.items(): fields[k]=day(g(c))
            instruments[tk]=put('instruments',ticker=tk,**fields); maturity[tk]=fields['maturity_date']; quote_isin[tk]=fields['isin_quote']; archive('Anagrafica',r)
        for r,d in rows('Movimenti',6,'A'):
            g=d.get; tk=text(g('B')); op=text(g('C'))
            if not op or (tk and tk not in instruments): raise ValueError(f'Invalid movement row {r}')
            fields={k:dec(g(c)) for k,c in {'quantity':'D','price':'E','amount_eur':'F','accrued_eur':'G','commission_eur':'H','tobin_eur':'I','fx_rate':'J','actual_tax_eur':'K','index_ratio':'M','issue_discount_eur':'N'}.items()}
            put('movements',operation_date=day(g('A')),sequence_no=r,instrument_id=instruments.get(tk),operation=op,notes=text(g('L')),import_batch_id=batch,source_row=r,**fields); archive('Movimenti',r)
        # No invented cash transactions, settlement dates or broker assignments.
        for r,d in rows('Allocazione',5,'B',9):
            a=put('accounts',name=text(d.get('B')),intermediary=text(d.get('D')),currency='EUR')
            if d.get('C') is not None: put('account_balances',account_id=a,balance=dec(d['C']),source='Excel',import_batch_id=batch)
            archive('Allocazione',r)
        for r,d in rows('Allocazione',15,'B',19):
            put('allocation_targets',asset_class=d['B'][0],name=d['B'],target_weight=dec(d.get('E'))); archive('Allocazione',r)
        for r,d in rows('Piani cedolari',5,'A'):
            tk=d['A']; put('coupon_plans',instrument_id=instruments[tk],date_from=day(d.get('B')),date_to=day(d.get('C')) or maturity[tk],annual_rate=dec(d.get('D')),notes=text(d.get('E'))); archive('Piani cedolari',r)
        for r,(i,c) in sheets['Indici'].items():
            if r<6: continue
            d=data('Indici',r)
            if i.get('A') is not None:
                for series,v,b in [('FOI','B','C'),('HICP','D','E')]:
                    if d.get(v) is not None: put('inflation_indices',series=series,month=day(d['A'])[:7],base=integer(d.get(b)),value=dec(d[v]),source='Excel',notes=text(d.get('F')))
            if i.get('J') in ('FOI','HICP'): put('index_rebases',series=i['J'],base=integer(d.get('K')),factor=dec(d.get('L')))
            if i.get('A') is not None or i.get('J') in ('FOI','HICP'): archive('Indici',r)
        param_keys={5:'aliqOrd',6:'aliqStato',7:'aliqCripto',8:'commStd',9:'bollo',10:'bolloCC',11:'sogliaCC',12:'zainettoAl',13:'coeffStato',14:'normativaAl',15:'inflazione'}
        for r,k in param_keys.items():
            d=data('Parametri',r); v=day(d.get('C')) if r in (12,14) else dec(d.get('C'))
            if v is not None: put('parameters',key=k,value=v,source=text(d.get('D')))
            archive('Parametri',r,{'B','C','D'})
        for r in range(18,33):
            d=data('Parametri',r); b=d.get('B'); v=d.get('C')
            if r<=25 and b and v is not None: put('tax_rules',rule_type='instrument',subject=text(b),rate=dec(v),income_nature=text(d.get('D')),source='Excel')
            elif r>=30 and b and v is not None: put('tax_rules',rule_type='tobin',subject='IT',valid_from=f'{integer(b)}-01-01',rate=dec(v),source=text(d.get('D')))
            else: continue
            archive('Parametri',r,{'B','C','D'})
        for r,d in rows('Zainetto',6,'A'):
            if not re.fullmatch(r'\d{4}',str(d['A'])): continue
            if d.get('C') is not None: put('tax_opening_losses',origin_year=integer(d['A']),expiry_year=integer(d.get('B')),as_of_date=day(data('Parametri',12).get('C')),residual=dec(d['C']),import_batch_id=batch)
            archive('Zainetto',r)
        for r,d in rows('Calendario',5,'B'):
            put('calendar_events',instrument_id=instruments[d['B']],payment_date=day(d.get('A')),event_type=text(d.get('C')),gross_rate=dec(d.get('D')),notes=text(d.get('J')),source='Excel forecast',import_batch_id=batch,source_row=r); archive('Calendario',r)
        for r,d in rows('Storico',5,'A'):
            put('portfolio_snapshots',as_of_date=day(d['A']),securities_value=dec(d.get('B')),cash_value=dec(d.get('C')),net_invested=dec(d.get('E')),unrealized_gain=dec(d.get('F')),notes=text(d.get('G')),source='Excel',import_batch_id=batch,source_row=r); archive('Storico',r)
        for r,d in rows('Archivio chiusi',5,'A'):
            if d['A']=='Totale':
                archive('Archivio chiusi',r); continue
            put('legacy_closed_positions',name=d['A'],isin=text(d.get('B')),opening_date=day(d.get('C')),closing_date=day(d.get('D')),invested=dec(d.get('E')),proceeds=dec(d.get('F')),net_result=dec(d.get('G')),total_return=dec(d.get('H')),irr=dec(d.get('I')),import_batch_id=batch,source_row=r); archive('Archivio chiusi',r)
        for r,d in rows('Prezzi web',5,'G'):
            # Query timestamp is server acquisition UTC, not the exchange observation time.
            archive('Prezzi web',r)
            if d.get('H') is not None and d.get('J') is not None and quote_isin.get(d['G']):
                put('market_quotes',isin=quote_isin[d['G']],source=text(d.get('I')) or 'Excel',fetched_at=stamp(d['J'])+'Z',price=dec(d['H']),currency=text(d.get('W')),previous_close=dec(d.get('X')),metadata_json=json.dumps({'legacy_acquired_at':stamp(d.get('J'))}))
        watch = {text(d.get('F')) for r,d in rows('Simula acquisto',5,'F')} | {text(data('Simula acquisto',5).get('C'))}
        for isin in sorted(x for x in watch if x and re.fullmatch(r'[A-Z]{2}[A-Z0-9]{9}[0-9]',x)): put('watchlist',isin=isin)
        for r,(i,c) in sheets['Parametri'].items():
            if r>=3 and i.get('N') is not None:
                # Preserve holiday inputs without copying URL or bearer-token cells.
                existing=db.execute('SELECT 1 FROM import_rows WHERE batch_id=? AND sheet=? AND row_no=?',(batch,'Parametri',r)).fetchone()
                if existing: db.execute("UPDATE import_rows SET input_json=json_set(input_json,'$.N',?) WHERE batch_id=? AND sheet=? AND row_no=?",(i['N'],batch,'Parametri',r))
                else: archive('Parametri',r,{'N'})
        # Cached outputs are reconciliation evidence, not authoritative inputs.
        for s in ('Posizioni','Report annuale','Dashboard','Rendimenti','Simula acquisto','Vendi adesso'):
            for r,(i,c) in sheets[s].items():
                if r>=2 and (i or any(v not in (None,'') for v in c.values())): archive(s,r)
        if db.execute('PRAGMA foreign_key_check').fetchone(): raise ValueError('Foreign key check failed')
    return counts


def main():
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('xlsx',type=Path); p.add_argument('database',type=Path); p.add_argument('--dry-run',action='store_true'); a=p.parse_args()
    if not a.dry_run and a.database.resolve()==a.xlsx.resolve(): p.error('Database must differ from source')
    if not a.dry_run and a.database.exists(): p.error('Use a new database path (never overwrite existing data)')
    # Build in memory; create the output only after successful import and integrity check.
    with sqlite3.connect(':memory:') as db:
        db.executescript(SCHEMA.read_text(encoding='utf-8')); db.execute('PRAGMA foreign_keys=ON')
        counts=migrate(a.xlsx,db)
        if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise ValueError('Integrity check failed')
        if not a.dry_run:
            import os
            fd=os.open(a.database,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600); os.close(fd)
            try:
                with sqlite3.connect(a.database) as target: db.backup(target)
            except BaseException:
                a.database.unlink(missing_ok=True); raise
        print(json.dumps({'dry_run':a.dry_run,'counts':counts},ensure_ascii=False))


if __name__=='__main__':
    try: main()
    except Exception as e:
        print(f'Import failed ({type(e).__name__}); no financial values logged.',file=sys.stderr); sys.exit(1)
