"""Local read-only reconciliation of Excel-derived v3 and intermediary exports.

The Excel-derived archive remains authoritative for historical movements.
A statement match is evidence, never an import or a tax certification.
"""
import argparse
import collections
import csv
import datetime as dt
from decimal import Decimal
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
TRADE = {'Acquisto', 'Vendita'}
INCOME = {'Cedola obb.': 'Cedola', 'Incasso dividendi italia': 'Dividendo'}
TAX = {'Rit. etf', 'Rit.cedola obb.', 'Ritenuta dividendi italia'}
ACCRUED_TAX = 'Rit.ratei pass.obb.'
OPS = {**{k:k for k in TRADE}, **INCOME}
CENT = Decimal('0.01')

def number(value, italian=False):
    v = str(value).strip()
    if italian:
        if not re.fullmatch(r'-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?', v):
            raise ValueError('DECIMAL_FORMAT')
        v = v.replace('.', '').replace(',', '.')
    if not re.fullmatch(r'-?\d+(?:\.\d+)?', v):
        raise ValueError('DECIMAL_FORMAT')
    d = Decimal(v)
    if not d.is_finite() or abs(d)>Decimal('1e15'):
        raise ValueError('DECIMAL_LIMIT')
    return d

def civil(value):
    return dt.datetime.strptime(value.strip(), '%d-%m-%Y').date().isoformat()

def read_export(path, header):
    raw = Path(path).read_bytes()
    if len(raw)>8*1024*1024:
        raise ValueError('EXPORT_TOO_LARGE')
    if Path(path).suffix.lower()=='.xlsx':
        from broker_xlsx import read_rows
        rows,sheet=read_rows(raw,header)
    elif Path(path).suffix.lower()=='.csv':
        rows=list(csv.reader(io.StringIO(raw.decode('utf-8-sig')),delimiter=';',strict=True))
        sheet=None
    else:
        raise ValueError('EXPORT_FORMAT_UNSUPPORTED')
    starts = [i for i,r in enumerate(rows) if r and r[0]==header]
    if len(starts)!=1:
        raise ValueError('EXPORT_HEADER')
    start = starts[0]
    meta = [r[0] for r in rows[:start] if r and r[0]]
    account = [x.partition(':')[2].strip() for x in meta if x.startswith('Conto :')]
    if len(account)!=1 or not account[0]:
        raise ValueError('EXPORT_ACCOUNT')
    fields = rows[start]
    if len(set(fields))!=len(fields):
        raise ValueError('EXPORT_HEADER')
    data = []
    for line,r in enumerate(rows[start+1:],start+2):
        if not any(r):
            continue
        if len(r)!=len(fields):
            raise ValueError('EXPORT_COLUMNS')
        data.append((line, dict(zip(fields,r))))
    return account[0],meta,data,hashlib.sha256(raw).hexdigest(),sheet

def load_movements(path):
    account,meta,raw,digest,sheet=read_export(path,'Data operazione')
    start=[civil(x.partition(':')[2]) for x in meta if x.startswith('Dal :')]
    end=[civil(x.partition(':')[2]) for x in meta if x.startswith('al :')]
    if len(start)!=1 or len(end)!=1 or start[0]>end[0] or len(raw)>=3000:
        raise ValueError('EXPORT_COVERAGE_UNCERTAIN')
    rows=[]
    for line,r in raw:
        day,val=civil(r['Data operazione']),civil(r['Data valuta'])
        if not start[0]<=day<=end[0] or r['Divisa']!='EUR':
            raise ValueError('EXPORT_SCOPE')
        isin=r['Isin'].strip()
        if isin and not re.fullmatch(r'[A-Z0-9]{12}',isin):
            raise ValueError('EXPORT_ISIN')
        rows.append(dict(line=line,day=day,value_date=val,kind=r['Tipo operazione'].strip(),
            isin=isin,qty=number(r['Quantità'],True),cash=number(r['Importo euro'],True),
            order=r['Riferimento ordine'].strip(),protocol=r['Protocollo'].strip()))
    return dict(account=account,start=start[0],end=end[0],rows=rows,sha256=digest,sheet=sheet)

def load_positions(path):
    account,meta,raw,digest,sheet=read_export(path,'Strumento')
    extracted=[x.partition(':')[2].strip() for x in meta if x.startswith('Data estrazione :')]
    if len(extracted)!=1:
        raise ValueError('POSITION_DATE')
    day=dt.datetime.strptime(extracted[0].split()[0],'%Y/%m/%d').date().isoformat()
    rows={};footers=[]
    # These are independently labelled totals, not a cash balance.
    headers=[x.partition(':')[2].strip() for x in meta if x.startswith('Valore portafoglio :')]
    if len(headers)>1:
        raise ValueError('POSITION_HEADER_TOTAL')
    header_total=number(headers[0].removesuffix('€').strip(),True) if headers else None
    for line,r in raw:
        isin=r['Isin'].strip()
        if not isin and not r['Strumento'].strip() and not r['Ticker'].strip():
            if r['Valore attuale'].strip():
                footers.append(dict(line=line,value=number(r['Valore attuale'],True)))
            continue # export aggregate footer is not a security
        if not re.fullmatch(r'[A-Z0-9]{12}',isin) or isin in rows or r['Divisa']!='EUR':
            raise ValueError('POSITION_SCOPE')
        rows[isin]=dict(line=line,qty=number(r['Quantita'],True),
            cost=number(r['Valore di carico'],True),price=number(r['Prezzo'],True),
            value=number(r['Valore attuale'],True))
    if not rows:
        raise ValueError('POSITION_EMPTY')
    return dict(account=account,day=day,rows=rows,sha256=digest,sheet=sheet,
                headerTotal=header_total,footerTotals=footers)

def archive_replay(file):
    # Use the same exact decimal ledger as the application, not floating-point
    # or an alternative reimplementation of the portfolio accounting engine.
    js = """
const {DatabaseSync}=require('node:sqlite');
const {inspect}=require('./lib/custody-ledger');
const db=new DatabaseSync(process.argv[1],{readOnly:true});
try{
 db.exec('PRAGMA foreign_keys=ON;PRAGMA trusted_schema=OFF;PRAGMA query_only=ON;BEGIN');
 if(db.prepare('PRAGMA user_version').get().user_version!==3||
 db.prepare('PRAGMA integrity_check(1)').get().integrity_check!=='ok'||
 db.prepare('PRAGMA foreign_key_check').get())throw Error('ARCHIVE_INTEGRITY');
 const movements=db.prepare('SELECT m.*,i.isin_held,mc.deposit_id FROM movements m LEFT JOIN instruments i ON i.id=m.instrument_id LEFT JOIN movement_custody mc ON mc.movement_id=m.id ORDER BY m.operation_date,m.sequence_no LIMIT 2001').all();
 const instruments=db.prepare('SELECT id,isin_held,quotation FROM instruments ORDER BY id LIMIT 101').all();
 if(movements.length>2000||instruments.length>100||movements.some(m=>m.import_batch_id==null))throw Error('INITIAL_IMPORT_REQUIRED');
 const r=inspect(db);
 process.stdout.write(JSON.stringify({movements,instruments,calculations:r.calculations,positions:r.aggregate}));
}finally{db.close();}
"""
    p=subprocess.run(['node','-e',js,str(file)],cwd=ROOT,capture_output=True,text=True,timeout=180)
    if p.returncode:
        raise ValueError('ARCHIVE_REPLAY_FAILED')
    return json.loads(p.stdout)

def statement_cash_summary(statement, cutoff, duplicate_lines):
    """Documentary cash totals, not an opening/closing balance or ledger."""
    def totals(rows):
        if any(r['line'] in duplicate_lines for r in rows):
            return dict(rowCount=len(rows),creditTotal=None,debitTotal=None,netCash=None)
        return dict(rowCount=len(rows),
            creditTotal=str(sum((r['cash'] for r in rows if r['cash']>0),Decimal(0))),
            debitTotal=str(-sum((r['cash'] for r in rows if r['cash']<0),Decimal(0))),
            netCash=str(sum((r['cash'] for r in rows),Decimal(0))))
    settled=[];pending=[];by_kind=collections.defaultdict(list)
    for r in statement['rows']:
        is_pending=max(r['day'],r['value_date'])>cutoff
        (pending if is_pending else settled).append(r)
        by_kind[(r['kind'],is_pending)].append(r)
    return dict(asOf=cutoff,operationPeriodStart=statement['start'],operationPeriodEnd=statement['end'],
        basis='later_of_operation_and_value_date',documentTotal=totals(statement['rows']),
        settled=totals(settled),pending=totals(pending),
        pendingRows=sorted(r['line'] for r in pending),
        duplicateRows=sorted(duplicate_lines),
        byKind=[dict(kind=k,pending=p,**totals(rows)) for (k,p),rows in sorted(by_kind.items())],
        openingBalance=None,closingBalance=None,coverageConfirmed=False,
        certified=False,productionReady=False)

def statement_valuation_evidence(archive, positions):
    """Distinguish reported marks, raw quote arithmetic and portfolio totals."""
    identities=collections.defaultdict(list)
    for i in archive['instruments']:
        identities[i['isin_held']].append(i)
    evidence=[]
    for isin,r in sorted(positions['rows'].items()):
        matches=identities[isin]
        unit=matches[0].get('quotation') if len(matches)==1 else None
        item=dict(isin=isin,statementRow=r['line'],quantity=str(r['qty']),
                  price=str(r['price']),reportedValue=str(r['value']),quotation=unit,
                  quoteArithmeticValue=None,difference=None,status='review_required')
        if unit in ('Unità','% nominale') and r['qty']>0 and r['price']>0:
            raw=r['qty']*r['price']/(Decimal(100) if unit=='% nominale' else Decimal(1))
            delta=r['value']-raw
            item.update(quoteArithmeticValue=str(raw),difference=str(delta),
                        status='arithmetic_match' if abs(delta)<=CENT else 'review_required')
        # Even equality does not establish a clean/dirty, rateo, or index basis.
        evidence.append(item)
    row_total=sum((r['value'] for r in positions['rows'].values()),Decimal(0))
    header=positions.get('headerTotal')
    footers=positions.get('footerTotals',[])
    footer=footers[0]['value'] if len(footers)==1 else None
    def diff(a,b):
        return None if a is None or b is None else str(a-b)
    return dict(asOf=positions['day'],positions=evidence,rowTotal=str(row_total),
        headerTotal=None if header is None else str(header),
        footerTotals=[dict(row=f['line'],value=str(f['value'])) for f in footers],
        rowTotalMinusFooter=diff(row_total,footer),headerMinusFooter=diff(header,footer),
        headerMinusRowTotal=diff(header,row_total),footerAmbiguous=len(footers)>1,
        valuationBasisConfirmed=False,liquidityInferred=False,certified=False,productionReady=False)

def reconcile(archive, statement, positions):
    if statement['account']!=positions['account']:
        raise ValueError('ACCOUNT_MISMATCH')
    if statement['end']!=positions['day']:
        raise ValueError('SNAPSHOT_DATE_MISMATCH')
    calc={r['movementId']:r for r in archive['calculations']}
    movements=archive['movements']
    if set(calc)!=set(m['id'] for m in movements):
        raise ValueError('REPLAY_MOVEMENT_MISMATCH')
    # Exact repeated export rows are not independent financial evidence.
    # Include the first occurrence as well as every repeated occurrence.
    signatures=collections.defaultdict(list)
    for r in statement['rows']:
        signature=tuple(r[k] for k in ('day','value_date','kind','isin','qty','cash','order','protocol'))
        signatures[signature].append(r['line'])
    duplicate_lines={line for lines in signatures.values() if len(lines)>1 for line in lines}
    groups=collections.defaultdict(list)
    for r in statement['rows']:
        if r['kind'] in OPS:
            group=r['order'] if r['kind'] in TRADE else r['protocol']
            if group:
                groups[(r['day'],r['isin'],OPS[r['kind']],group)].append(r)
    by_day=collections.defaultdict(list)
    by_value_date=collections.defaultdict(list)
    for k,rs in groups.items():
        by_day[k[:3]].append((k,rs))
        if len({r['value_date'] for r in rs})==1:
            val=rs[0]['value_date']
            if val!=k[0]:
                by_value_date[(val,k[1],k[2])].append((k,rs))
    # A fee row must identify a single trade group, not merely a reused
    # order reference. Count groups from the complete statement, including
    # trades not yet present in the workbook.
    trade_fee_owners=collections.Counter()
    for k,rs in groups.items():
        if k[2] in TRADE:
            for val in {r['value_date'] for r in rs}:
                trade_fee_owners[(k[0],k[1],k[3],val)]+=1
    def fee_ambiguous(k,val):
        return trade_fee_owners[(k[0],k[1],k[3],val)]!=1
    # Cash settlement of a bond can include accrued interest in addition
    # to the principal. Fees explicitly tied to the same order are separate.
    # Preserve the match basis; a principal-only match is not a cash proof.
    def trade_basis(m,c,k,rs):
        cash=sum((r['cash'] for r in rs),Decimal(0))
        qty=sum((r['qty'] for r in rs),Decimal(0))
        if m['quantity'] is None or qty!=number(m['quantity']):
            return None
        sign=-1 if m['operation']=='Acquisto' else 1
        val=rs[0]['value_date']
        fees=[r for r in statement['rows'] if r['kind']=='Commissioni' and r['day']==k[0] and r['isin']==k[1] and r['order']==k[3] and r['value_date']==val and r['cash']<0]
        gross=cash+sum((r['cash'] for r in fees),Decimal(0))
        if not (fees and fee_ambiguous(k,val)) and abs(gross-number(c['gross']))<=CENT:
            return 'gross_with_linked_fees'
        if abs(cash-sign*number(c['ctv']))<=CENT:
            return 'principal_only'
        return None
    candidates={}
    for m in movements:
        mid=m['id']; c=calc[mid]
        possible=[]
        lookup=(m['operation_date'],m['isin_held'],m['operation'])
        # Historical workbooks sometimes use the settlement date instead of
        # the trade/ex-dividend date. Only exact value-date, identity, amount
        # and quantity candidates are considered; no arbitrary day window.
        # Combine both sets before checking uniqueness, never prefer one
        # when another distinct group also matches.
        for k,rs in by_day[lookup]+by_value_date[lookup]:
            if len({r['value_date'] for r in rs})!=1:
                continue
            cash=sum((r['cash'] for r in rs),Decimal(0))
            qty=sum((r['qty'] for r in rs),Decimal(0))
            if m['operation'] in TRADE:
                if trade_basis(m,c,k,rs) is None:
                    continue
            elif abs(cash-number(c['gross']))>CENT:
                continue
            possible.append((k,rs))
        candidates[mid]=possible
    claimed=collections.Counter(k for ps in candidates.values() for k,_ in ps)
    result=[];used=set()
    for m in movements:
        mid=m['id']; c=calc[mid]; ps=candidates[mid]
        fields=[]; matched=None
        if m['operation_date']>positions['day']:
            status='outside_snapshot'
        elif m['operation_date']<statement['start']:
            status='outside_statement'
        elif len(ps)!=1 or claimed[ps[0][0]]!=1:
            status='ambiguous' if ps else 'unmatched'
        else:
            status='candidate'
            k,rs=ps[0]
            repeated_principal=sorted(r['line'] for r in rs if r['line'] in duplicate_lines)
            if repeated_principal:
                fields.append(dict(field='statement_rows',status='conflict',rows=repeated_principal,
                                   document='verify repeated principal rows in original export'))
            else:
                used.update(r['line'] for r in rs)
            val=rs[0]['value_date']
            date_basis='operation_date' if k[0]==m['operation_date'] else 'settlement_date'
            matched=dict(statementRows=[r['line'] for r in rs], settlementDate=val,statementOperationDate=k[0],
                         dateBasis=date_basis,basis=trade_basis(m,c,k,rs) if m['operation'] in TRADE else 'gross_income')
            if date_basis=='settlement_date':
                fields.append(dict(field='operation_date',status='review_required',value=k[0],document='confirm workbook date convention; preserve original chronology'))
            if val<k[0] or val<m['operation_date']:
                fields.append(dict(field='settlement_date',status='conflict',value=val,
                                   document='settlement precedes the documented operation; verify chronology'))
            elif val>positions['day']:
                fields.append(dict(field='settlement_date',status='review_required',value=val,
                                   document='settlement pending at snapshot; obtain subsequent settled statement'))
                status='review_required'
            elif m['settlement_date'] is None:
                fields.append(dict(field='settlement_date',status='documented_candidate',value=val))
            elif m['settlement_date']!=val:
                fields.append(dict(field='settlement_date',status='conflict',value=val))
            else:
                fields.append(dict(field='settlement_date',status='consistent',value=val))
            # For trades, only identical order reference is a documented link.
            # Income references may be reused across multiple coupon dates.
            # Require the same day, settlement, ISIN AND order when present.
            # Fall back to an unambiguous principal only when both sides
            # have no order reference. Do not mix explicit conflicting IDs.
            tax_kind={'Cedola':'Rit.cedola obb.','Dividendo':'Ritenuta dividendi italia','Vendita':'Rit. etf'}.get(m['operation'])
            if m['operation'] in TRADE:
                linked=[r for r in statement['rows'] if r['day']==k[0] and r['isin']==k[1] and r['order']==k[3] and r['value_date']==val]
            elif len(by_day[k[:3]])==1:
                orders={r['order'] for r in rs}
                linked=[r for r in statement['rows'] if len(orders)==1 and r['day']==k[0] and r['isin']==k[1] and r['value_date']==val and r['kind']==tax_kind and r['order'] in orders]
            else:
                linked=[]
            tax=[r for r in linked if r['kind']==tax_kind and r['cash']<0]
            fees=[r for r in linked if r['kind']=='Commissioni' and r['cash']<0]
            if any(r['line'] in duplicate_lines for r in tax):
                fields.append(dict(field='actual_tax_eur',status='conflict',rows=[r['line'] for r in tax],
                                   document='verify repeated withholding rows in original export'))
            elif tax:
                amount=-sum((r['cash'] for r in tax),Decimal(0))
                fields.append(dict(field='actual_tax_eur',status='documented_candidate' if m['actual_tax_eur'] is None else 'consistent' if number(m['actual_tax_eur'])==amount else 'conflict',value=str(amount),rows=[r['line'] for r in tax]))
                used.update(r['line'] for r in tax)
            if fees and m['operation'] in TRADE and fee_ambiguous(k,val):
                fields.append(dict(field='commission_eur',status='conflict',rows=[r['line'] for r in fees],
                                   document='commission reference identifies multiple trade groups; obtain execution-level allocation'))
            elif any(r['line'] in duplicate_lines for r in fees):
                fields.append(dict(field='commission_eur',status='conflict',rows=[r['line'] for r in fees],
                                   document='verify repeated commission rows in original export'))
            elif fees:
                amount=-sum((r['cash'] for r in fees),Decimal(0))
                fields.append(dict(field='commission_eur',status='consistent' if abs(number(c['commission'])-amount)<=CENT else 'conflict',value=str(amount),rows=[r['line'] for r in fees]))
                used.update(r['line'] for r in fees)
            # Do not infer zero tax or zero commission from absence of a row.
            if m['operation'] in TRADE:
                if fees and fee_ambiguous(k,val):
                    fields.append(dict(field='gross_cash_eur',status='review_required',
                                       document='execution-level allocation of shared commission required'))
                else:
                    settled_gross=sum((r['cash'] for r in rs+fees),Decimal(0))
                    difference=settled_gross-number(c['gross'])
                    fields.append(dict(field='gross_cash_eur',status='consistent' if abs(difference)<=CENT else 'review_required',
                                       difference=str(difference),document='execution and cash settlement statement'))
            if any(f['status']=='conflict' for f in fields):
                status='conflict'
        for field,doc in [('account_id','account relationship statement'),('deposit_id','custody relationship statement'),('settlement_date','execution statement'),('actual_tax_eur','tax statement or execution statement')]:
            if not any(f['field']==field for f in fields):
                if m.get(field) is None:
                    fields.append(dict(field=field,status='missing',document=doc))
                else:
                    fields.append(dict(field=field,status='unverified_existing',document=doc))
        result.append(dict(movementId=mid,sourceRow=m['source_row'],isin=m['isin_held'],day=m['operation_date'],operation=m['operation'],status=status,match=matched,fields=fields))
    by_isin=collections.defaultdict(list)
    inst={i['id']:i['isin_held'] for i in archive['instruments']}
    for p in archive['positions']:
        if number(p['qty'])!=0:
            by_isin[inst[p['id']]].append(p)
    pos=[]
    future=any(m['operation_date']>positions['day'] for m in movements)
    for isin in sorted(set(positions['rows'])|set(k for k in by_isin if k)):
        current=positions['rows'].get(isin); internal=by_isin.get(isin,[])
        # Preserve both original sides and the statement row. An absent
        # position is not evidence of a zero quantity or a zero cost.
        item=dict(isin=isin,scopeConfirmed=False,certified=False,
            archivePositions=[dict(instrumentId=p['id'],quantity=str(number(p['qty'])),
                                   cost=str(number(p['cost']))) for p in internal],
            statementPosition=None if current is None else dict(
                row=current['line'],quantity=str(current['qty']),cost=str(current['cost'])),
            reviewReasons=[])
        if future:
            item['reviewReasons'].append('archive_contains_operations_after_snapshot')
        if current is None:
            item['reviewReasons'].append('position_absent_from_statement')
        if not internal:
            item['reviewReasons'].append('position_absent_from_archive')
        elif len(internal)>1:
            item['reviewReasons'].append('multiple_archive_positions_for_isin')
        if item['reviewReasons']:
            pos.append(dict(item,status='review_required',costStatus='review_required'));continue
        p=internal[0]
        qty=number(p['qty'])-current['qty']; cost=number(p['cost'])-current['cost']
        if qty!=0:
            item['reviewReasons'].append('quantity_difference')
        if abs(cost)>CENT:
            item['reviewReasons'].append('cost_difference')
        # A cost match is meaningful only on the same quantity; even then
        # statement scope and the accounting/fiscal cost basis are unconfirmed.
        pos.append(dict(item,status='quantity_match' if qty==0 else 'quantity_conflict',
            quantityDifference=str(qty),costDifference=str(cost),
            costStatus='match' if qty==0 and abs(cost)<=CENT else 'review_required'))
    for p in by_isin.get(None,[]):
        pos.append(dict(instrumentId=p['id'],status='missing_isin',costStatus='review_required',
            scopeConfirmed=False,certified=False,archivePositions=[dict(instrumentId=p['id'],
            quantity=str(number(p['qty'])),cost=str(number(p['cost'])))],statementPosition=None,
            reviewReasons=['missing_isin']))
    # A last operation date is NOT an attested workbook snapshot date.
    # An indicative quantity-only bridge identifies later statement trades
    # without changing the source history or certifying the statement scope.
    last_day=max((m['operation_date'] for m in movements),default=None)
    later_groups=[]
    quantity_bridge=[]
    if last_day and statement['start']<=last_day<positions['day'] and not future:
        later=[r for r in statement['rows'] if last_day<r['day']<=positions['day']]
        known_nontrade=set(INCOME)|TAX|{ACCRUED_TAX,'Commissioni','Conferimento con bonifico','Bollo portafoglio titoli*'}
        blockers=[r['line'] for r in later if (r['kind'] in TRADE and
                  (not r['order'] or not r['isin'] or r['qty']<=0 or r['value_date']<r['day'] or r['value_date']>positions['day']
                   or (r['kind']=='Acquisto' and r['cash']>=0) or (r['kind']=='Vendita' and r['cash']<=0)))
                  or (r['kind'] not in TRADE and (r['kind'] not in known_nontrade or r['qty']!=0))]
        for k,rs in groups.items():
            if k[0]>last_day:
                # Later operations require their own documentary review.
                # Preserve reported components, not a calculated cost basis,
                # and never turn a missing commission or withholding into zero.
                dates=sorted({r['value_date'] for r in rs})
                val=dates[0] if len(dates)==1 else None
                reasons=['account_and_deposit_mapping_unconfirmed']
                if not k[1] or k[1] not in inst.values():
                    reasons.append('instrument_identity_unconfirmed')
                if val is None or val<k[0] or val>positions['day']:
                    reasons.append('settlement_unconfirmed')
                principal_valid=not any(r['line'] in duplicate_lines for r in rs) and all(
                    (r['qty']>0 and (r['cash']<0 if k[2]=='Acquisto' else r['cash']>0))
                    if k[2] in TRADE else r['qty']==0 and r['cash']>0 for r in rs)
                if not principal_valid:
                    reasons.append('principal_rows_conflict')
                linked=[r for r in statement['rows'] if val is not None and
                        r['day']==k[0] and r['isin']==k[1] and r['value_date']==val]
                fees=[]
                tax=[]
                if k[2] in TRADE:
                    linked=[r for r in linked if r['order']==k[3]]
                    fees=[r for r in linked if r['kind']=='Commissioni']
                    tax=[r for r in linked if k[2]=='Vendita' and r['kind']=='Rit. etf']
                else:
                    orders={r['order'] for r in rs}
                    if len(orders)==1 and len(by_day[k[:3]])==1:
                        tax_kind={'Cedola':'Rit.cedola obb.','Dividendo':'Ritenuta dividendi italia'}[k[2]]
                        tax=[r for r in linked if r['order'] in orders and r['kind']==tax_kind]
                fee_ok=bool(fees) and not fee_ambiguous(k,val) and all(
                    r['line'] not in duplicate_lines and r['qty']==0 and r['cash']<0 for r in fees)
                tax_ok=bool(tax) and all(r['line'] not in duplicate_lines and
                    r['qty']==0 and r['cash']<0 for r in tax)
                if k[2] in TRADE:
                    reasons.append('execution_price_accrual_and_cost_basis_unconfirmed')
                    if not fee_ok:
                        reasons.append('commission_not_documented' if not fees else 'commission_conflict')
                if not tax_ok:
                    reasons.append('withholding_not_documented' if not tax else 'withholding_conflict')
                later_groups.append(dict(day=k[0],isin=k[1],operation=k[2],
                    statementRows=[r['line'] for r in rs],status='after_last_imported_movement',
                    settlementDates=dates,quantity=str(sum((r['qty'] for r in rs),Decimal(0))) if principal_valid else None,
                    principalCash=str(sum((r['cash'] for r in rs),Decimal(0))) if principal_valid else None,
                    commissionRows=[r['line'] for r in fees],
                    documentedCommission=str(-sum((r['cash'] for r in fees),Decimal(0))) if fee_ok else None,
                    taxRows=[r['line'] for r in tax],
                    documentedTax=str(-sum((r['cash'] for r in tax),Decimal(0))) if tax_ok else None,
                    reviewReasons=reasons,certified=False,productionReady=False))
        # Repeated identical rows cannot be assumed to be distinct fills.
        seen=set()
        for r in later:
            if r['kind'] not in TRADE:
                continue
            signature=tuple(r[k] for k in ('day','value_date','kind','isin','qty','cash','order','protocol'))
            if signature in seen:
                blockers.append(r['line'])
            seen.add(signature)
        deltas=collections.defaultdict(Decimal)
        for r in later:
            if r['kind'] in TRADE:
                deltas[r['isin']]+=r['qty']*(1 if r['kind']=='Acquisto' else -1)
        for isin in sorted(set(positions['rows'])|set(k for k in by_isin if k)|set(deltas)):
            internal=by_isin.get(isin,[])
            current=positions['rows'].get(isin)
            if blockers or by_isin.get(None) or len(internal)>1 or isin not in set(inst.values()):
                quantity_bridge.append(dict(isin=isin,status='review_required'));continue
            base=number(internal[0]['qty']) if internal else Decimal(0)
            target=current['qty'] if current else Decimal(0)
            delta=deltas[isin]
            diff=base+delta-target
            quantity_bridge.append(dict(isin=isin,status='indicative_match' if diff==0 else 'indicative_conflict',
                 importedQuantity=str(base),laterTradeDelta=str(delta),statementQuantity=str(target),difference=str(diff)))
    else:
        blockers=[]
    # Cash-only entries are not security movements. They are reviewable
    # candidates for a separate account ledger, never blindly inserted.
    cash_evidence=[]
    for r in statement['rows']:
        cash_op={'Conferimento con bonifico':'Versamento','Bollo portafoglio titoli*':'Imposta di bollo'}.get(r['kind'])
        if r['isin'] or not cash_op:
            continue
        if cash_op=='Versamento' and r['cash']<=0 or cash_op=='Imposta di bollo' and r['cash']>=0:
            raise ValueError('CASH_SIGN')
        existing=[m['id'] for m in movements if m.get('instrument_id') is None and m['isin_held'] is None and m['operation']==cash_op and m['operation_date']==r['day'] and m.get('amount_eur') is not None and number(m['amount_eur'])==abs(r['cash'])]
        cash_evidence.append(dict(statementRow=r['line'],operation=cash_op,operationDate=r['day'],settlementDate=r['value_date'],amount=str(abs(r['cash'])),existingMovementIds=existing,status='review_existing' if existing else 'candidate_only'))
    # Credits of withholding on accrued interest may occur independently
    # of the purchase or coupon. A reused reference alone cannot establish
    # their economic allocation. Preserve sign, date and document row.
    accrued_tax=[]
    protocol_counts=collections.Counter(r['protocol'] for r in statement['rows'] if r['kind']==ACCRUED_TAX and r['protocol'])
    for r in statement['rows']:
        if r['kind']!=ACCRUED_TAX:
            continue
        if not r['isin'] or r['qty']!=0 or r['cash']==0:
            raise ValueError('ACCRUED_TAX_SCOPE')
        related=[x for x in statement['rows'] if r['order'] and x['order']==r['order'] and x['isin']==r['isin'] and x['kind'] in OPS]
        same_reference=[x['line'] for x in related]
        exact=[x['line'] for x in related if x['day']==r['day'] and x['value_date']==r['value_date']]
        candidates=[m['movementId'] for m in result if m['status']=='candidate' and m['match'] and
                    set(m['match']['statementRows']) & set(exact)]
        flags=[]
        if r['line'] in duplicate_lines:
            flags.append('duplicate_statement_row')
        if not r['protocol']:
            flags.append('missing_protocol')
        elif protocol_counts[r['protocol']]>1:
            flags.append('repeated_adjustment_protocol')
        cash_day=max(r['day'],r['value_date'])
        if cash_day>positions['day']:
            flags.append('pending_settlement')
        accrued_tax.append(dict(statementRow=r['line'],isin=r['isin'],operationDate=r['day'],settlementDate=r['value_date'],
            cashDate=cash_day,cashAmount=str(r['cash']),signedTaxAmount=str(-r['cash']),relatedReferenceRows=same_reference,
            sameSettlementReferenceRows=exact,candidateMovementIds=candidates,flags=flags,
            status='review_required',document='accrued interest tax adjustment statement; confirm economic and cash allocation'))
    # This is a subtotal of documented rows, not a balance, performance
    # adjustment or authority to post. Do not aggregate conflicting exports.
    accrued_blockers=[r['statementRow'] for r in accrued_tax if r['flags']]
    accrued_amounts=[number(r['cashAmount']) for r in accrued_tax]
    accrued_summary=dict(rowCount=len(accrued_tax),asOf=positions['day'],blockerRows=accrued_blockers,
        creditTotal=None if accrued_blockers else str(sum((v for v in accrued_amounts if v>0),Decimal(0))),
        debitTotal=None if accrued_blockers else str(-sum((v for v in accrued_amounts if v<0),Decimal(0))),
        netCash=None if accrued_blockers else str(sum(accrued_amounts,Decimal(0))),
        allocationConfirmed=False,certified=False,productionReady=False)
    return dict(status='review_required',productionReady=False,certified=False,
        cashEvidence=cash_evidence,accruedTaxEvidence=accrued_tax,accruedTaxSummary=accrued_summary,duplicateStatementRows=sorted(duplicate_lines),
        statementCashSummary=statement_cash_summary(statement,positions['day'],duplicate_lines),
        statementValuationEvidence=statement_valuation_evidence(archive,positions),
        laterStatementOperations=later_groups,quantityBridge=dict(lastImportedMovement=last_day,scopeConfirmed=False,certified=False,blockerRows=sorted(set(blockers)),positions=quantity_bridge),
        scope=dict(start=statement['start'],end=statement['end'],statementSha256=statement['sha256'],positionsSha256=positions['sha256'],
                   positionsComparison='portfolio_aggregate_vs_single_statement_scope_unconfirmed',statementSheet=statement.get('sheet'),positionsSheet=positions.get('sheet')),
        counts=dict(movements=len(result),statementRows=len(statement['rows']),positions=len(pos),cashEvidence=len(cash_evidence),accruedTaxEvidence=len(accrued_tax),laterStatementOperations=len(later_groups),quantityBridgeStatuses=dict(collections.Counter(r['status'] for r in quantity_bridge)),movementStatuses=dict(collections.Counter(r['status'] for r in result)),positionStatuses=dict(collections.Counter(r['status'] for r in pos))),
        movements=result,positions=pos,unlinkedStatementRows=[dict(line=r['line'],kind=r['kind'],day=r['day'],settlementDate=r['value_date'],cashAmount=str(r['cash']),isin=r['isin']) for r in statement['rows'] if r['line'] not in used],
        independentEvidenceRequired=['account/deposit mappings','opening and closing cash balances','tax loss certificates','accrued interest tax adjustments if present','historical statements outside coverage','review of all ambiguous matches and cost differences'])

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive',type=Path);parser.add_argument('movements',type=Path)
    parser.add_argument('positions',type=Path);parser.add_argument('report',type=Path)
    args=parser.parse_args()
    try:
        if os.environ.get('RENDER') or os.environ.get('GITHUB_ACTIONS'):
            raise ValueError('LOCAL_ONLY')
        inputs=[p.resolve(strict=True) for p in (args.archive,args.movements,args.positions)]
        report=args.report.parent.resolve(strict=True)/args.report.name
        if any(ROOT in p.parents for p in inputs+[report]) or len(set(inputs+[report]))!=4:
            raise ValueError('PRIVATE_DISTINCT_PATHS_REQUIRED')
        if report.exists() or report.is_symlink():
            raise ValueError('REPORT_EXISTS')
        if not all(p.is_file() for p in inputs):
            raise ValueError('INPUT_REQUIRED')
        r=reconcile(archive_replay(inputs[0]),load_movements(inputs[1]),load_positions(inputs[2]))
        fd=os.open(report,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w',encoding='utf-8') as f:
            json.dump(r,f,ensure_ascii=False,indent=2)
        print(json.dumps({'status':r['status'],'counts':r['counts'],'productionReady':False}))
    except Exception as e:
        print('Riconciliazione non riuscita: '+(str(e) if isinstance(e,ValueError) and re.fullmatch(r'[A-Z_]+',str(e)) else type(e).__name__),file=sys.stderr)
        return 1
    return 0

if __name__=='__main__':
    sys.exit(main())
