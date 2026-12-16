"""Freeze the reviewed 2.1.2 verifiers without changing prior packets or public materials."""
import shutil
import tempfile
from pathlib import Path

from build_office_release_2_1 import CATALOG, ROOT, STORAGE, read, save, sha
from review_office_2_1 import replace_one
from verify_office_2_0 import verify_cryptographic_contracts

BASE = '470f9bd40b7670b38535261e4df9746ec6ba7d1075d49754e2d878179ad9589f'
TARGET = STORAGE/'releases/office-files-2.1.2'


def revise(case, cid, manifest):
    private = case/'private'
    relations = private/'relations.py'
    source = relations.read_text('utf8')
    if cid == 'OFF-R-001':
        source = replace_one(source, "                assignments.extend(re.findall('发货班|收货班', ' '.join(cells)))",
                             """                for cell in cells:
                    # A general rule about both signs is not a warehouse assignment.
                    if (re.search('正差(?:由|交)?收货班',cell) and re.search('负差(?:由|交)?发货班',cell)
                            and not re.search('甲库|乙库',cell)):
                        continue
                    assignments.extend(re.findall('发货班|收货班', cell))""")
        # Keep the shared library frozen. Only this packet accepts a formula with a labeled transit count.
        lib = ROOT/'scripts/office_v2_lib.py'
        if sha(lib) != manifest['v2LibSha256']:
            raise ValueError('Unexpected office verifier library')
        revised = replace_one(lib.read_text('utf8'), "        pool = [x[1] for x in hit['formula_nums']]",
                              r"""        # A display formula may return a single labeled in-transit count.
        if row_keywords==['在途','合计','总计'] and require_formula_wb is not None:
            for cell in wb_v[hit['sheet']][hit['row']]:
                if not isinstance(cell.value,str) or require_formula_wb[hit['sheet']][cell.coordinate].data_type!='f':
                    continue
                match=re.fullmatch(r'[^0-9+-]*(?:在途|未签收)[^0-9+-]*?([0-9]+)\s*(?:箱|个)?',cell.value.strip())
                if match and float(match[1])==target:
                    return True
        pool = [x[1] for x in hit['formula_nums']]""")
        (private/'review_lib.py').write_text(revised, encoding='utf8', newline='\n')
        verifier = private/'verify.py'
        code = replace_one(verifier.read_text('utf8'), 'import office_v2_lib as lib', 'import review_lib as lib')
        verifier.write_text(code, encoding='utf8', newline='\n')
        manifest['verifierFiles']['review_lib.py'] = sha(private/'review_lib.py')
    elif cid == 'OFF-E-007':
        source = replace_one(source, '    seen, appendix = set(), set()',
                             '    seen, appendix, summaries = set(), set(), set()')
        source = replace_one(source, '                    elif len(fields) < 6 or',
                             r"""                    elif not detail and len(fields)==5:
                        # Abbreviated cover allowed only with all six fields in the appendix.
                        if (fields[1] != re.sub(r'\s+', '', str(src[1])) or
                                number(fields[3]) != round(100*float(src[4]),4) or
                                number(fields[4]) != float(src[5])):
                            return False
                        summaries.add(key)
                    elif len(fields) < 6 or""")
        source = replace_one(source,
                             '    return (seen | appendix) == set(source) and (not appendix or appendix == credits)',
                             '    return seen == set(source) and summaries <= appendix and (not appendix or appendix == credits)')
    relations.write_text(source, encoding='utf8', newline='\n')
    for name in manifest['verifierFiles']:
        script = private/name
        compile(script.read_bytes(), str(script), 'exec')
        manifest['verifierFiles'][name] = sha(script)


def build():
    parent = CATALOG/'file-release-2.1.1.json'
    if sha(parent) != BASE:
        raise ValueError('Unexpected parent release')
    release = read(parent)
    verify_cryptographic_contracts(release, {'cases': []})
    release.update(version='ZXBench Office Files 2.1.2', parentReleaseSha256=BASE)
    entries = {e['id']: e for e in release['cases']}
    with tempfile.TemporaryDirectory(dir=TARGET.parent) as tmp:
        staged = Path(tmp)/TARGET.name
        for cid in ('OFF-R-001', 'OFF-E-007'):
            entry = entries[cid]
            case = staged/'cases'/cid
            shutil.copytree(STORAGE/entry['directory'], case)
            manifest = read(case/'manifest.json')
            revise(case, cid, manifest)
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
    shutil.copyfile(TARGET/'release.json', CATALOG/'file-release-2.1.2.json')
    pack_path = ROOT/'data/scenarios/anchor-pack-66-office.json'
    pack = read(pack_path)
    pack.update(officeSuite='formal-2.1.2', officeReleaseSha256=digest)
    for anchor in pack['entries']:
        if anchor['dimension'] == 'office':
            entry = entries[anchor['id']]
            anchor.update(packetSha256=entry['manifestSha256'], rubricSha256=entry['rubric']['sha256'])
    save(pack_path, pack)
    print(digest)


if __name__ == '__main__':
    build()
