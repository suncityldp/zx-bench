"""Offline 2.1 receipt review. The frozen release, submissions and first decisions stay intact."""
import argparse
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re

from build_office_release_2_1 import ROOT, STORAGE, RULES, read, save, sha
from office_deterministic_v2 import grade_deterministic_v2
from office_storage import ensure_target
from verify_office_2_0 import score_checks

BASE = '1b8d0ae5f60997a6c823ac1b41670d7133a6fc832334bbe428bcedec24196b2f'
CHANGED = ('OFF-E-007', 'OFF-E-009', 'OFF-E-010')


def replace_one(text, old, new):
    if text.count(old) != 1:
        raise ValueError('Unrecognized 2.1 verification rule: '+old)
    return text.replace(old, new)


def revise(case, cid):
    private = case/'private'
    script = private/'verify.py'
    code = script.read_text('utf8')
    if cid == 'OFF-E-007':
        # A credit may appear once on the cover and again in the detailed appendix.
        path = private/'relations.py'
        source = path.read_text('utf8')
        source = replace_one(source, '    seen = set()', '    seen, appendix = set(), set()')
        source = replace_one(source, "if len(ids) != 1 or key in seen or key not in source or key.startswith('CM') != (page_no == 0):",
                             """detail = key.startswith('CM') and page_no > 0
                    section = appendix if detail else seen
                    if len(ids) != 1 or key in section or key not in source or (key.startswith('LN') and page_no == 0):""")
        source = replace_one(source, 'seen.add(key)', 'section.add(key)')
        source = replace_one(source, 'return seen == set(source)', """credits = {key for key in source if key.startswith('CM')}
    return (seen | appendix) == set(source) and (not appendix or appendix == credits)""")
        path.write_text(source, encoding='utf8', newline='\n')
        # Gross credit total is not required. The line check verifies each signed deduction.
        code = replace_one(code, '[27690, 338000, 36240, 374240]', '[338000, 36240, 374240]')
    else:
        shutil.copyfile(RULES, private/'relations.py')
        shutil.copyfile(RULES.with_name('review_rules.py'), private/'review_rules.py')
        code = 'import review_rules\n' + code
        if cid == 'OFF-E-009':
            code = replace_one(code, 'ok_el, miss_el = contains_all_numbers(txt, [9, 5, 275625, 91065, 184560])',
                               """ok_el, miss_el = contains_all_numbers(txt, [184560])
    ok_el = ok_el and review_rules.approved_refunds(pdf_path)""")
        elif cid == 'OFF-E-010':
            code = replace_one(code, 'relations.budget_pair(', 'review_rules.budget_pair(')
    compile(code, str(script), 'exec')
    script.write_text(code, encoding='utf8', newline='\n')


def prepare(output):
    release = ROOT/'data/office/file-release-2.1.json'
    if sha(release) != BASE:
        raise ValueError('Review requires the registered Office 2.1 release')
    entries = {}
    for entry in read(release)['cases']:
        cid = entry['id']
        if cid not in CHANGED:
            continue
        case = output/'cases'/cid
        shutil.copytree(STORAGE/entry['directory'], case)
        private = case/'private'
        manifest = read(case/'manifest.json')
        if sha(case/'manifest.json') != entry['manifestSha256'] or sha(private/'rubric.json') != entry['rubric']['sha256']:
            raise ValueError(cid+' packet changed')
        for folder, group in [(private, 'verifierFiles'), (case/'public','files')]:
            for name, digest in manifest[group].items():
                if sha(folder/name) != digest:
                    raise ValueError(cid+' '+name+' changed')
        revise(case, cid)
        manifest['verifierFiles'] = {p.name:sha(p) for p in sorted(private.glob('*.py'))}
        entry['originalManifestSha256'] = entry['manifestSha256']
        entry['manifestSha256'] = save(case/'manifest.json', manifest)
        entries[cid] = entry
    save(output/'review.json', {'parent':BASE, 'reviewerSha256':sha(Path(__file__)), 'cases':entries})
    return entries


def replay(run_id, output, entries):
    if not re.fullmatch(r'file-\d{8}T\d{6}-[a-f0-9]{8}', run_id):
        raise ValueError('Invalid Office run ID')
    orig = STORAGE/'runs'/run_id
    record = read(orig/'execution.json')
    cid = record['caseId']
    entry = entries[cid]
    case = output/'cases'/cid
    receipt = orig/'receipt/office-receipt.json'
    if (record['fileReleaseSha256'] != BASE or record['manifestSha256'] != entry['originalManifestSha256']
            or sha(receipt) != record['receiptSha256'] or sha(case/'manifest.json') != entry['manifestSha256']):
        raise ValueError(run_id+' identity mismatch')
    trusted = read(receipt)
    identity = trusted['runIdentity']
    if (identity['caseId'], identity['attempt'], identity['batchId']) != (cid, run_id, record['batchId']):
        raise ValueError(run_id+' receipt identity mismatch')
    dest = output/'reviewed'/run_id
    shutil.copytree(orig/'receipt', dest/'receipt')
    bundle = dest/'receipt/manifest.json'
    if sha(bundle) != trusted['binaryBundle']['manifestSha256']:
        raise ValueError(run_id+' bundle mismatch')
    files = dest/'receipt/artifacts'
    if {f.relative_to(files).as_posix():sha(f) for f in files.rglob('*') if f.is_file()} != {
            Path(a['relativePath']).as_posix():a['sha256'] for a in read(bundle)['artifacts']}:
        raise ValueError(run_id+' artifact mismatch')
    if trusted['inputIntegrity'] != 'pass':
        raise ValueError(run_id+' input integrity failed')
    grade_deterministic_v2(case, dest, read(case/'manifest.json'), {'sourceRunInputIntegrity':'pass'}, entry['verifierImageId'])
    rubric = read(case/'private/rubric.json')
    before = read(orig/'first-evaluation.json')
    if sha(orig/'first-evaluation.json') != record['evaluationSha256'] or sha(orig/'source-evaluation.json') != before['sourceResultSha256']:
        raise ValueError(run_id+' first evaluation mismatch')
    report = dict(run=run_id, caseId=cid, batchId=record['batchId'], receiptSha256=record['receiptSha256'],
                  original=score_checks(rubric, read(orig/'source-evaluation.json')),
                  reviewed=score_checks(rubric, read(dest/'source-evaluation.json')))
    for key in ('original', 'reviewed'):
        report[key].pop('emitted_names')
    save(dest/'comparison.json', report)
    print(run_id, cid, record['product'], report['original']['score'], report['reviewed']['score'],
          report['reviewed']['failed_checks'], flush=True)


def verify(output, packets):
    from verify_office_2_1 import (OFF_E_SPECS_A, OFF_E_SPECS_B, updated_spec,
                                   regression_spec, run_single_v2_case)
    specs = {**OFF_E_SPECS_A, **OFF_E_SPECS_B}

    def check(cid):
        entry = dict(packets[cid], directory=str(output/'cases'/cid))
        spec = updated_spec(cid, specs[cid])
        ordinary = run_single_v2_case((cid,entry,spec,output/'samples'), check_blank=True)
        if not ordinary['ok'] or ordinary['bad']['score'] >= 60:
            raise ValueError(ordinary)
        if cid == 'OFF-E-009':
            wrong = replace_one(spec['goldSolverPy'], "tot_refund = round(", """computed[0]['refund'],computed[1]['refund']=computed[1]['refund'],computed[0]['refund']
tot_refund = round(""")
            alternative, expected = {**spec, 'badSolverPy':wrong}, 'eligible_claims_exact'
        else:
            alternative, expected = regression_spec(cid, spec)
        result = run_single_v2_case((cid,entry,alternative,output/'regression'), check_blank=True)
        if (not result['ok'] or expected not in result['bad']['failed']
                or (cid != 'OFF-E-009' and result['bad']['score'] != 0)):
            raise ValueError(result)
        save(output/(cid+'.json'), {'controls':ordinary, 'regression':result})
        print(cid, 'controls verified', result['bad']['failed'], flush=True)

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(check, packets))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--verify', action='store_true')
    parser.add_argument('output', type=Path)
    parser.add_argument('runs', nargs='*')
    args = parser.parse_args()
    target = ensure_target(args.output)
    target.mkdir(parents=True, exist_ok=False)
    packets = prepare(target)
    if args.verify:
        verify(target, packets)
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(lambda r: replay(r, target, packets), args.runs))
