"""Offline acceptance of the public suite, independent of any private split."""
import argparse
import json
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from office_storage import ROOT, STORAGE
from office_formula_verifier import frozen_calculator
from verify_office_2_0 import public_specs, verify_cryptographic_contracts, run_single_v2_case, sha256_file


def updated_spec(cid, original):
    spec = original.copy()
    src = spec['goldSolverPy']
    if cid.startswith('OFF-R'):
        # Resolve the public correction ledger without consulting private answers.
        normalize = """
import csv, openpyxl
register = openpyxl.load_workbook('/input/现场记录.xlsx')
with open('/input/更正流水.csv',encoding='utf-8-sig') as stream:
    for record in sorted(csv.DictReader(stream), key=lambda r:int(r['版本'])):
        if record['审批状态'] == '已核准':
            value = record['登记值']
            register.active[record['单元格']] = float(value) if record['类型']=='数值' else value
register.save('/tmp/approved.xlsx')
"""
        for key in ('goldSolverPy','badSolverPy'):
            spec[key] = normalize + spec[key].replace('/input/现场记录.xlsx','/tmp/approved.xlsx')
        return spec
    if cid == 'OFF-E-001':
        src = src.replace("doc.add_heading('第六条", "doc.add_page_break()\ndoc.add_heading('第六条")
        src = src.replace('doc.save(str(OUTPUT_DIR', """from docx.oxml import OxmlElement
for table in doc.tables:
    table.rows[0]._tr.get_or_add_trPr().append(OxmlElement('w:tblHeader'))
    for tr in table.rows:
        tr._tr.get_or_add_trPr().append(OxmlElement('w:cantSplit'))
doc.save(str(OUTPUT_DIR""")
    if cid == 'OFF-E-010':
        src = src.replace("doc.save('/output/budget_memo.docx')", """from docx.shared import Cm, Pt
section = doc.sections[0]
section.left_margin = section.right_margin = Cm(1.6)
for table, widths in [(t1,[5.0,4.2,8.4]), (t2,[3.0,1.7,3.3,3.3,3.0,3.3])]:
    table.autofit = False
    for column, width in zip(table.columns,widths):
        column.width = Cm(width)
        for cell in column.cells:
            cell.width = Cm(width)
            for para in cell.paragraphs:
                para.paragraph_format.space_after = Pt(3)
                for run in para.runs:
                    run.font.size = Pt(9)
doc.save('/output/budget_memo.docx')""")
    spec['goldSolverPy'] = src
    return spec


def verify_materials(rel):
    if not __debug__:
        raise RuntimeError('Office file verification requires Python without -O or PYTHONOPTIMIZE')
    verify_cryptographic_contracts(rel, {'cases': []})
    images = {rel['candidateImageId']}
    input_count = 0
    for entry in rel['cases']:
        case = STORAGE/entry['directory']
        m = json.loads((case/'manifest.json').read_bytes())
        input_count += len(m['files'])
        if rel['version'] in ('ZXBench Office Files 2.1.1', 'ZXBench Office Files 2.1.2', 'ZXBench Office Files 2.1.3'):
            checks = json.loads((STORAGE/entry['rubric']['file']).read_bytes())['checks']
            if 'metadata.case_id.value' in checks or 'metadata.case_id' in checks:
                expected = json.loads((case/'private/tests/gold/gold_answer.json').read_bytes())['metadata']['case_id']
                if f'`metadata.case_id` 固定填写 `{expected}`' not in (case/'public/任务说明.md').read_text('utf8'):
                    raise ValueError(entry['id']+' exact case_id missing from public instructions')
        images.add(entry['verifierImageId'])
        if m.get('calcImage'):
            images.add(m['calcImage'])
        if 'calculatorSha256' in m:
            frozen_calculator(m['calculatorSha256'])
        if 'v2LibSha256' in m and sha256_file(ROOT/'scripts/office_v2_lib.py') != m['v2LibSha256']:
            raise ValueError(entry['id']+' verifier library changed')
    return input_count, sorted(images)


def preflight(rel):
    _, images = verify_materials(rel)
    subprocess.run(['docker','image','inspect','--format','{{.Id}}',*images],check=True)


def regression_spec(cid, spec):
    """Change one business relationship while preserving the file structure."""
    edits = {
        'OFF-E-005': ('_, _, ev_val = dcf_ev(w, g)', '_, _, ev_val = dcf_ev(w, g_grid[3-ci])',
                      'wacc_g_3x3_sensitivity_table'),
        'OFF-E-007': ('for r in lines],', "for r in lines if r[0] in ('LN-001','LN-018','LN-036')],",
                      'line_items_traced'),
        'OFF-E-010': ("doc.save('/output/budget_memo.docx')",
                      "t1.cell(2,1).text,t1.cell(7,1).text=t1.cell(7,1).text,t1.cell(2,1).text\ndoc.save('/output/budget_memo.docx')",
                      'cross_format_xlsx_docx_consistent'),
        'OFF-R-001': ("wb.save('/output/result.xlsx')",
                      "ws['J4']='负差交收货班复查，不得跨库抵消'\nws['J5']='正差交发货班复查，不得跨库抵消'\nwb.save('/output/result.xlsx')",
                      'jia_owner_shipping_team'),
    }
    if cid not in edits:
        return
    before, after, expected = edits[cid]
    gold = spec['goldSolverPy']
    if gold.count(before) != 1:
        raise ValueError(cid+' regression fixture drift')
    bad = gold.replace(before, after)
    if cid == 'OFF-E-010':
        gold = gold.replace('wb.save(', "ws_in['A4']='压降前每人每季度差旅标准（元）'\nwb.save(")
    return {**spec,'goldSolverPy':gold,'badSolverPy':bad}, expected


def verify(rel, scratch):
    preflight(rel)
    entries = {e['id']:e for e in rel['cases']}
    if rel['version'] in ('ZXBench Office Files 2.1.2', 'ZXBench Office Files 2.1.3'):
        case = entries['OFF-R-001']
        release_dir = (STORAGE / case['directory']).parents[1]
        subprocess.run([
            'docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
            '--user', '65534:65534', '--cap-drop', 'ALL', '--memory', '1g',
            '--tmpfs', '/tmp:rw,nosuid,size=128m', '--workdir', '/tmp',
            '--mount', f'type=bind,src={release_dir},dst=/review,readonly',
            '-i', '--entrypoint', 'python', case['verifierImageId'], '-B', '-X', 'utf8', '-',
        ], input=(ROOT/'scripts/verify_office_2_1_2_controls.py').read_bytes(), check=True)
    if rel['version'] == 'ZXBench Office Files 2.1.3':
        case = entries['OFF-E-005']
        library = STORAGE / case['directory'] / 'private'
        subprocess.run([
            'docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
            '--user', '65534:65534', '--cap-drop', 'ALL', '--memory', '1g',
            '--tmpfs', '/tmp:rw,nosuid,size=128m', '--workdir', '/tmp',
            '--mount', f'type=bind,src={library},dst=/review,readonly',
            '-i', '--entrypoint', 'python', case['verifierImageId'], '-B', '-X', 'utf8', '-',
        ], input=(ROOT/'scripts/verify_office_density.py').read_bytes(), check=True)
    specs = public_specs()
    def check(cid):
        spec = updated_spec(cid,specs[cid])
        result = run_single_v2_case((cid,entries[cid],spec,scratch),check_blank=True)
        probe = regression_spec(cid, spec)
        if probe:
            alternative, expected = probe
            sample = run_single_v2_case((cid,entries[cid],alternative,scratch/'regression'),check_blank=True)
            result['regression'] = sample
            if not sample['ok'] or sample['bad']['score'] != 0 or 'critical_delivery:'+expected not in sample['bad']['gate']:
                raise ValueError(f'{cid} regression failed: {sample}')
        print(json.dumps(result,ensure_ascii=False),flush=True)
        return result['ok'] and result['bad']['score'] < 60
    with ThreadPoolExecutor(max_workers=4) as workers:
        results = list(workers.map(check, sorted(specs)))
    if not all(results):
        raise SystemExit('Office sample verification failed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--preflight',action='store_true')
    mode.add_argument('--materials-only', action='store_true',
                      help='Verify files and show required image IDs without checking Docker')
    parser.add_argument('--suite', choices=['formal-2.1', 'formal-2.1.1', 'formal-2.1.2', 'formal-2.1.3'], default='formal-2.1.3')
    options = parser.parse_args()
    release = json.loads((ROOT/'data/office'/('file-release-'+options.suite[7:]+'.json')).read_bytes())
    if options.materials_only:
        count, images = verify_materials(release)
        print(json.dumps({'suite': options.suite, 'cases': len(release['cases']), 'inputs': count,
                          'materialsVerified': True, 'dockerChecked': False, 'requiredImages': images}))
    elif options.preflight:
        preflight(release)
    else:
        with tempfile.TemporaryDirectory(dir=STORAGE) as temp:
            verify(release,Path(temp))
