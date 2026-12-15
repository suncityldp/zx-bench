"""Build immutable ZXBench Office Files 2.0 (formal-2.0) and private holdout packages.

Historical directories (office-files-1.0..1.2, file-expansion-v2, file-formulas-v1, runs/)
and data/office/file-release-1.2.json are treated as strictly read-only.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'private-holdout'))

from office_storage import STORAGE, ensure_target  # noqa: E402
from office_v2_builders.off_r_specs_a import OFF_R_SPECS_A  # noqa: E402
from office_v2_builders.off_r_specs_b import OFF_R_SPECS_B  # noqa: E402
from office_v2_builders.off_e_specs_a import OFF_E_SPECS_A  # noqa: E402
from office_v2_builders.off_e_specs_b import OFF_E_SPECS_B  # noqa: E402
from off_h_specs import OFF_H_SPECS  # noqa: E402

V1_IMAGE_ID = 'sha256:76bf508dffecc441beab9f28cf964995129dcc66895ac551b8c68c74efbe792b'
CALC2_IMAGE_ID = 'sha256:e9ca65c7e93305ca94f265d7b8ef3d14eba3f076a5a1a75ca3dbe745dd4af601'
V2_IMAGE_TAG = 'zxbench/office-files:2'
V2_IMAGE_ID = 'sha256:1ae282976f002726ffd4c53394d3a041c1d7faa7d89794a37b5c4dfd34c04430'
PARENT_RELEASE_SHA256 = '0c53db5c5ff931e6e50e4a02692b1b98cd3e59a140815c53d2ad8ba8cfe71f16'

OFF_V2_KEPT = (
    'OFF-V2-001', 'OFF-V2-002', 'OFF-V2-006', 'OFF-V2-008', 'OFF-V2-009',
    'OFF-V2-010', 'OFF-V2-013', 'OFF-V2-014', 'OFF-V2-018', 'OFF-V2-020',
    'OFF-V2-021', 'OFF-V2-022', 'OFF-V2-023', 'OFF-V2-025', 'OFF-V2-026',
    'OFF-V2-028', 'OFF-V2-034',
)
OFF_XL_KEPT = ('OFF-XL-005', 'OFF-XL-006')
OFF_N_KEPT = ('OFF-N-003', 'OFF-N-007', 'OFF-N-011', 'OFF-N-013', 'OFF-N-016', 'OFF-N-031')

DIFFICULTY_MAP: dict[str, str] = {
    # easy (12 = 20%)
    **{k: 'easy' for k in (
        'OFF-V2-002', 'OFF-V2-006', 'OFF-V2-008', 'OFF-V2-010', 'OFF-V2-034',
        'OFF-E-007',
        'OFF-R-001', 'OFF-R-009', 'OFF-R-010', 'OFF-R-014', 'OFF-R-019', 'OFF-R-028',
    )},
    # medium (24 = 40%)
    **{k: 'medium' for k in (
        'OFF-V2-001', 'OFF-V2-009', 'OFF-V2-013', 'OFF-V2-018', 'OFF-V2-020', 'OFF-V2-026',
        'OFF-XL-005', 'OFF-XL-006',
        'OFF-N-003', 'OFF-N-007', 'OFF-N-016', 'OFF-N-031',
        'OFF-E-002', 'OFF-E-004', 'OFF-E-008',
        'OFF-R-002', 'OFF-R-004', 'OFF-R-006', 'OFF-R-008', 'OFF-R-012',
        'OFF-R-015', 'OFF-R-022', 'OFF-R-023', 'OFF-R-026',
    )},
    # hard (18 = 30%)
    **{k: 'hard' for k in (
        'OFF-V2-014', 'OFF-V2-021', 'OFF-V2-022', 'OFF-V2-025',
        'OFF-N-011', 'OFF-N-013',
        'OFF-E-001', 'OFF-E-005', 'OFF-E-009',
        'OFF-R-017', 'OFF-R-018', 'OFF-R-020', 'OFF-R-021', 'OFF-R-024',
        'OFF-R-025', 'OFF-R-027', 'OFF-R-029', 'OFF-R-030',
    )},
    # adversarial (6 = 10%)
    **{k: 'adversarial' for k in (
        'OFF-V2-023', 'OFF-V2-028',
        'OFF-E-003', 'OFF-E-006', 'OFF-E-010', 'OFF-E-011',
    )},
}

OFF_E_ONET_BINDINGS: dict[str, int] = {
    'OFF-E-001': 2537,
    'OFF-E-002': 21516,
    'OFF-E-003': 15414,
    'OFF-E-004': 16150,
    'OFF-E-005': 16150,
    'OFF-E-006': 21466,
    'OFF-E-007': 2486,
    'OFF-E-008': 15414,
    'OFF-E-009': 2486,
    'OFF-E-010': 21516,
    'OFF-E-011': 16150,
}

OFF_V2_028_ADDENDUM = (
    '\n\n> 交付路径补充说明：本任务在 `overlay-root` 模式下将 `/input` 叠加以 `/output/input` '
    '为根的工作树进行校验；在最终脚本中生成或更新 `archive_out/` 产物（如 '
    '`archive_manifest.json`、`archive_report.md` 及归档桶文件）时，请写入 '
    '`/output/input/workspace/archive_out/...` 对应相对路径，不要修改 `/input` 只读输入。\n'
)

OFF_XL_006_ADDENDUM = (
    '\n\n口径补充说明：员工欠款余额（DEBT，J列）按“上期/期初欠款 + 本期新增借款/挂账（ADDITIONS，H列）'
    ' - 本期工资扣回/还款（DEDUCTIONS，G列）”滚动计算，即 ADDITIONS 增加欠款余额，DEDUCTIONS 减少欠款余额。\n'
)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def write_lf_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('w', encoding='utf-8', newline='\n') as f:
        f.write(text.replace('\r\n', '\n'))


def write_lf_json(path: Path, obj: object, indent: int | None = 2) -> str:
    raw = json.dumps(obj, ensure_ascii=False, indent=indent) + '\n'
    write_lf_text(path, raw)
    return sha256_file(path)


def patch_off_v2_009_eval_core(eval_core_path: Path) -> None:
    """Normalize OFF-V2-009 modules 4 & 5 to match literal aliases in 报价内容.md."""
    src = eval_core_path.read_text(encoding='utf-8')
    helper = (
        '\n\ndef _canon_module_name(name: str) -> str:\n'
        '    s = str(name or "").strip().replace("**", "")\n'
        '    if any(k in s for k in ("数据平台与报告", "健康数据平台与分析", "数据平台与分析")):\n'
        '        return "四、数据平台与报告"\n'
        '    if any(k in s for k in ("增值运营服务", "增值服务与运营保障", "增值服务与运营")):\n'
        '        return "五、增值运营服务"\n'
        '    return s\n'
    )
    assert '_canon_module_name' not in src, 'OFF-V2-009 eval_core already patched'
    anchor = 'def _read_all_rows(ws):'
    assert anchor in src, 'Could not find _read_all_rows target in OFF-V2-009 eval_core.py'
    src = src.replace(anchor, helper.lstrip('\n') + '\n\n' + anchor, 1)
    old_expand = (
        '            if mod_val and str(mod_val).strip():\n'
        '                current_mod = str(mod_val).strip().replace("**", "")'
    )
    new_expand = (
        '            if mod_val and str(mod_val).strip():\n'
        '                current_mod = _canon_module_name(str(mod_val))'
    )
    assert old_expand in src, 'Could not find _expand_modules target in OFF-V2-009 eval_core.py'
    src = src.replace(old_expand, new_expand, 1)

    old_sum = (
        '                cat_str = str(r[0] or "").strip().replace("**", "")\n'
    )
    new_sum = (
        '                cat_str = _canon_module_name(str(r[0] or ""))\n'
    )
    assert old_sum in src, 'Could not find summary_subtotals target in OFF-V2-009 eval_core.py'
    src = src.replace(old_sum, new_sum, 1)
    write_lf_text(eval_core_path, src)


def rehash_public_files(case_dir: Path, manifest: dict) -> None:
    new_files: dict[str, str] = {}
    for name in sorted(manifest['files'].keys()):
        target = case_dir / 'public' / name
        if not target.is_file():
            raise FileNotFoundError(f'Missing public file {target}')
        new_files[name] = sha256_file(target)
    manifest['files'] = new_files


def rehash_verifier_files(case_dir: Path, manifest: dict) -> None:
    new_vfiles: dict[str, str] = {}
    for name in sorted(manifest.get('verifierFiles', {}).keys()):
        target = case_dir / 'private' / name
        if not target.is_file():
            raise FileNotFoundError(f'Missing verifier file {target}')
        new_vfiles[name] = sha256_file(target)
    manifest['verifierFiles'] = new_vfiles


def generate_all_public_assets_in_docker(targets: list[tuple[str, str, Path]]) -> None:
    """Execute generatePublicFilesCode for OFF-E and OFF-H cases inside zxbench/office-files:2."""
    rel_mounts: list[str] = []
    # Write a container-side runner script into /tmp via stdin
    plan = []
    for kind, cid, pub_dir in targets:
        if pub_dir.exists():
            shutil.rmtree(pub_dir)
        pub_dir.mkdir(parents=True, exist_ok=True)
        ensure_target(pub_dir)
        rel_sub = pub_dir.relative_to(STORAGE).as_posix()
        plan.append({'kind': kind, 'cid': cid, 'out': '/storage/' + rel_sub})

    driver = f"""
import json, pathlib, sys
sys.path.insert(0, '/opt/zxlib')
sys.path.insert(0, '/opt/holdout')
from office_v2_builders.off_e_specs_a import OFF_E_SPECS_A
from office_v2_builders.off_e_specs_b import OFF_E_SPECS_B
from off_h_specs import OFF_H_SPECS

specs = {{'E': {{**OFF_E_SPECS_A, **OFF_E_SPECS_B}}, 'H': OFF_H_SPECS}}
plan = {json.dumps(plan, ensure_ascii=False)}
for item in plan:
    spec = specs[item['kind']][item['cid']]
    out_dir = pathlib.Path(item['out'])
    out_dir.mkdir(parents=True, exist_ok=True)
    gen = spec['generatePublicFilesCode']
    if callable(gen):
        gen(out_dir)
    else:
        g = {{'PUBLIC_DIR': str(out_dir), '__name__': '__main__'}}
        exec(compile(gen, item['cid'] + '-gen', 'exec'), g)
print('GENERATED_OK', len(plan))
"""
    cmd = [
        'docker', 'run', '--rm', '--pull', 'never', '--network', 'none',
        '--mount', f'type=bind,src={(ROOT / "scripts").resolve()},dst=/opt/zxlib,readonly',
        '--mount', f'type=bind,src={(ROOT / "private-holdout").resolve()},dst=/opt/holdout,readonly',
        '--mount', f'type=bind,src={STORAGE.resolve()},dst=/storage',
        '--env', 'PYTHONDONTWRITEBYTECODE=1',
        '--env', 'PYTHONPATH=/opt/zxlib:/opt/holdout',
        '--interactive',
        V2_IMAGE_ID,
        'python3', '-',
    ]
    proc = subprocess.run(cmd, input=driver.encode('utf-8'), capture_output=True, timeout=300)
    if proc.returncode != 0:
        raise RuntimeError(f'Docker public asset generation failed:\n{proc.stdout.decode(errors="replace")}\n{proc.stderr.decode(errors="replace")}')
    print(proc.stdout.decode('utf-8').strip())


def finalize_case_rubric(case_dir: Path, manifest_sha: str, rubric_data: dict) -> dict:
    rubric = dict(rubric_data)
    rubric['manifestSha256'] = manifest_sha
    rubric_path = case_dir / 'private' / 'rubric.json'
    rub_sha = write_lf_json(rubric_path, rubric, indent=2)
    checks_sum = sum(int(v) for v in rubric['checks'].values())
    bp = int(rubric.get('blankPasses', 0))
    return {
        'file': rubric_path.relative_to(STORAGE).as_posix(),
        'sha256': rub_sha,
        'possible': checks_sum - bp,
    }


def main() -> None:
    counts: dict[str, int] = {'easy': 0, 'medium': 0, 'hard': 0, 'adversarial': 0}
    for v in DIFFICULTY_MAP.values():
        counts[v] += 1
    assert len(DIFFICULTY_MAP) == 60, f'Expected 60 cases, got {len(DIFFICULTY_MAP)}'
    assert counts == {'easy': 12, 'medium': 24, 'hard': 18, 'adversarial': 6}, f'Bad difficulty counts: {counts}'

    v2_lib_sha = sha256_file(ROOT / 'scripts' / 'office_v2_lib.py')
    rel_12 = json.loads((ROOT / 'data' / 'office' / 'file-release-1.2.json').read_text(encoding='utf-8'))
    rel_12_by_id = {c['id']: c for c in rel_12['cases']}
    sources_12 = json.loads((STORAGE / rel_12['sourcesFile']).read_text(encoding='utf-8'))
    occ_12 = json.loads((STORAGE / rel_12['frequencyFile']).read_text(encoding='utf-8'))

    release_dir = ensure_target(STORAGE / 'releases' / 'office-files-2.0')
    if release_dir.exists():
        shutil.rmtree(release_dir)
    cases_dir = ensure_target(release_dir / 'cases')
    cases_dir.mkdir(parents=True)

    holdout_dir = ensure_target(STORAGE / 'holdout' / 'office-files-2.0-private')
    if holdout_dir.exists():
        shutil.rmtree(holdout_dir)
    holdout_cases_dir = ensure_target(holdout_dir / 'cases')
    holdout_cases_dir.mkdir(parents=True)

    all_r = {**OFF_R_SPECS_A, **OFF_R_SPECS_B}
    all_e = {**OFF_E_SPECS_A, **OFF_E_SPECS_B}

    # Pre-generate all public binary inputs for OFF-E (11) and OFF-H (6) inside zxbench/office-files:2
    gen_targets: list[tuple[str, str, Path]] = []
    for cid in sorted(all_e):
        gen_targets.append(('E', cid, cases_dir / cid / 'public'))
    for cid in sorted(OFF_H_SPECS):
        gen_targets.append(('H', cid, holdout_cases_dir / cid / 'public'))
    generate_all_public_assets_in_docker(gen_targets)

    release_cases: list[dict] = []
    sources_20: dict[str, dict] = {}

    # 1. Retained OFF-V2 (17)
    for cid in OFF_V2_KEPT:
        old_entry = rel_12_by_id[cid]
        src_case = STORAGE / old_entry['directory']
        dst_case = cases_dir / cid
        shutil.copytree(src_case, dst_case)
        manifest = json.loads((dst_case / 'manifest.json').read_text(encoding='utf-8'))
        manifest['formalEligible'] = True
        if str(manifest.get('expectedArtifact') or '').lower().endswith('.xlsx'):
            manifest['preRecalculateXlsx'] = True
            manifest['calcImage'] = V2_IMAGE_ID
        if cid == 'OFF-V2-009':
            patch_off_v2_009_eval_core(dst_case / 'private' / 'tests' / 'grading' / 'eval_core.py')
            rehash_verifier_files(dst_case, manifest)
        if cid == 'OFF-V2-028':
            prompt_p = dst_case / 'public' / '任务说明.md'
            prompt_p.write_text(prompt_p.read_text(encoding='utf-8').rstrip() + OFF_V2_028_ADDENDUM, encoding='utf-8', newline='\n')
            rehash_public_files(dst_case, manifest)
        m_sha = write_lf_json(dst_case / 'manifest.json', manifest, indent=2)
        rub_data = json.loads((STORAGE / old_entry['rubric']['file']).read_text(encoding='utf-8'))
        rub_entry = finalize_case_rubric(dst_case, m_sha, rub_data)
        release_cases.append({
            'id': cid,
            'title': old_entry['title'],
            'directory': dst_case.relative_to(STORAGE).as_posix(),
            'manifestSha256': m_sha,
            'rubric': rub_entry,
            'verifierImageId': V1_IMAGE_ID,
            'difficulty': DIFFICULTY_MAP[cid],
            'sourceDifficulty': old_entry.get('sourceDifficulty', old_entry['difficulty']),
            'split': 'historical',
        })
        sources_20[cid] = sources_12[cid]

    # 2. Retained OFF-XL (2)
    for cid in OFF_XL_KEPT:
        old_entry = rel_12_by_id[cid]
        src_case = STORAGE / old_entry['directory']
        dst_case = cases_dir / cid
        shutil.copytree(src_case, dst_case)
        manifest = json.loads((dst_case / 'manifest.json').read_text(encoding='utf-8'))
        manifest['formalEligible'] = True
        if cid == 'OFF-XL-006':
            dict_p = dst_case / 'public' / '数据字典.md'
            dict_p.write_text(dict_p.read_text(encoding='utf-8').rstrip() + OFF_XL_006_ADDENDUM, encoding='utf-8', newline='\n')
            rehash_public_files(dst_case, manifest)
        m_sha = write_lf_json(dst_case / 'manifest.json', manifest, indent=2)
        rub_data = json.loads((STORAGE / old_entry['rubric']['file']).read_text(encoding='utf-8'))
        rub_entry = finalize_case_rubric(dst_case, m_sha, rub_data)
        release_cases.append({
            'id': cid,
            'title': old_entry['title'],
            'directory': dst_case.relative_to(STORAGE).as_posix(),
            'manifestSha256': m_sha,
            'rubric': rub_entry,
            'verifierImageId': CALC2_IMAGE_ID,
            'difficulty': DIFFICULTY_MAP[cid],
            'sourceDifficulty': old_entry.get('sourceDifficulty', old_entry['difficulty']),
            'split': 'historical',
        })
        sources_20[cid] = sources_12[cid]

    # 3. Retained OFF-N (6)
    for cid in OFF_N_KEPT:
        old_entry = rel_12_by_id[cid]
        src_case = STORAGE / old_entry['directory']
        dst_case = cases_dir / cid
        shutil.copytree(src_case, dst_case)
        manifest = json.loads((dst_case / 'manifest.json').read_text(encoding='utf-8'))
        manifest['formalEligible'] = True
        if manifest.get('verifierArgument') == 'business-table':
            manifest['preRecalculateXlsx'] = True
            manifest['calcImage'] = V2_IMAGE_ID
        m_sha = write_lf_json(dst_case / 'manifest.json', manifest, indent=2)
        rub_data = json.loads((STORAGE / old_entry['rubric']['file']).read_text(encoding='utf-8'))
        rub_entry = finalize_case_rubric(dst_case, m_sha, rub_data)
        release_cases.append({
            'id': cid,
            'title': old_entry['title'],
            'directory': dst_case.relative_to(STORAGE).as_posix(),
            'manifestSha256': m_sha,
            'rubric': rub_entry,
            'verifierImageId': old_entry['verifierImageId'],
            'difficulty': DIFFICULTY_MAP[cid],
            'sourceDifficulty': old_entry.get('sourceDifficulty', 'preregistered'),
            'split': 'historical',
        })
        sources_20[cid] = sources_12[cid]

    # 4. Upgraded OFF-R (24 -> deterministic-office-v2)
    for cid in sorted(all_r):
        old_entry = rel_12_by_id[cid]
        spec = all_r[cid]
        src_case = STORAGE / old_entry['directory']
        dst_case = cases_dir / cid
        (dst_case / 'public').mkdir(parents=True)
        (dst_case / 'private').mkdir(parents=True)
        shutil.copytree(src_case / 'public', dst_case / 'public', dirs_exist_ok=True)
        prompt_p = dst_case / 'public' / '任务说明.md'
        suffix = spec.get('promptSuffix', '').strip()
        if suffix:
            prompt_p.write_text(prompt_p.read_text(encoding='utf-8').rstrip() + '\n\n' + suffix + '\n', encoding='utf-8', newline='\n')

        public_hashes = {p.name: sha256_file(p) for p in sorted((dst_case / 'public').iterdir()) if p.is_file()}
        verify_py = spec['verifyPy'].replace("'/lib'", "'/opt/zxlib'").replace('"/lib"', '"/opt/zxlib"')
        verify_p = dst_case / 'private' / 'verify.py'
        write_lf_text(verify_p, verify_py.rstrip() + '\n')

        manifest: dict = {
            'policy': 'snapshot',
            'suite': 'office-file-v2',
            'caseId': cid,
            'contract': f'{cid}-office-2.0',
            'formalEligible': True,
            'upstream': 'ZXBench',
            'verifierArgument': 'deterministic-office-v2',
            'inspectorImage': V2_IMAGE_ID,
            'calcImage': V2_IMAGE_ID,
            'v2LibSha256': v2_lib_sha,
            'expectedArtifact': spec['expectedArtifact'],
            'files': public_hashes,
            'verifierFiles': {'verify.py': sha256_file(verify_p)},
        }
        if spec.get('expectedArtifacts'):
            manifest['expectedArtifacts'] = list(spec['expectedArtifacts'])
        if str(spec['expectedArtifact']).lower().endswith('.xlsx') or any(str(x).lower().endswith('.xlsx') for x in spec.get('expectedArtifacts') or []):
            manifest['preRecalculateXlsx'] = True

        m_sha = write_lf_json(dst_case / 'manifest.json', manifest, indent=2)
        rub_entry = finalize_case_rubric(dst_case, m_sha, {
            'caseId': cid,
            'manifestSha256': m_sha,
            'checks': dict(spec['rubricChecks']),
            'blankPasses': 0,
        })
        release_cases.append({
            'id': cid,
            'title': old_entry['title'],
            'directory': dst_case.relative_to(STORAGE).as_posix(),
            'manifestSha256': m_sha,
            'rubric': rub_entry,
            'verifierImageId': V2_IMAGE_ID,
            'difficulty': DIFFICULTY_MAP[cid],
            'sourceDifficulty': 'deterministic-v2-upgrade',
            'split': 'development',
        })
        sources_20[cid] = {
            **sources_12[cid],
            'modifications': 'Upgraded from LLM panel grading to deterministic-office-v2 with recalculation, counterfactual, and visual layout checks.',
        }

    # Helper for OFF-E & OFF-H packaging
    def build_generated_case(cid: str, spec: dict, dst_case: Path, contract_prefix: str, difficulty: str) -> tuple[str, dict]:
        (dst_case / 'private').mkdir(parents=True, exist_ok=True)
        write_lf_text(dst_case / 'public' / '任务说明.md', spec['promptMd'].rstrip() + '\n')
        write_lf_text(dst_case / 'public' / '数据字典.md', spec['dictMd'].rstrip() + '\n')
        # Ensure flat public directory
        for item in (dst_case / 'public').iterdir():
            assert item.is_file(), f'Nested non-file item in {cid}/public: {item}'
        public_hashes = {p.name: sha256_file(p) for p in sorted((dst_case / 'public').iterdir()) if p.is_file()}

        verify_py = spec['verifyPy'].replace("'/lib'", "'/opt/zxlib'").replace('"/lib"', '"/opt/zxlib"')
        verify_p = dst_case / 'private' / 'verify.py'
        write_lf_text(verify_p, verify_py.rstrip() + '\n')

        artifacts = list(spec.get('expectedArtifacts') or [spec['expectedArtifact']])
        manifest: dict = {
            'policy': 'snapshot',
            'suite': 'office-file-v2',
            'caseId': cid,
            'contract': f'{cid}-{contract_prefix}',
            'formalEligible': True,
            'upstream': 'ZXBench',
            'verifierArgument': 'deterministic-office-v2',
            'inspectorImage': V2_IMAGE_ID,
            'calcImage': V2_IMAGE_ID,
            'v2LibSha256': v2_lib_sha,
            'expectedArtifact': spec['expectedArtifact'],
            'files': public_hashes,
            'verifierFiles': {'verify.py': sha256_file(verify_p)},
        }
        if spec.get('expectedArtifacts'):
            manifest['expectedArtifacts'] = artifacts
        if any(a.lower().endswith('.xlsx') for a in artifacts):
            manifest['preRecalculateXlsx'] = True

        m_sha = write_lf_json(dst_case / 'manifest.json', manifest, indent=2)
        rub_entry = finalize_case_rubric(dst_case, m_sha, {
            'caseId': cid,
            'manifestSha256': m_sha,
            'checks': dict(spec['rubricChecks']),
            'blankPasses': 0,
        })
        return m_sha, rub_entry

    # 5. New Complex OFF-E (11)
    for cid in sorted(all_e):
        spec = all_e[cid]
        dst_case = cases_dir / cid
        m_sha, rub_entry = build_generated_case(cid, spec, dst_case, 'office-2.0', DIFFICULTY_MAP[cid])
        release_cases.append({
            'id': cid,
            'title': spec['title'],
            'directory': dst_case.relative_to(STORAGE).as_posix(),
            'manifestSha256': m_sha,
            'rubric': rub_entry,
            'verifierImageId': V2_IMAGE_ID,
            'difficulty': DIFFICULTY_MAP[cid],
            'sourceDifficulty': 'preregistered',
            'split': 'development',
        })
        sources_20[cid] = {
            'source': 'ZXBench',
            'authorship': 'Original multi-format complex enterprise office engineering scenario (docx/pptx/pdf/multi-deliverable deterministic-office-v2).',
        }

    # 6. Private Holdouts OFF-H (6, strictly outside formal-2.0 public release)
    holdout_cases: list[dict] = []
    for cid in sorted(OFF_H_SPECS):
        spec = OFF_H_SPECS[cid]
        dst_case = holdout_cases_dir / cid
        m_sha, rub_entry = build_generated_case(cid, spec, dst_case, 'holdout-2.0', spec['difficulty'])
        holdout_cases.append({
            'id': cid,
            'title': spec['title'],
            'directory': dst_case.relative_to(STORAGE).as_posix(),
            'manifestSha256': m_sha,
            'rubric': rub_entry,
            'verifierImageId': V2_IMAGE_ID,
            'difficulty': spec['difficulty'],
            'occupationTaskId': int(spec['occupationTaskKey']),
            'split': 'private_holdout',
        })

    # Copy license & write occupations.json, sources.json, NOTICE.md
    wb_license = STORAGE / 'releases' / 'office-files-1.2' / 'Tencent-WorkBuddy-LICENSE.txt'
    if wb_license.is_file():
        shutil.copyfile(wb_license, release_dir / 'Tencent-WorkBuddy-LICENSE.txt')

    occ_20 = dict(occ_12)
    kept_or_new_ids = {c['id'] for c in release_cases}
    bindings = {k: v for k, v in occ_12['bindings'].items() if k in kept_or_new_ids}
    for cid, tid in OFF_E_ONET_BINDINGS.items():
        assert str(tid) in occ_20['tasks'], f'O*NET task {tid} not in occupations.json'
        bindings[cid] = tid
    assert set(bindings.keys()) == kept_or_new_ids, f'Binding mismatch: {set(bindings.keys()) ^ kept_or_new_ids}'
    occ_20['bindings'] = dict(sorted(bindings.items()))
    freq_sha = write_lf_json(release_dir / 'occupations.json', occ_20, indent=2)

    sources_sha = write_lf_json(release_dir / 'sources.json', dict(sorted(sources_20.items())), indent=2)

    notice = (
        '# 办公文件专项 2.0 来源说明\n\n'
        'ZXBench Office Files 2.0 (`formal-2.0`) 保留 25 道真实办公文件历史题目（17 道 `OFF-V2`、2 道 `OFF-XL`、'
        '6 道 `OFF-N`），剔除 11 道无实际 Office/PDF 文件产出的旧题，引入 11 道复杂多源企业文档工程题（`OFF-E-001`–`OFF-E-011`），'
        '并将全部 24 道 `OFF-R` 题目由双模型主观盲审升级为 `deterministic-office-v2` 容器化重算与版面物理校验。\n\n'
        '- 保留的 `OFF-N-031` 与 `OFF-XL-005`/`OFF-XL-006` 改编自 SpreadsheetBench，按 CC BY-SA 4.0 分发；'
        '17 道保留的 `OFF-V2` 来自腾讯 WorkBuddy Bench Office v1.0（见 `Tencent-WorkBuddy-LICENSE.txt`）。\n'
        '- 岗位任务频率依据来自 O*NET® 31.0 数据库；难易度按 12 easy / 24 medium / 18 hard / 6 adversarial 严格对齐方法论目标。\n'
    )
    write_lf_text(release_dir / 'NOTICE.md', notice)

    release_obj = {
        'version': 'ZXBench Office Files 2.0',
        'scoring': 'office-fixed-checks-v2',
        'includedInOverallScore': False,
        'candidateImage': V2_IMAGE_TAG,
        'candidateImageId': V2_IMAGE_ID,
        'parentReleaseSha256': PARENT_RELEASE_SHA256,
        'frequencySha256': freq_sha,
        'frequencyFile': 'releases/office-files-2.0/occupations.json',
        'sourcesFile': 'releases/office-files-2.0/sources.json',
        'sourcesSha256': sources_sha,
        'cases': release_cases,
        'selection': (
            '60 formal-2.0 cases: 17 Office-anchored OFF-V2 + 2 OFF-XL + 6 OFF-N retained; '
            '24 OFF-R upgraded to deterministic-office-v2; 11 new OFF-E multi-format enterprise tasks. '
            'Strict 12/24/18/6 (20%/40%/30%/10%) difficulty stratification and batch-isolated first-attempt scoring.'
        ),
        'calibrationSummary': {'paired': 0, 'anchors': 0, 'challenge': 0},
        'calibrationRuns': {},
        'separateCases': [],
    }
    rel_sha = write_lf_json(release_dir / 'release.json', release_obj, indent=2)
    repo_rel_path = ROOT / 'data' / 'office' / 'file-release-2.0.json'
    repo_rel_sha = write_lf_json(repo_rel_path, release_obj, indent=2)
    assert rel_sha == repo_rel_sha

    # Gitignored private holdout manifest
    holdout_manifest = ROOT / 'private-holdout' / 'office-files-2.0.holdout.json'
    h_sha = write_lf_json(holdout_manifest, {
        'version': 'ZXBench Office Files 2.0 Private Holdout',
        'parentReleaseSha256': repo_rel_sha,
        'candidateImage': V2_IMAGE_TAG,
        'candidateImageId': V2_IMAGE_ID,
        'cases': holdout_cases,
    }, indent=2)

    # Holdout companion manifest under storage too
    write_lf_json(holdout_dir / 'release.json', json.loads(holdout_manifest.read_text(encoding='utf-8')), indent=2)

    print(json.dumps({
        'status': 'OK',
        'casesCount': len(release_cases),
        'holdoutCount': len(holdout_cases),
        'difficultyCounts': counts,
        'releasePath': str(repo_rel_path),
        'releaseSha256': repo_rel_sha,
        'holdoutSha256': h_sha,
        'v2LibSha256': v2_lib_sha,
    }, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
