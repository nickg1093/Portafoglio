import sys
import tempfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from reconcile_broker import load_movements,load_positions,reconcile
from prepare_reconciliation import draft
from decimal import Decimal
import csv
import zipfile
from xml.etree import ElementTree as ET
from import_excel import NS,REL

with tempfile.TemporaryDirectory() as d:
    p=Path(d)/'mov.csv'; q=Path(d)/'pos.csv'
    p.write_text("""Conto : synthetic;;;;;;;;;;;
Dal : 01-01-2024;;;;;;;;;;;
al : 31-12-2024;;;;;;;;;;;
Data operazione;Data valuta;Tipo operazione;Ticker;Isin;Protocollo;Descrizione;Quantità;Importo euro;Importo Divisa;Divisa;Riferimento ordine
02-01-2024;04-01-2024;Acquisto;TEST;XX0000000001;;Synthetic;2;-20;0;EUR;A
02-01-2024;04-01-2024;Acquisto;TEST;XX0000000001;;Synthetic;3;-30;0;EUR;A
02-01-2024;04-01-2024;Commissioni;TEST;XX0000000001;;Synthetic;0;-1;0;EUR;A
03-02-2024;05-02-2024;Vendita;TEST;XX0000000001;;Synthetic;1;12;0;EUR;B
03-02-2024;05-02-2024;Rit. etf;TEST;XX0000000001;;Synthetic;0;-0,50;0;EUR;B
05-02-2024;05-02-2024;Conferimento con bonifico;;;S1;;0;100;0;EUR;
""",encoding='utf-8')
    q.write_text("""Conto : synthetic;;;;;;;;;;;;;;
Data estrazione : 2024/12/31 12:00:00;;;;;;;;;;;;;;
Strumento;Ticker;Isin;Prezzo;Trend %;Quantita;Valore di carico;Valore attuale;Gain/Loss €;Gain/Loss %;Gain/Loss € Intraday;Prezzo medio;Bid;Ask;Divisa
Synthetic;TEST;XX0000000001;12;0;4;40;48;8;20;0;10;0;0;EUR
""",encoding='utf-8')
    s=load_movements(p); h=load_positions(q)
    def xlsx(source,dest,number_cell=None,formula_cell=None):
        wb=ET.Element(NS+'workbook')
        sh=ET.SubElement(wb,NS+'sheets')
        ET.SubElement(sh,NS+'sheet',{'name':'Evidence','sheetId':'1',REL+'id':'rId1'})
        rels=ET.Element('Relationships')
        ET.SubElement(rels,'Relationship',{'Id':'rId1','Target':'worksheets/sheet1.xml'})
        ws=ET.Element(NS+'worksheet'); sd=ET.SubElement(ws,NS+'sheetData')
        with source.open(encoding='utf-8') as f:
            for n,vals in enumerate(csv.reader(f,delimiter=';'),1):
                row=ET.SubElement(sd,NS+'row',{'r':str(n)})
                for i,v in enumerate(vals):
                    if v=='':
                        continue
                    ref=chr(65+i)+str(n)
                    c=ET.SubElement(row,NS+'c',{'r':ref})
                    if ref==number_cell:
                        ET.SubElement(c,NS+'v').text=v.replace(',','.')
                    else:
                        c.set('t','inlineStr')
                        ET.SubElement(ET.SubElement(c,NS+'is'),NS+'t').text=v
                    if ref==formula_cell:
                        ET.SubElement(c,NS+'f').text='1'
        with zipfile.ZipFile(dest,'w') as z:
            for name,obj in [('xl/workbook.xml',wb),('xl/_rels/workbook.xml.rels',rels),('xl/worksheets/sheet1.xml',ws)]:
                z.writestr(name,ET.tostring(obj))
    xp,xq=Path(d)/'mov.xlsx',Path(d)/'pos.xlsx'
    xlsx(p,xp,number_cell='I9')
    xlsx(q,xq,number_cell='G4')
    xs,xh=load_movements(xp),load_positions(xq)
    assert xs['rows']==s['rows'] and xh['rows']==h['rows']
    assert xs['sheet']==xh['sheet']=='Evidence' and xs['sha256']!=s['sha256']
    invalid=Path(d)/'formula.xlsx'
    xlsx(p,invalid,formula_cell='I5')
    try:
        load_movements(invalid)
        raise AssertionError('formula accepted')
    except ValueError as e:
        assert str(e)=='XLSX_FORMULA_OR_REFERENCE'
    def m(id,op,day,qty):
        return dict(id=id,source_row=id+5,isin_held='XX0000000001',operation=op,operation_date=day,quantity=qty,settlement_date=None,account_id=None,actual_tax_eur=None)
    def c(id,ctv,fee):
        return dict(movementId=id,ctv=ctv,commission=fee,gross=ctv)
    a=dict(movements=[m(1,'Acquisto','2024-01-02','5'),m(2,'Vendita','2024-02-03','1'),m(3,'Acquisto','2023-01-01','1')],calculations=[c(1,'50','1'),c(2,'12','0'),c(3,'10','0')],instruments=[dict(id=1,isin_held='XX0000000001')],positions=[dict(id=1,qty='4',cost='40')])
    r=reconcile(a,s,h)
    assert r['counts']['movementStatuses']=={'candidate':2,'outside_statement':1}
    # A reported mark is not necessarily raw quoted price times quantity.
    # Preserve the three independently labelled totals, without inferring cash.
    qv=Path(d)/'valuation.csv'
    qv.write_text(q.read_text(encoding='utf-8').replace('Strumento;Ticker;', 'Valore portafoglio : 50,75€;;;;;;;;;;;;;;\nStrumento;Ticker;').replace(
        'Synthetic;TEST;XX0000000001;12;0;4;40;48;', 'Synthetic;TEST;XX0000000001;12;0;4;40;50;')
        +';;;;;;40;50;;;;;;;\n',encoding='utf-8')
    v=load_positions(qv)
    valarchive={**a,'instruments':[dict(id=1,isin_held='XX0000000001',quotation='Unità')]}
    ev=reconcile(valarchive,s,v)['statementValuationEvidence']
    assert ev['positions'][0]['quoteArithmeticValue']=='48'
    assert ev['positions'][0]['reportedValue']=='50'
    assert ev['positions'][0]['difference']=='2'
    assert ev['positions'][0]['status']=='review_required'
    assert ev['rowTotal']=='50' and ev['headerTotal']=='50.75'
    assert ev['rowTotalMinusFooter']=='0' and ev['headerMinusFooter']=='0.75'
    assert ev['liquidityInferred'] is False and ev['valuationBasisConfirmed'] is False
    assert ev['productionReady'] is False and ev['certified'] is False
    clean=reconcile(valarchive,s,h)['statementValuationEvidence']
    assert clean['positions'][0]['status']=='arithmetic_match'
    assert clean['headerMinusFooter'] is None
    assert clean['valuationBasisConfirmed'] is False
    bond={**valarchive,'instruments':[dict(id=1,isin_held='XX0000000001',quotation='% nominale')]}
    bondpos={**h,'rows':{'XX0000000001':{**h['rows']['XX0000000001'],'qty':Decimal('1000'),'price':Decimal('101.15'),'value':Decimal('1025.31')}}}
    bondresult=reconcile(bond,s,bondpos)['statementValuationEvidence']['positions'][0]
    assert bondresult['quoteArithmeticValue']=='1011.50' and bondresult['difference']=='13.81'
    assert reconcile(a,s,h)['statementValuationEvidence']['positions'][0]['quoteArithmeticValue'] is None
    ambiguous=reconcile(valarchive,s,{**v,'footerTotals':v['footerTotals']*2})['statementValuationEvidence']
    assert ambiguous['footerAmbiguous'] is True and ambiguous['headerMinusFooter'] is None

    a['movements'][1]['actual_tax_eur']='0.5'
    existing=reconcile(a,xs,xh)
    assert any(f['field']=='actual_tax_eur' and f['status']=='consistent' for f in existing['movements'][1]['fields'])
    a['movements'][1]['actual_tax_eur']=None
    assert r['movements'][0]['match']['statementRows']==[5,6]
    template={'rows':[dict(movementId=i,revision='synthetic',settlementDate=None,actualTax=None) for i in (1,2,3)]}
    candidates=draft(r,template)
    assert len(candidates)==2 and candidates[1]['proposedFields']['actualTax']=='0.50'
    assert template['rows'][1]['actualTax'] is None
    # A unique amount match is not proof of settlement at the cutoff.
    for value_date,expected in [('2024-01-01','conflict'),('2025-01-02','review_required')]:
        dated={**s,'rows':[{**row,'value_date':value_date} if row['order']=='A' else row for row in s['rows']]}
        invalid_date=reconcile(a,dated,h)
        item=invalid_date['movements'][0]
        assert item['status']==expected
        assert item['match']['settlementDate']==value_date
        assert any(f['field']=='settlement_date' and f['status']==expected for f in item['fields'])
        assert not any(x['movementId']==1 for x in draft(invalid_date,template))
    # Pending sales cannot provide enrichment tax proposals either.
    dated_sale={**s,'rows':[{**row,'value_date':'2025-01-02'} if row['order']=='B' else row for row in s['rows']]}
    pending_sale=reconcile(a,dated_sale,h)
    assert pending_sale['movements'][1]['status']=='review_required'
    assert not any(x['movementId']==2 for x in draft(pending_sale,template))

    assert r['scope']['positionsComparison'].endswith('unconfirmed')
    # Bond settlement includes accrued interest; the fee-linked gross can
    # match even when the principal CTV differs from the bank row.
    b={**a,'calculations':[dict(movementId=1,ctv='48',commission='1',gross='-51'),*a['calculations'][1:]]}
    rb=reconcile(b,s,h)
    assert rb['movements'][0]['match']['basis']=='gross_with_linked_fees'
    assert any(f['field']=='gross_cash_eur' and f['status']=='consistent' for f in rb['movements'][0]['fields'])
    assert any(x['field']=='actual_tax_eur' and x['value']=='0.50' for x in r['movements'][1]['fields'])
    assert any(x['field']=='actual_tax_eur' and x['status']=='missing' for x in r['movements'][0]['fields'])
    assert r['positions'][0]['status']=='quantity_match'
    position=r['positions'][0]
    assert position['archivePositions']==[dict(instrumentId=1,quantity='4',cost='40')]
    assert position['statementPosition']['quantity']=='4' and position['statementPosition']['cost']=='40'
    assert position['statementPosition']['row']>0
    assert position['costStatus']=='match' and position['scopeConfirmed'] is False
    isin='XX0000000001'
    def position_variant(**changes):
        return {**h,'rows':{isin:{**h['rows'][isin],**changes}}}
    different_qty=reconcile(a,s,position_variant(qty=Decimal('5')))['positions'][0]
    assert different_qty['quantityDifference']=='-1'
    assert different_qty['costDifference']=='0'
    assert different_qty['costStatus']=='review_required'
    assert different_qty['reviewReasons']==['quantity_difference']
    different_cost=reconcile(a,s,position_variant(cost=Decimal('40.45')))['positions'][0]
    assert different_cost['costDifference']=='-0.45' and different_cost['costStatus']=='review_required'
    assert different_cost['reviewReasons']==['cost_difference']
    missing_statement=reconcile(a,s,{**h,'rows':{}})['positions'][0]
    assert missing_statement['statementPosition'] is None
    assert missing_statement['reviewReasons']==['position_absent_from_statement']
    assert 'costDifference' not in missing_statement
    missing_archive=reconcile({**a,'positions':[]},s,h)['positions'][0]
    assert missing_archive['archivePositions']==[]
    assert missing_archive['reviewReasons']==['position_absent_from_archive']
    assert 'quantityDifference' not in missing_archive

    assert len(r['cashEvidence'])==1 and r['cashEvidence'][0]['operation']=='Versamento' and r['cashEvidence'][0]['status']=='candidate_only'
    cash=r['statementCashSummary']
    assert cash['documentTotal']==dict(rowCount=6,creditTotal='112',debitTotal='51.50',netCash='60.50')
    assert cash['settled']==cash['documentTotal'] and cash['pending']['rowCount']==0
    assert cash['openingBalance'] is None and cash['closingBalance'] is None
    assert cash['coverageConfirmed'] is False and cash['certified'] is False
    assert sum(Decimal(k['netCash']) for k in cash['byKind'])==Decimal(cash['documentTotal']['netCash'])
    assert any(x['cashAmount']=='100' for x in r['unlinkedStatementRows'])
    future_cash={**s['rows'][-1],'line':500,'value_date':'2025-01-02'}
    cash_pending=reconcile(a,{**s,'rows':[*s['rows'][:-1],future_cash]},h)['statementCashSummary']
    assert cash_pending['pendingRows']==[500]
    assert cash_pending['settled']['netCash']=='-39.50'
    assert cash_pending['pending']['netCash']=='100'
    assert cash_pending['documentTotal']['netCash']=='60.50'
    cash_duplicate=reconcile(a,{**s,'rows':[*s['rows'],{**s['rows'][-1],'line':501}]},h)['statementCashSummary']
    assert cash_duplicate['documentTotal']['netCash'] is None
    assert cash_duplicate['settled']['netCash'] is None
    assert cash_duplicate['duplicateRows']==[10,501]
    assert next(k for k in cash_duplicate['byKind'] if k['kind']=='Conferimento con bonifico')['netCash'] is None
    assert not r['productionReady'] and not r['certified']
    a['movements'].append(m(4,'Acquisto','2024-01-02','5'));a['calculations'].append(c(4,'50','1'))
    r=reconcile(a,s,h)
    assert r['counts']['movementStatuses']['ambiguous']==2
    template['rows'].append(dict(movementId=4,revision='synthetic',settlementDate=None,actualTax=None))
    assert [x['movementId'] for x in draft(r,template)]==[2]
    # Synthetic income order references reused on another date, plus a
    # separate accrued-interest withholding credit. Never net the latter
    # into the coupon withholding or infer it from the reused reference.
    r0=s['rows'][0]
    inc=lambda line,day,kind,cash,order,protocol: {**r0,'line':line,'day':day,'value_date':day,'kind':kind,'qty':Decimal(0),'cash':Decimal(cash),'order':order,'protocol':protocol}
    income_statement={**s,'rows':[inc(100,'2024-06-01','Cedola obb.','20','R','P1'),inc(101,'2024-06-01','Rit.cedola obb.','-2.5','R','P2'),inc(102,'2024-07-01','Rit.ratei pass.obb.','1.25','R','P3'),inc(103,'2024-12-01','Cedola obb.','20','R','P4'),inc(104,'2024-12-01','Rit.cedola obb.','-3','WRONG','P5')]}
    income_archive={**a,'movements':[m(10,'Cedola','2024-06-01',None),m(11,'Cedola','2024-12-01',None)],'calculations':[c(10,'20','0'),c(11,'20','0')]}
    rr=reconcile(income_archive,income_statement,h)
    assert any(f['field']=='actual_tax_eur' and f['value']=='2.5' for f in rr['movements'][0]['fields'])
    assert any(f['field']=='actual_tax_eur' and f['status']=='missing' for f in rr['movements'][1]['fields'])
    assert rr['counts']['accruedTaxEvidence']==1
    assert rr['accruedTaxEvidence'][0]['signedTaxAmount']=='-1.25'
    assert rr['accruedTaxEvidence'][0]['relatedReferenceRows']==[100,103]
    # Accrued-tax credits and debits retain independent signs and dates.
    assert rr['accruedTaxEvidence'][0]['sameSettlementReferenceRows']==[]
    assert rr['accruedTaxEvidence'][0]['candidateMovementIds']==[]
    assert rr['accruedTaxSummary']['netCash']=='1.25'
    assert rr['accruedTaxSummary']['allocationConfirmed'] is False
    debit=inc(105,'2024-06-01','Rit.ratei pass.obb.','-0.50','R','P6')
    combined={**income_statement,'rows':[*income_statement['rows'],debit]}
    signed=reconcile(income_archive,combined,h)
    assert signed['accruedTaxSummary']['creditTotal']=='1.25'
    assert signed['accruedTaxSummary']['debitTotal']=='0.50'
    assert signed['accruedTaxSummary']['netCash']=='0.75'
    assert signed['accruedTaxEvidence'][1]['signedTaxAmount']=='0.50'
    assert signed['accruedTaxEvidence'][1]['sameSettlementReferenceRows']==[100]
    assert signed['accruedTaxEvidence'][1]['candidateMovementIds']==[10]
    assert any(f['field']=='actual_tax_eur' and f['value']=='2.5' for f in signed['movements'][0]['fields'])
    repeat=reconcile(income_archive,{**combined,'rows':[*combined['rows'],{**debit,'line':106}]},h)
    assert repeat['accruedTaxSummary']['netCash'] is None
    assert repeat['accruedTaxSummary']['blockerRows']==[105,106]
    assert 'duplicate_statement_row' in repeat['accruedTaxEvidence'][1]['flags']
    pending_tax=reconcile(income_archive,{**combined,'rows':[*income_statement['rows'],{**debit,'value_date':'2025-01-02','protocol':''}]},h)
    assert pending_tax['accruedTaxSummary']['netCash'] is None
    assert pending_tax['accruedTaxEvidence'][1]['flags']==['missing_protocol','pending_settlement']
    assert pending_tax['accruedTaxEvidence'][1]['cashDate']=='2025-01-02'
    # The last imported operation precedes a later trade in the statement.
    # A quantity-only bridge can match without altering the input or
    # declaring the cutoff, relationship scope or cost basis reconciled.
    later={**r0,'line':200,'day':'2024-12-15','value_date':'2024-12-17','kind':'Acquisto','qty':Decimal(2),'cash':Decimal('-24'),'order':'LATER'}
    ss={**s,'rows':[*s['rows'],later]}
    hh={**h,'rows':{k:{**v,'qty':v['qty']+2} for k,v in h['rows'].items()}}
    roll_archive={**b,'movements':b['movements'][:3]}
    roll=reconcile(roll_archive,ss,hh)
    assert roll['quantityBridge']['scopeConfirmed'] is False
    assert roll['quantityBridge']['positions'][0]['status']=='indicative_match'
    assert roll['quantityBridge']['positions'][0]['difference']=='0'
    assert roll['positions'][0]['status']=='quantity_conflict'
    assert roll['laterStatementOperations'][0]['statementRows']==[200]
    group=roll['laterStatementOperations'][0]
    assert group['settlementDates']==['2024-12-17']
    assert group['quantity']=='2' and group['principalCash']=='-24'
    assert group['documentedCommission'] is None and group['documentedTax'] is None
    assert group['certified'] is False and group['productionReady'] is False
    later_fee={**later,'line':202,'kind':'Commissioni','qty':Decimal(0),'cash':Decimal('-1')}
    with_fee=reconcile(roll_archive,{**ss,'rows':[*ss['rows'],later_fee]},hh)['laterStatementOperations'][0]
    assert with_fee['commissionRows']==[202] and with_fee['documentedCommission']=='1'
    with_duplicate_fee=reconcile(roll_archive,{**ss,'rows':[*ss['rows'],later_fee,{**later_fee,'line':203}]},hh)['laterStatementOperations'][0]
    assert with_duplicate_fee['documentedCommission'] is None
    assert 'commission_conflict' in with_duplicate_fee['reviewReasons']

    assert b['positions'][0]['qty']=='4'
    duplicate=reconcile(roll_archive,{**ss,'rows':[*ss['rows'],{**later,'line':201}]},hh)
    assert duplicate['quantityBridge']['blockerRows']==[201]
    assert duplicate['laterStatementOperations'][0]['principalCash'] is None
    assert 'principal_rows_conflict' in duplicate['laterStatementOperations'][0]['reviewReasons']

    assert duplicate['quantityBridge']['positions'][0]['status']=='review_required'
    pending=reconcile(roll_archive,{**ss,'rows':[*s['rows'],{**later,'value_date':'2025-01-02'}]},hh)
    assert pending['quantityBridge']['positions'][0]['status']=='review_required'
    backwards=reconcile(roll_archive,{**ss,'rows':[*s['rows'],{**later,'value_date':'2024-12-14'}]},hh)
    assert backwards['quantityBridge']['blockerRows']==[200]
    assert backwards['quantityBridge']['positions'][0]['status']=='review_required'

    assert 102 in [r['line'] for r in rr['unlinkedStatementRows']]
    # Workbook date equals a distinct settlement date, not the bank's
    # operation date. Keep the candidate and original date, but do not
    # issue enrichment suggestions until chronology has been reviewed.
    coupon=inc(300,'2024-06-07','Cedola obb.','20','','P20')
    coupon['value_date']='2024-06-10'
    withholding=inc(301,'2024-06-07','Rit.cedola obb.','-2.5','','P21')
    withholding['value_date']='2024-06-10'
    archive={**a,'movements':[m(10,'Cedola','2024-06-10',None)],'calculations':[c(10,'20','0')]}
    ss={**s,'rows':[coupon,withholding]}
    value_match=reconcile(archive,ss,h)
    item=value_match['movements'][0]
    assert item['status']=='candidate' and item['match']['dateBasis']=='settlement_date'
    assert item['match']['statementOperationDate']=='2024-06-07'
    assert any(f['field']=='operation_date' and f['status']=='review_required' for f in item['fields'])
    assert any(f['field']=='actual_tax_eur' and f['value']=='2.5' for f in item['fields'])
    assert not draft(value_match,{'rows':[dict(movementId=10,revision='synthetic',settlementDate=None,actualTax=None)]})
    assert archive['movements'][0]['operation_date']=='2024-06-10'
    other=inc(302,'2024-06-10','Cedola obb.','20','','P22')
    assert reconcile(archive,{**ss,'rows':[*ss['rows'],other]},h)['movements'][0]['status']=='ambiguous'
    # Identical historical fills cannot manufacture a valid quantity or cash
    # match, and duplicate withholding must not become a proposed tax amount.
    fill={**s['rows'][0],'line':400}
    fill_duplicate={**fill,'line':401}
    duplicate_archive={**a,'movements':[m(10,'Acquisto','2024-01-02','4')],
        'calculations':[c(10,'40','0')]}
    duplicates=reconcile(duplicate_archive,{**s,'rows':[fill,fill_duplicate]},h)
    assert duplicates['duplicateStatementRows']==[400,401]
    assert duplicates['movements'][0]['status']=='conflict'
    assert any(f['field']=='statement_rows' and f['status']=='conflict' for f in duplicates['movements'][0]['fields'])
    duplicate_template={'rows':[dict(movementId=10,revision='synthetic',settlementDate=None,actualTax=None)]}
    assert not draft(duplicates,duplicate_template)
    coupon=inc(410,'2024-06-01','Cedola obb.','20','R','P10')
    tax=inc(411,'2024-06-01','Rit.cedola obb.','-2.5','R','P11')
    duplicate_income={**income_archive,'movements':income_archive['movements'][:1],'calculations':income_archive['calculations'][:1]}
    duplicate_tax=reconcile(duplicate_income,{**s,'rows':[coupon,tax,{**tax,'line':412}]},h)
    assert duplicate_tax['duplicateStatementRows']==[411,412]
    assert duplicate_tax['movements'][0]['status']=='conflict'
    tax_fields=[f for f in duplicate_tax['movements'][0]['fields'] if f['field']=='actual_tax_eur']
    assert len(tax_fields)==1 and tax_fields[0]['status']=='conflict' and 'value' not in tax_fields[0]
    assert not draft(duplicate_tax,duplicate_template)
    fee={**s['rows'][2],'line':420}
    duplicate_fee=reconcile({**b,'movements':b['movements'][:1],'calculations':[dict(movementId=1,ctv='50',commission='1',gross='-51')]},
        {**s,'rows':[*s['rows'][:2],fee,{**fee,'line':421}]},h)
    assert duplicate_fee['movements'][0]['status']=='conflict'
    assert any(f['field']=='commission_eur' and f['status']=='conflict' and 'value' not in f for f in duplicate_fee['movements'][0]['fields'])
    # A single commission cannot support two trade groups even if each
    # individual quantity and principal matches. The opposite trade may
    # also be absent from the imported history.
    buy={**s['rows'][0],'line':430,'qty':Decimal(2),'cash':Decimal('-20'),'order':'SHARED'}
    sell={**buy,'line':431,'kind':'Vendita','qty':Decimal(1),'cash':Decimal('12')}
    shared_fee={**buy,'line':432,'kind':'Commissioni','qty':Decimal(0),'cash':Decimal('-1')}
    shared_statement={**s,'rows':[buy,sell,shared_fee]}
    shared_archive={**a,'movements':[m(10,'Acquisto','2024-01-02','2'),m(11,'Vendita','2024-01-02','1')],
        'calculations':[dict(movementId=10,ctv='20',commission='1',gross='-21'),
                        dict(movementId=11,ctv='12',commission='1',gross='11')]}
    shared=reconcile(shared_archive,shared_statement,h)
    assert [r['status'] for r in shared['movements']]==['conflict','conflict']
    for item in shared['movements']:
        fields={f['field']:f for f in item['fields']}
        assert fields['commission_eur']['status']=='conflict'
        assert fields['commission_eur']['rows']==[432]
        assert 'value' not in fields['commission_eur']
        assert 'difference' not in fields['gross_cash_eur']
    assert 432 in [r['line'] for r in shared['unlinkedStatementRows']]
    assert not draft(shared,{'rows':[dict(movementId=i,revision='synthetic',settlementDate=None,actualTax=None) for i in (10,11)]})
    incomplete=reconcile({**shared_archive,'movements':shared_archive['movements'][:1],
        'calculations':shared_archive['calculations'][:1]},shared_statement,h)
    assert incomplete['movements'][0]['status']=='conflict'
    distinct=reconcile(shared_archive,{**shared_statement,'rows':[buy,{**sell,'order':'OTHER'},shared_fee]},h)
    assert distinct['movements'][0]['status']=='candidate'
    assert any(f['field']=='commission_eur' and f['status']=='consistent' for f in distinct['movements'][0]['fields'])
    try:
        reconcile(a,s,{**h,'account':'other'})
        raise AssertionError('different account accepted')
    except ValueError as e:
        assert str(e)=='ACCOUNT_MISMATCH'
print('Broker reconciliation synthetic fixture passed.')
