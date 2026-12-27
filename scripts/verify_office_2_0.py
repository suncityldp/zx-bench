"""Comprehensive offline Docker positive, negative, blank, and hash verification for ZXBench Office Files 2.0."""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'private-holdout'))

from office_recalc_xlsx import recalculate_directory_in_container  # noqa: E402
from office_storage import STORAGE  # noqa: E402


def public_specs():
    """Load document generators only for regression runs, never for file checks."""
    from office_v2_builders.off_r_specs_a import OFF_R_SPECS_A
    from office_v2_builders.off_r_specs_b import OFF_R_SPECS_B
    from office_v2_builders.off_e_specs_a import OFF_E_SPECS_A
    from office_v2_builders.off_e_specs_b import OFF_E_SPECS_B
    return {**OFF_R_SPECS_A, **OFF_R_SPECS_B, **OFF_E_SPECS_A, **OFF_E_SPECS_B}

V1_IMAGE_ID = 'sha256:76bf508dffecc441beab9f28cf964995129dcc66895ac551b8c68c74efbe792b'
V2_IMAGE_ID = 'sha256:1ae282976f002726ffd4c53394d3a041c1d7faa7d89794a37b5c4dfd34c04430'


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def score_checks(rubric: dict, payload: dict) -> dict:
    observed_counts: dict[str, int] = {}
    for chk in payload.get('checks', []):
        name = chk['name']
        if chk.get('passed') is True:
            observed_counts[name] = observed_counts.get(name, 0) + 1
    points = 0
    possible = 0
    for name, cnt in rubric['checks'].items():
        c = int(cnt)
        possible += c
        points += min(c, observed_counts.get(name, 0))
    bp = int(rubric.get('blankPasses', 0))
    pre_fail = any(not c.get('passed', True) for c in payload.get('preflight_checks', []))
    gate_fail = bool(payload.get('scoring', {}).get('output_gate_failures'))
    earned = 0 if gate_fail else max(0, points - bp)
    effective_possible = possible - bp
    score = 100.0 * earned / effective_possible if effective_possible > 0 else 0.0
    failed_checks = [c['name'] for c in payload.get('checks', []) if not c.get('passed')]
    return {
        'earned': earned,
        'possible': effective_possible,
        'score': round(score, 4),
        'pre_fail': pre_fail,
        'gate_failures': payload.get('scoring', {}).get('output_gate_failures', []),
        'failed_checks': failed_checks,
        'emitted_names': {c['name'] for c in payload.get('checks', [])},
    }


def verify_cryptographic_contracts(release: dict, holdout: dict) -> None:
    occ = json.loads((STORAGE / release['frequencyFile']).read_text(encoding='utf-8'))
    assert sha256_file(STORAGE / release['frequencyFile']) == release['frequencySha256']
    assert sha256_file(STORAGE / release['sourcesFile']) == release['sourcesSha256']

    diff_counts: dict[str, int] = {'easy': 0, 'medium': 0, 'hard': 0, 'adversarial': 0}
    all_cases = release['cases'] + holdout['cases']
    assert len(release['cases']) == 60
    if holdout['cases']:
        assert len(holdout['cases']) == 6

    for entry in release['cases']:
        diff_counts[entry['difficulty']] += 1
        cid = entry['id']
        assert cid in occ['bindings']
        assert str(occ['bindings'][cid]) in occ['tasks']

    assert diff_counts == {'easy': 12, 'medium': 24, 'hard': 18, 'adversarial': 6}, diff_counts

    for entry in all_cases:
        cdir = STORAGE / entry['directory']
        mpath = cdir / 'manifest.json'
        assert sha256_file(mpath) == entry['manifestSha256'], f'Manifest hash mismatch {entry["id"]}'
        manifest = json.loads(mpath.read_text(encoding='utf-8'))
        for fname, digest in manifest['files'].items():
            assert sha256_file(cdir / 'public' / fname) == digest, f'Public hash mismatch {entry["id"]}/{fname}'
        for vname, digest in manifest.get('verifierFiles', {}).items():
            assert sha256_file(cdir / 'private' / vname) == digest, f'Verifier hash mismatch {entry["id"]}/{vname}'
        rpath = STORAGE / entry['rubric']['file']
        assert sha256_file(rpath) == entry['rubric']['sha256'], f'Rubric hash mismatch {entry["id"]}'
        rub = json.loads(rpath.read_text(encoding='utf-8'))
        assert rub['manifestSha256'] == entry['manifestSha256'], f'Rubric manifest link mismatch {entry["id"]}'
        assert sum(rub['checks'].values()) - rub.get('blankPasses', 0) == entry['rubric']['possible']


def run_single_v2_case(task: tuple[str, dict, dict, Path], *, check_blank=False) -> dict:
    cid, entry, spec, scratch = task
    cdir = STORAGE / entry['directory']
    rubric = json.loads((STORAGE / entry['rubric']['file']).read_text(encoding='utf-8'))
    manifest = json.loads((cdir / 'manifest.json').read_text(encoding='utf-8'))

    def _run_solver(mode: str, solver_src: str | None) -> dict:
        wdir = scratch / f'{cid}-{mode}-{uuid4().hex[:8]}'
        inp = wdir / 'input'
        out = wdir / 'output'
        inp.mkdir(parents=True)
        out.mkdir(parents=True)
        shutil.copytree(cdir / 'public', inp, dirs_exist_ok=True)
        if solver_src is not None:
            cmd_solve = [
                'docker', 'run', '--rm', '--pull', 'never', '--network', 'none',
                '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
                '--user', '65534:65534', '--memory', '1g', '--pids-limit', '64', '--cpus', '2',
                '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m', '--workdir', '/tmp',
                '--mount', f'type=bind,src={inp.resolve()},dst=/input,readonly',
                '--mount', f'type=bind,src={out.resolve()},dst=/output',
                '--env', 'PYTHONDONTWRITEBYTECODE=1', '--env', 'HOME=/tmp',
                '--interactive', '--entrypoint', 'python', V2_IMAGE_ID, '-',
            ]
            p_solve = subprocess.run(cmd_solve, input=solver_src.encode('utf-8'), capture_output=True, timeout=180)
            if p_solve.returncode != 0:
                raise RuntimeError(
                    f'{cid} {mode} solver failed (rc={p_solve.returncode}):\n'
                    f'{p_solve.stdout.decode(errors="replace")[-800:]}\n'
                    f'{p_solve.stderr.decode(errors="replace")[-800:]}'
                )

        sub_dir = out
        if solver_src is not None and manifest.get('preRecalculateXlsx') and any(out.rglob('*.xlsx')):
            recalc_dir = wdir / 'recalc'
            recalculate_directory_in_container(out, recalc_dir, V2_IMAGE_ID)
            sub_dir = recalc_dir

        cmd_ver = [
            'docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
            '--user', '65534:65534', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
            '--memory', '1500m', '--pids-limit', '128', '--cpus', '2',
            '--tmpfs', '/tmp:rw,nosuid,size=512m', '--workdir', '/tmp',
            '--env', 'HOME=/tmp', '--env', 'PYTHONPATH=/opt/zxlib',
            '--mount', f'type=bind,src={(ROOT / "scripts").resolve()},dst=/opt/zxlib,readonly',
            '--mount', f'type=bind,src={(cdir / "private").resolve()},dst=/contract,readonly',
            '--mount', f'type=bind,src={(cdir / "public").resolve()},dst=/materials,readonly',
            '--mount', f'type=bind,src={sub_dir.resolve()},dst=/submitted,readonly',
            V2_IMAGE_ID, 'python3', '-B', '/contract/verify.py',
        ]
        p_ver = subprocess.run(cmd_ver, capture_output=True, timeout=180)
        if p_ver.returncode != 0:
            raise RuntimeError(
                f'{cid} {mode} verify failed (rc={p_ver.returncode}):\n{p_ver.stderr.decode(errors="replace")[-1200:]}'
            )
        payload = json.loads(p_ver.stdout.decode('utf-8'))
        return score_checks(rubric, payload)

    gold_res = _run_solver('gold', spec['goldSolverPy'])
    bad_res = _run_solver('bad', spec['badSolverPy'])
    blank_res = None
    if check_blank or cid in {'OFF-R-001', 'OFF-R-008', 'OFF-R-009', 'OFF-E-001', 'OFF-E-004', 'OFF-E-007', 'OFF-E-010', 'OFF-E-011', 'OFF-H-001', 'OFF-H-006'}:
        blank_res = _run_solver('blank', None)

    rubric_keys = set(rubric['checks'].keys())
    ok = (
        gold_res['score'] == 100.0
        and gold_res['earned'] == gold_res['possible']
        and not gold_res['pre_fail']
        and not gold_res['gate_failures']
        and gold_res['emitted_names'] == rubric_keys
        and bad_res['score'] < 100.0
        and (blank_res is None or (blank_res['score'] == 0.0 and blank_res['earned'] == 0))
    )
    return {
        'id': cid,
        'ok': ok,
        'gold': {'score': gold_res['score'], 'earned': gold_res['earned'], 'possible': gold_res['possible'], 'failed': gold_res['failed_checks'], 'gate': gold_res['gate_failures']},
        'bad': {'failed': bad_res['failed_checks'], 'gate': bad_res['gate_failures'], 'score': bad_res['score'], 'earned': bad_res['earned'], 'possible': bad_res['possible']},
        'blank': blank_res['score'] if blank_res else None,
        'key_diff': sorted(rubric_keys ^ gold_res['emitted_names']),
    }


def verify_off_v2_009_and_recalc(release: dict, scratch: Path) -> dict:
    entry_009 = next(c for c in release['cases'] if c['id'] == 'OFF-V2-009')
    case_dir = STORAGE / entry_009['directory']
    rubric = json.loads((STORAGE / entry_009['rubric']['file']).read_text(encoding='utf-8'))
    historical_runs = [
        'file-20261205T162612-654a80bc',
        'file-20261205T163634-13b4f3ee',
        'file-20261206T075904-2eb3050a',
        'file-20261208T234859-d6924f3d',
    ]
    run_scores = {}
    for rid in historical_runs:
        deliv = STORAGE / 'runs' / rid / 'receipt' / 'artifacts'
        assert (deliv / '报价表.xlsx').is_file(), f'Missing deliverable in {deliv}'
        cmd = [
            'docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
            '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '65534:65534',
            '--memory', '1g', '--pids-limit', '64', '--tmpfs', '/tmp:rw,size=128m', '--workdir', '/tmp',
            '--mount', f'type=bind,src={(case_dir / "private" / "tests").resolve()},dst=/tests,readonly',
            '--mount', f'type=bind,src={deliv.resolve()},dst=/workspace/output,readonly',
            '--entrypoint', 'python', V1_IMAGE_ID, '-B', '-c',
            'import json,sys;sys.path.insert(0,"/tests/grading");import eval_core;print(json.dumps(eval_core.evaluate("/workspace/output/报价表.xlsx")))',
        ]
        p = subprocess.run(cmd, capture_output=True, timeout=90)
        assert p.returncode == 0, p.stderr.decode(errors='replace')
        res = score_checks(rubric, json.loads(p.stdout.decode('utf-8')))
        run_scores[rid] = res
        assert res['score'] == 100.0 and not res['failed_checks'], f'OFF-V2-009 failed on {rid}: {res}'

    # Also test preRecalculateXlsx by constructing a formula-based summary workbook (no cached <v>) and scoring via V2 recalc -> V1 eval_core
    test_dir = scratch / 'recalc-009'
    stripped_dir = test_dir / 'stripped'
    recalc_dir = test_dir / 'recalc'
    stripped_dir.mkdir(parents=True, exist_ok=True)
    src_xlsx = STORAGE / 'runs' / historical_runs[0] / 'receipt' / 'artifacts' / '报价表.xlsx'
    # Replace Sheet 2 summary prices with uncached SUM/numeric formula (removing cached <v>) to prove soffice fills <v> before V1 scores it
    import openpyxl
    wb = openpyxl.load_workbook(src_xlsx, data_only=False)
    ws_sum = wb[wb.sheetnames[1]]
    ws_det = wb[wb.sheetnames[0]]
    detail_sheet_ref = f"'{ws_det.title}'"
    # Set B2..B6 on summary sheet to formulas summing the 5 modules of 16 rows each without <v> cache
    for i in range(5):
        r1 = 2 + i * 16
        r2 = r1 + 15
        ws_sum.cell(2 + i, 2).value = f'=ROUND(SUM({detail_sheet_ref}!E{r1}:E{r2}), 2)'
    wb.save(stripped_dir / '报价表.xlsx')
    wb.close()
    wb_chk = openpyxl.load_workbook(stripped_dir / '报价表.xlsx', data_only=True)
    assert wb_chk[wb_chk.sheetnames[1]].cell(2, 2).value is None, 'Expected uncached formula None before recalc'
    wb_chk.close()

    recalculate_directory_in_container(stripped_dir, recalc_dir, V2_IMAGE_ID)
    wb_after = openpyxl.load_workbook(recalc_dir / '报价表.xlsx', data_only=True)
    after_val = wb_after[wb_after.sheetnames[1]].cell(2, 2).value
    wb_after.close()
    assert after_val is not None and abs(float(after_val) - 11.13) < 0.01, f'Recalc value wrong: {after_val}'

    cmd_v1 = [
        'docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '65534:65534',
        '--memory', '1g', '--pids-limit', '64', '--tmpfs', '/tmp:rw,size=128m', '--workdir', '/tmp',
        '--mount', f'type=bind,src={(case_dir / "private" / "tests").resolve()},dst=/tests,readonly',
        '--mount', f'type=bind,src={recalc_dir.resolve()},dst=/workspace/output,readonly',
        '--entrypoint', 'python', V1_IMAGE_ID, '-B', '-c',
        'import json,sys;sys.path.insert(0,"/tests/grading");import eval_core;print(json.dumps(eval_core.evaluate("/workspace/output/报价表.xlsx")))',
    ]
    p_v1 = subprocess.run(cmd_v1, capture_output=True, timeout=90)
    assert p_v1.returncode == 0
    recalc_score = score_checks(rubric, json.loads(p_v1.stdout.decode('utf-8')))
    assert recalc_score['score'] == 100.0, f'Uncached formula recalc failed V1 verifier: {recalc_score}'

    return {'historical_runs_all_100': True, 'formula_recalc_v1_score': recalc_score['score']}


def main() -> None:
    rel = json.loads((ROOT / 'data' / 'office' / 'file-release-2.0.json').read_text(encoding='utf-8'))
    from off_h_specs import OFF_H_SPECS
    holdout = json.loads((ROOT / 'private-holdout' / 'office-files-2.0.holdout.json').read_text(encoding='utf-8'))
    verify_cryptographic_contracts(rel, holdout)
    print('CRYPTO_AND_SCHEMA_OK')

    all_specs = {**public_specs(), **OFF_H_SPECS}
    entry_map = {c['id']: c for c in (rel['cases'] + holdout['cases'])}

    scratch = STORAGE / 'test-scratch' / f'verify20-{uuid4().hex[:8]}'
    scratch.mkdir(parents=True, exist_ok=True)
    try:
        tasks = [(cid, entry_map[cid], all_specs[cid], scratch) for cid in sorted(all_specs)]
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(run_single_v2_case, tasks))
        failures = [r for r in results if not r['ok']]
        for r in results:
            if not r['ok']:
                print('FAIL:', json.dumps(r, ensure_ascii=False))
        v2_009_res = verify_off_v2_009_and_recalc(rel, scratch)
        print(json.dumps({
            'verifiedV2Cases': len(results),
            'passedAllPositiveAndNegative': len(results) - len(failures),
            'failures': failures,
            'offV2009AndRecalc': v2_009_res,
        }, ensure_ascii=False, indent=2))
        if failures:
            raise SystemExit(1)
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


if __name__ == '__main__':
    main()
