"""Freeze slide density checks without changing prior packets or public materials."""
import shutil
import tempfile
from pathlib import Path

from build_office_release_2_1 import CATALOG, ROOT, STORAGE, read, save, sha
from review_office_2_1 import replace_one
from verify_office_2_0 import verify_cryptographic_contracts

BASE = '15d3f7b6905efdac08a70aef8d6cb7aac80fc4fe856d829d62be6f1a049030e8'
TARGET = STORAGE/'releases/office-files-2.1.3'


def density_lib(source):
    # Keep joined rows for text matching, count only the author's characters for density.
    source = replace_one(source, "        texts: list[str] = []", "        texts: list[str] = []\n        separators = 0")
    join = "                texts.extend(' | '.join(r) for r in tbl)"
    source = replace_one(source, join, join + "\n                separators += sum(max(0, len(r)-1) * len(' | ') for r in tbl)")
    return replace_one(source, "'char_count': len(slide_txt),", "'char_count': len(slide_txt) - separators,")


def revise(case, manifest):
    lib = ROOT/'scripts/office_v2_lib.py'
    if sha(lib) != manifest['v2LibSha256']:
        raise ValueError('Unexpected frozen presentation library')
    verifier = case/'private/verify.py'
    code = replace_one(verifier.read_text('utf8'), 'import office_v2_lib as ov2', 'import density_lib as ov2')
    verifier.write_text(code, encoding='utf8', newline='\n')
    revised = case/'private/density_lib.py'
    revised.write_text(density_lib(lib.read_text('utf8')), encoding='utf8', newline='\n')
    for script in (verifier, revised):
        compile(script.read_bytes(), str(script), 'exec')
        manifest['verifierFiles'][script.name] = sha(script)


def build():
    parent = CATALOG/'file-release-2.1.2.json'
    if sha(parent) != BASE:
        raise ValueError('Unexpected parent release')
    release = read(parent)
    verify_cryptographic_contracts(release, {'cases': []})
    release.update(version='ZXBench Office Files 2.1.3', parentReleaseSha256=BASE)
    entries = {e['id']: e for e in release['cases']}
    with tempfile.TemporaryDirectory(dir=TARGET.parent) as tmp:
        staged = Path(tmp)/TARGET.name
        for cid in ('OFF-E-004', 'OFF-E-005', 'OFF-E-006'):
            entry = entries[cid]
            case = staged/'cases'/cid
            shutil.copytree(STORAGE/entry['directory'], case)
            manifest = read(case/'manifest.json')
            revise(case, manifest)
            entry['directory'] = (TARGET/'cases'/cid).relative_to(STORAGE).as_posix()
            entry['manifestSha256'] = save(case/'manifest.json', manifest)
            rubric = read(case/'private/rubric.json')
            rubric['manifestSha256'] = entry['manifestSha256']
            entry['rubric']['file'] = entry['directory']+'/private/rubric.json'
            entry['rubric']['sha256'] = save(case/'private/rubric.json', rubric)
        digest = save(staged/'release.json', release)
        if TARGET.exists():
            if sha(TARGET/'release.json') != digest:
                raise FileExistsError('Refusing to overwrite a different frozen release')
        else:
            staged.rename(TARGET)
    verify_cryptographic_contracts(release, {'cases': []})
    shutil.copyfile(TARGET/'release.json', CATALOG/'file-release-2.1.3.json')
    pack_path = ROOT/'data/scenarios/anchor-pack-66-office.json'
    pack = read(pack_path)
    pack.update(officeSuite='formal-2.1.3', officeReleaseSha256=digest)
    for anchor in pack['entries']:
        if anchor['dimension'] == 'office':
            entry = entries[anchor['id']]
            anchor.update(packetSha256=entry['manifestSha256'], rubricSha256=entry['rubric']['sha256'])
    save(pack_path, pack)
    print(digest)


if __name__ == '__main__':
    build()
