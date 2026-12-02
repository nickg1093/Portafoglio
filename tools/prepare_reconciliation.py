"""Generate one private, read-only reconciliation dossier from the migrated archive.

No evidence is certified and no database or workbook is changed. The broker
export is a cross-check; the complete Excel-derived history is retained.
"""
import argparse
import collections
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from prepare_migration import digest
from reconcile_broker import ROOT, archive_replay, load_movements, load_positions, reconcile

def private_file(p):
    p=Path(p).resolve(strict=True)
    if not p.is_file() or ROOT in p.parents:
        raise ValueError('PRIVATE_INPUT_REQUIRED')
    return p

def write_json(p,value):
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    with os.fdopen(fd,'w',encoding='utf-8') as f:
        json.dump(value,f,ensure_ascii=False,indent=2)

def draft(report, template):
    """Populate only unique, document-backed suggestions; retain all blockers."""
    byid={m['movementId']:m for m in report['movements']}
    if len(byid)!=len(report['movements']) or set(byid)!=set(r['movementId'] for r in template['rows']):
        raise ValueError('REPORT_TEMPLATE_SCOPE')
    suggestions=[]
    for row in template['rows']:
        m=byid[row['movementId']]
        if m['status']!='candidate' or not m['match']:
            continue
        # Do not prefill enrichment for rows where Excel used value-date:
        # operation-date chronology and fiscal attribution must be reviewed.
        if m['match'].get('dateBasis')=='settlement_date':
            continue
        proposals={}
        for f in m['fields']:
            name={'settlement_date':'settlementDate','actual_tax_eur':'actualTax'}.get(f['field'])
            if name and f['status']=='documented_candidate' and row[name] is None:
                proposals[name]=f['value']
        if proposals:
            # Do not set source, actor, reason or approval: an explicit
            # operator review must identify the relationship and documents.
            suggestions.append(dict(movementId=row['movementId'],revision=row['revision'],
                sourceRow=m['sourceRow'],statementRows=m['match']['statementRows'],
                taxRows=[n for f in m['fields'] if f['field']=='actual_tax_eur' for n in f.get('rows',[])],
                proposedFields=proposals,status='review_required'))
    return suggestions

def run(archive, movements, positions, destination):
    if os.environ.get('RENDER') or os.environ.get('GITHUB_ACTIONS'):
        raise ValueError('LOCAL_ONLY')
    a,m,p=map(private_file,(archive,movements,positions))
    active=os.environ.get('PORTAFOGLIO_DB')
    if a.stat().st_nlink!=1 or active and Path(active).exists() and os.path.samefile(a,active):
        raise ValueError('LIVE_ARCHIVE_FORBIDDEN')
    if len({a,m,p})!=3 or any(Path(str(a)+s).exists() for s in ('-wal','-shm','-journal')):
        raise ValueError('CLOSED_INDEPENDENT_ARCHIVE_REQUIRED')
    dst=Path(destination).absolute()
    dst=dst.parent.resolve(strict=True)/dst.name
    if dst==ROOT or ROOT in dst.parents or os.path.lexists(dst):
        raise ValueError('NEW_PRIVATE_DIRECTORY_REQUIRED')
    before={n:digest(f) for n,f in [('archive',a),('movements',m),('positions',p)]}
    dst.mkdir(mode=0o700)
    summary=dict(status='blocked',productionReady=False,certified=False,sourceHashes=before)
    try:
        report=reconcile(archive_replay(a),load_movements(m),load_positions(p))
        write_json(dst/'broker-report.json',report)
        summary['counts']=report['counts']
        missing=[]
        for item in report['movements']:
            for f in item['fields']:
                if f['status'] not in ('consistent',):
                    missing.append(dict(movementId=item['movementId'],sourceRow=item['sourceRow'],isin=item['isin'],day=item['day'],operation=item['operation'],matchStatus=item['status'],**f))
        write_json(dst/'review-fields.json',missing)
        summary['reviewFields']=len(missing)
        write_json(dst/'cash-and-tax-review.json',{'cashEvidence':report['cashEvidence'],'accruedTaxEvidence':report['accruedTaxEvidence'],'accruedTaxSummary':report['accruedTaxSummary'],'duplicateStatementRows':report['duplicateStatementRows'],'statementCashSummary':report['statementCashSummary'],'status':'review_required','productionReady':False})
        template_path=dst/'evidence-template.json'
        r=subprocess.run(['node',str(ROOT/'tools/enrich-imported-movements.js'),'template',str(a),str(template_path)],cwd=ROOT,capture_output=True,text=True,timeout=180)
        if r.returncode==0:
            template=json.loads(template_path.read_text(encoding='utf-8'))
            proposals=draft(report,template)
            write_json(dst/'documented-candidates.json',proposals)
            summary['candidateMovements']=len(proposals)
            summary['templateStatus']='created'
        else:
            summary['templateStatus']='unsupported_or_unavailable'
        if before!={n:digest(f) for n,f in [('archive',a),('movements',m),('positions',p)]} or any(Path(str(a)+s).exists() for s in ('-wal','-shm','-journal')):
            raise ValueError('SOURCE_CHANGED')
        summary['status']='review_required'
        summary['sourceUnchanged']=True
    except Exception as e:
        summary['failure']=str(e) if isinstance(e,ValueError) and str(e).isupper() else type(e).__name__
    write_json(dst/'reconciliation-summary.json',summary)
    return summary

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('archive','movements','positions','destination'):
        parser.add_argument(name,type=Path)
    args=parser.parse_args()
    try:
        r=run(args.archive,args.movements,args.positions,args.destination)
        # Keep identifiers, paths and source hashes in local files only.
        print(json.dumps({k:v for k,v in r.items() if k!='sourceHashes'},ensure_ascii=False))
        return 0 if r['status']=='review_required' else 1
    except Exception as e:
        print('Dossier non creato: '+type(e).__name__,file=sys.stderr)
        return 1

if __name__=='__main__':
    sys.exit(main())
