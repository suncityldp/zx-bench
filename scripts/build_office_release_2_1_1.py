"""Freeze the 2.1.1 corrections. Reuse unchanged packets from the immutable 2.1 parent."""
import shutil
import tempfile
from pathlib import Path

from build_office_release_2_1 import CATALOG, ROOT, STORAGE, read, save, sha
from review_office_2_1 import BASE, CHANGED, revise
from verify_office_2_0 import verify_cryptographic_contracts

TARGET = STORAGE/'releases/office-files-2.1.1'
CASE_IDS = {
    'OFF-V2-001': 'case_device_incident_attribution_037',
    'OFF-V2-034': 'case_handbook_notice_insert_boundary_030',
}


def build():
    parent = CATALOG/'file-release-2.1.json'
    if sha(parent) != BASE:
        raise ValueError('Unexpected parent release')
    release = read(parent)
    verify_cryptographic_contracts(release, {'cases': []})
    release.update(version='ZXBench Office Files 2.1.1', parentReleaseSha256=BASE)
    with tempfile.TemporaryDirectory(dir=TARGET.parent) as tmp:
        staged = Path(tmp)/TARGET.name
        for entry in release['cases']:
            cid = entry['id']
            if cid not in CASE_IDS and cid not in CHANGED:
                continue
            case = staged/'cases'/cid
            shutil.copytree(STORAGE/entry['directory'], case)
            manifest = read(case/'manifest.json')
            private = case/'private'
            if cid in CASE_IDS:
                task = case/'public/任务说明.md'
                text = task.read_text('utf8')
                marker = next(line for line in text.splitlines() if line.startswith('`metadata`') and 'case_id' in line)
                instruction = f'本任务的 `metadata.case_id` 固定填写 `{CASE_IDS[cid]}`。'
                task.write_text(text.replace(marker, marker+'\n'+instruction, 1), encoding='utf8', newline='\n')
                manifest['files'][task.name] = sha(task)
                if cid == 'OFF-V2-001':
                    verifier = private/'tests/grading/eval_core.py'
                    code = verifier.read_text('utf8')
                    start = code.index('    if md.get("case_id") is not None:')
                    end = code.index('    # ------ committed_attributions', start)
                    code = code[:start] + '''    for field in ("case_id", "as_of_date"):
        _equal(checks, f"metadata.{field}.value", "output_contract",
               md.get(field), gold["metadata"][field])

''' + code[end:]
                    verifier.write_text(code, encoding='utf8', newline='\n')
                    manifest['verifierFiles']['tests/grading/eval_core.py'] = sha(verifier)
            else:
                revise(case, cid)
                manifest['verifierFiles'] = {p.name:sha(p) for p in sorted(private.glob('*.py'))}
            entry['directory'] = (TARGET/'cases'/cid).relative_to(STORAGE).as_posix()
            entry['manifestSha256'] = save(case/'manifest.json', manifest)
            rubric = read(private/'rubric.json')
            if cid == 'OFF-V2-001':
                # An empty JSON object now also passes the verifier's internal check count.
                rubric['blankPasses'] = 3
                entry['rubric']['possible'] = sum(rubric['checks'].values()) - rubric['blankPasses']
            rubric['manifestSha256'] = entry['manifestSha256']
            entry['rubric']['file'] = entry['directory']+'/private/rubric.json'
            entry['rubric']['sha256'] = save(private/'rubric.json', rubric)
        digest = save(staged/'release.json', release)
        if TARGET.exists():
            if sha(TARGET/'release.json') != digest:
                raise FileExistsError('Refusing to overwrite a different frozen release')
        else:
            staged.rename(TARGET)
    verify_cryptographic_contracts(release, {'cases': []})
    shutil.copyfile(TARGET/'release.json', CATALOG/'file-release-2.1.1.json')
    pack_path = ROOT/'data/scenarios/anchor-pack-66-office.json'
    pack = read(pack_path)
    pack.update(officeSuite='formal-2.1.1', officeReleaseSha256=digest)
    entries = {e['id']: e for e in release['cases']}
    for anchor in pack['entries']:
        if anchor['dimension'] == 'office':
            entry = entries[anchor['id']]
            anchor.update(packetSha256=entry['manifestSha256'], rubricSha256=entry['rubric']['sha256'])
    save(pack_path, pack)
    print(digest)


if __name__ == '__main__':
    build()
