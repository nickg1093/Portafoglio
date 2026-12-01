"""Prepare independent local SQLite migration copies in one command; never activate production."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]

def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()

def run_step(command, *, report=True, codes=(0,)):
    # Never relay subprocess errors or workbook-derived financial values to stdout.
    p = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=180)
    if p.returncode not in codes:
        raise RuntimeError('STEP_FAILED')
    return (p.returncode, json.loads(p.stdout)) if report else (p.returncode, None)

def prepare(workbook, destination):
    if os.environ.get('RENDER') or os.environ.get('GITHUB_ACTIONS') and os.environ.get('PORTAFOGLIO_SYNTHETIC_TEST') != '1':
        raise ValueError('LOCAL_ONLY')
    src = Path(workbook).resolve(strict=True)
    dst = Path(destination).absolute()
    if not src.is_file() or src.suffix.lower() != '.xlsx':
        raise ValueError('XLSX_REQUIRED')
    # No archive inside the working repository, including symlinked parents.
    parent = dst.parent.resolve(strict=True)
    dst = parent / dst.name
    if dst == ROOT or ROOT in dst.parents or src == dst or dst in src.parents:
        raise ValueError('INDEPENDENT_PRIVATE_DIRECTORY_REQUIRED')
    if os.path.lexists(dst):
        raise FileExistsError('DESTINATION_EXISTS')
    dst.mkdir(mode=0o700)
    original_hash = digest(src)
    v1, v2, v3 = (dst / n for n in ('baseline-v1.db','baseline-v2.db','staged-v3.db'))
    result = {'status':'blocked','steps':{},'externalEvidenceRequired':True,'certified':False,'productionReady':False}
    py = lambda f, *a: [sys.executable, str(ROOT/f), *map(str,a)]
    node = lambda f, *a: ['node', str(ROOT/f), *map(str,a)]
    def step(name, command, **kw):
        code, data = run_step(command, **kw)
        result['steps'][name] = 'pass' if code == 0 else 'review_required'
        return code, data
    try:
        step('import', py('tools/import_excel.py',src,v1))
        _, parity = step('excel_baseline',py('tools/reconcile_excel.py',src,v1))
        if parity.get('technicalParity') is not True:
            raise RuntimeError('EXCEL_BASELINE_MISMATCH')
        step('cached_accounting',py('test/ledger_excel_test.py',src),report=False)
        step('stage_v2',py('tools/stage_market.py',v1,v2))
        _, parity2 = step('excel_v2',py('tools/reconcile_excel.py',src,v2))
        if parity2.get('technicalParity') is not True:
            raise RuntimeError('V2_BASELINE_MISMATCH')
        step('stage_v3',node('tools/stage-custody.js',v2,v3))
        _, review = step('custody_reconciliation',node('tools/reconcile-custody.js',v2,v3),codes=(0,1))
        result['custodyIssues'] = review.get('issues',[])
        if not review.get('technicalParity') and result['custodyIssues'] != ['custody-mapping']:
            raise RuntimeError('CUSTODY_RECONCILIATION_BLOCKED')
        if digest(src) != original_hash:
            raise RuntimeError('SOURCE_CHANGED')
        result['status']='review_required'
        result['sourceUnchanged']=True
        result['archiveFiles']=['baseline-v1.db','baseline-v2.db','staged-v3.db']
        result['next']='Document custody, cash and tax mappings; reconcile real statements before production.'
    except Exception as exc:
        result['status']='blocked'
        result['failure']=str(exc) if isinstance(exc,RuntimeError) and str(exc).isupper() else type(exc).__name__
        # Keep independent partial copies for diagnosis; never overwrite or activate them.
    finally:
        with (dst/'migration-report.json').open('x',encoding='utf-8') as f:
            json.dump(result,f,ensure_ascii=False,indent=2)
    return result

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workbook',type=Path)
    parser.add_argument('destination',type=Path,help='New private directory outside the repository')
    args=parser.parse_args()
    try:
        r=prepare(args.workbook,args.destination)
        print(json.dumps(r,ensure_ascii=False))
        return 0 if r['status']=='review_required' else 1
    except Exception as exc:
        print('Preparazione non riuscita ('+type(exc).__name__+'); nessun dato finanziario nei log.',file=sys.stderr)
        return 1

if __name__=='__main__':
    sys.exit(main())
