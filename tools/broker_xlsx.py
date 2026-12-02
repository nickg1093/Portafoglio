"""Strict XLSX adapter for the already supported intermediary export layout.

No formulas, macros, external links, automatic column guessing or fuzzy
numeric conversion. Preserve original worksheet row numbers as evidence.
"""
import datetime as dt
from decimal import Decimal
import io
import posixpath
import re
import zipfile
from xml.etree import ElementTree as ET

NS='{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
REL='{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
NUMERIC={'Quantità','Importo euro','Importo Divisa','Prezzo','Trend %','Quantita',
         'Valore di carico','Valore attuale','Gain/Loss €','Gain/Loss %',
         'Gain/Loss € Intraday','Prezzo medio','Bid','Ask'}
DATES={'Data operazione','Data valuta'}

def column(ref):
    m=re.fullmatch(r'([A-Z]{1,3})([1-9]\d*)',ref or '')
    if not m:
        raise ValueError('XLSX_CELL_REFERENCE')
    n=0
    for ch in m[1]:
        n=n*26+ord(ch)-64
    if n>64 or int(m[2])>5000:
        raise ValueError('XLSX_CELL_LIMIT')
    return n-1,int(m[2])

def read_rows(raw,header):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        entries=z.infolist()
        names={i.filename for i in entries}
        if len(entries)>500 or len(names)!=len(entries) or sum(i.file_size for i in entries)>24*1024*1024:
            raise ValueError('XLSX_EXPORT_LIMIT')
        if any('vbaproject' in p.lower() or p.startswith('xl/externalLinks/') for p in names):
            raise ValueError('XLSX_ACTIVE_CONTENT')
        def xml(p):
            x=z.read(p)
            if b'<!DOCTYPE' in x.upper() or b'<!ENTITY' in x.upper():
                raise ValueError('XLSX_XML')
            return ET.fromstring(x)
        root=xml('xl/workbook.xml')
        props=root.find(NS+'workbookPr')
        epoch=dt.date(1904,1,1) if props is not None and props.get('date1904') in ('1','true') else dt.date(1899,12,30)
        rels={}
        for r in xml('xl/_rels/workbook.xml.rels'):
            if r.get('TargetMode')=='External':
                raise ValueError('XLSX_EXTERNAL_LINK')
            rels[r.get('Id')]=r.get('Target')
        shared=[]
        if 'xl/sharedStrings.xml' in names:
            shared=[''.join(t.text or '' for t in s.iter(NS+'t')) for s in xml('xl/sharedStrings.xml')]
        selected=[]
        for sheet in root.find(NS+'sheets'):
            target=rels[sheet.get(REL+'id')]
            target=target.lstrip('/') if target.startswith('/') else posixpath.normpath('xl/'+target)
            if not target.startswith('xl/worksheets/') or target not in names:
                raise ValueError('XLSX_SHEET_PATH')
            grid={}
            for row in xml(target).find(NS+'sheetData'):
                rn=int(row.get('r'))
                if not 1<=rn<=5000 or rn in grid:
                    raise ValueError('XLSX_ROW_LIMIT')
                cells={}
                for c in row.findall(NS+'c'):
                    col,actual=column(c.get('r'))
                    if actual!=rn or col in cells or c.find(NS+'f') is not None:
                        raise ValueError('XLSX_FORMULA_OR_REFERENCE')
                    typ=c.get('t','n')
                    v=c.findtext(NS+'v')
                    if typ=='inlineStr':
                        val=''.join(t.text or '' for t in c.iter(NS+'t'))
                        cells[col]=('text',val)
                    elif typ=='s' and v is not None:
                        idx=int(v)
                        if not 0<=idx<len(shared):
                            raise ValueError('XLSX_SHARED_STRING')
                        cells[col]=('text',shared[idx])
                    elif typ in ('str','d') and v is not None:
                        cells[col]=('text' if typ=='str' else 'date',v)
                    elif typ=='n':
                        if v is not None and v!='':
                            cells[col]=('number',v)
                    else:
                        raise ValueError('XLSX_CELL_TYPE')
                grid[rn]=cells
            hits=[n for n,row in grid.items() if row.get(0)==('text',header)]
            if hits:
                if len(hits)!=1:
                    raise ValueError('EXPORT_HEADER')
                selected.append((grid,hits[0],sheet.get('name')))
        if len(selected)!=1:
            raise ValueError('EXPORT_HEADER')
        grid,head,sheet_name=selected[0]
        columns=grid[head]
        width=max(columns)+1
        if set(columns)!=set(range(width)) or any(t!='text' or not v for t,v in columns.values()):
            raise ValueError('EXPORT_HEADER')
        labels=[columns[i][1] for i in range(width)]
        rows=[[] for _ in range(max(grid))]
        for rn,cells in grid.items():
            if any(c>=width for c in cells):
                raise ValueError('EXPORT_COLUMNS')
            out=['']*width
            for col,(typ,v) in cells.items():
                label=labels[col]
                if rn<=head:
                    if typ!='text':
                        raise ValueError('XLSX_METADATA_TEXT_REQUIRED')
                    out[col]=v
                elif typ=='number':
                    if not re.fullmatch(r'-?\d+(?:\.\d+)?(?:[Ee][+-]?\d{1,2})?',v) or len(v)>64:
                        raise ValueError('XLSX_NUMBER')
                    n=Decimal(v)
                    if abs(n)>Decimal('1e15') or n.as_tuple().exponent < -24:
                        raise ValueError('XLSX_NUMBER_LIMIT')
                    if label in NUMERIC:
                        out[col]=format(n,'f').replace('.',',')
                    elif label in DATES and n==n.to_integral_value() and 0<=n<=100000:
                        day=epoch+dt.timedelta(days=int(n))
                        if not 1990<=day.year<=2100:
                            raise ValueError('XLSX_DATE')
                        out[col]=day.strftime('%d-%m-%Y')
                    else:
                        # Do not silently convert numeric account IDs,
                        # order references or ISINs (leading zeros may be lost).
                        raise ValueError('XLSX_TYPED_IDENTITY_REQUIRED')
                elif typ=='date':
                    if label not in DATES:
                        raise ValueError('XLSX_DATE_COLUMN')
                    out[col]=dt.date.fromisoformat(v).strftime('%d-%m-%Y')
                elif label in DATES and re.fullmatch(r'\d{4}-\d{2}-\d{2}',v):
                    out[col]=dt.date.fromisoformat(v).strftime('%d-%m-%Y')
                else:
                    out[col]=v
            rows[rn-1]=out
        return rows,sheet_name
