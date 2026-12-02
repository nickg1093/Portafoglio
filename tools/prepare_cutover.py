"""Local read-only input preparation for Excel replacement.

Creates NEW independent v1/v2/v3 copies and a private reconciliation dossier.
No enrichment, remote publication or release approval is performed.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from prepare_migration import prepare,digest
from prepare_reconciliation import run as reconcile,private_file,write_json
from reconcile_broker import ROOT

def run(workbook,movements,positions,destination):
    if os.environ.get('RENDER') or os.environ.get('GITHUB_ACTIONS'):
        raise ValueError('LOCAL_ONLY')
    w,m,p=map(private_file,(workbook,movements,positions))
    if w.suffix.lower()!='.xlsx' or any(x.suffix.lower() not in ('.csv','.xlsx') for x in (m,p)):
        raise ValueError('INPUT_FORMAT')
    if len({(x.stat().st_dev,x.stat().st_ino) for x in (w,m,p)})!=3:
        raise ValueError('INDEPENDENT_INPUTS_REQUIRED')
    dst=Path(destination).absolute()
    dst=dst.parent.resolve(strict=True)/dst.name
    if dst==ROOT or ROOT in dst.parents or os.path.lexists(dst):
        raise ValueError('NEW_PRIVATE_DIRECTORY_REQUIRED')
    before={name:digest(f) for name,f in [('workbook',w),('movements',m),('positions',p)]}
    dst.mkdir(mode=0o700)
    summary={'status':'blocked','productionReady':False,'certified':False,
             'sourceHashes':before,'steps':{}}
    try:
        migration=prepare(w,dst/'migration')
        summary['steps']['migration']=migration['status']
        if migration['status']!='review_required' or not migration.get('sourceUnchanged'):
            raise ValueError('MIGRATION_BLOCKED')
        copies={n:digest(dst/'migration'/n) for n in migration['archiveFiles']}
        archive=dst/'migration'/'staged-v3.db'
        dossier=reconcile(archive,m,p,dst/'reconciliation')
        summary['steps']['reconciliation']=dossier['status']
        if dossier['status']!='review_required' or not dossier.get('sourceUnchanged'):
            raise ValueError('RECONCILIATION_BLOCKED')
        summary['counts']=dossier['counts']
        summary['reviewFields']=dossier['reviewFields']
        summary['templateStatus']=dossier['templateStatus']
        report=json.loads((dst/'reconciliation'/'broker-report.json').read_text(encoding='utf-8'))
        cutoff=report['scope']['end']
        check=subprocess.run(['node',str(ROOT/'tools/preflight-production.js'),str(archive),cutoff],
                             cwd=ROOT,capture_output=True,text=True,timeout=180)
        if check.returncode not in (0,1):
            raise ValueError('PREFLIGHT_EXECUTION_FAILED')
        try:
            pre=json.loads(check.stdout)
        except (ValueError,TypeError):
            raise ValueError('PREFLIGHT_EXECUTION_FAILED') from None
        if pre.get('status') not in ('blocked','external_review_required') or pre.get('productionReady') is not False:
            raise ValueError('PREFLIGHT_INVALID_REPORT')
        write_json(dst/'preflight.json',pre)
        summary['steps']['preflight']=pre['status']
        summary['blockedChecks']=[c['id'] for c in pre['checks'] if c['status']=='blocked']
        if before!={name:digest(f) for name,f in [('workbook',w),('movements',m),('positions',p)]}:
            raise ValueError('SOURCE_CHANGED')
        if copies!={n:digest(dst/'migration'/n) for n in copies}:
            raise ValueError('BASELINE_CHANGED')
        summary.update(status='review_required',sourceUnchanged=True,baselineUnchanged=True,
                       cutoff=cutoff,archiveHashes=copies,
                       next='Review evidence, configure relationships and cash, reconcile taxes and losses, then repeat preflight on an independent copy.')
    except Exception as e:
        summary['failure']=str(e) if isinstance(e,ValueError) and str(e).isupper() else type(e).__name__
    write_json(dst/'cutover-summary.json',summary)
    return summary

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('workbook','movements','positions','destination'):
        parser.add_argument(name,type=Path)
    args=parser.parse_args()
    try:
        r=run(args.workbook,args.movements,args.positions,args.destination)
        # Detailed identifiers and hashes belong only to local reports.
        print(json.dumps({k:v for k,v in r.items() if k not in ('sourceHashes','archiveHashes')},ensure_ascii=False))
        return 0 if r['status']=='review_required' else 1
    except Exception as e:
        print('Preparazione non riuscita: '+type(e).__name__,file=sys.stderr)
        return 1

if __name__=='__main__':
    sys.exit(main())
