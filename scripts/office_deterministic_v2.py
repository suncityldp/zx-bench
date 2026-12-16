"""Execute deterministic + recalculation + visual layout verification inside an isolated container."""
import json
import shutil
import subprocess
from pathlib import Path

from office_storage import ROOT
from office_run_packet import sha


def grade_deterministic_v2(case: Path, directory: Path, manifest: dict, context: dict, verifier_image_id: str | None = None) -> dict:
    private = case / 'private'
    for name, expected in manifest['verifierFiles'].items():
        if sha(private / name) != expected:
            raise ValueError('Deterministic office verifier file changed: ' + name)

    lib_path = ROOT / 'scripts' / 'office_v2_lib.py'
    if manifest.get('v2LibSha256') and sha(lib_path) != manifest['v2LibSha256']:
        raise ValueError('Frozen office_v2_lib.py differs from release contract')

    image = verifier_image_id or manifest.get('inspectorImage') or manifest.get('verifierImageId')
    if not image:
        image = subprocess.check_output(['docker', 'image', 'inspect', '--format', '{{.Id}}', 'zxbench/office-files:2'], text=True).strip()

    work_sub = directory / 'verifier-submitted'
    if work_sub.exists():
        shutil.rmtree(work_sub)
    shutil.copytree(directory / 'receipt' / 'artifacts', work_sub)

    cmd = [
        'docker', 'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only',
        '--user', '65534:65534', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '--memory', '1500m', '--pids-limit', '128', '--cpus', '2',
        '--tmpfs', '/tmp:rw,nosuid,size=512m', '--workdir', '/tmp',
        '--env', 'HOME=/tmp', '--env', 'PYTHONPATH=/opt/zxlib',
        '--mount', f'type=bind,src={lib_path.parent.resolve()},dst=/opt/zxlib,readonly',
        '--mount', f'type=bind,src={private.resolve()},dst=/contract,readonly',
        '--mount', f'type=bind,src={(case / "public").resolve()},dst=/materials,readonly',
        '--mount', f'type=bind,src={work_sub.resolve()},dst=/submitted,readonly',
        image, 'python3', '-B', '/contract/verify.py',
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    (directory / 'verifier.stderr').write_text(proc.stderr, encoding='utf-8')
    if proc.returncode != 0:
        raise RuntimeError(f'Office deterministic v2 verifier failed (rc={proc.returncode}): {proc.stderr[-1500:]}')

    raw = json.loads(proc.stdout)
    (directory / 'source-evaluation.json').write_text(proc.stdout, encoding='utf-8')
    checks = raw.get('checks') or []
    if not checks or any(type(c.get('passed')) is not bool for c in checks):
        raise ValueError('Office deterministic v2 verifier returned invalid checks')

    items = [{'id': c['name'], 'decision': 'pass' if c['passed'] else 'fail', 'kind': 'source-check'} for c in checks]
    items.append({'id': 'public-inputs', 'decision': context['sourceRunInputIntegrity'], 'kind': 'input-integrity'})
    pre_fail = any(not c.get('passed', True) for c in raw.get('preflight_checks', []))
    gate_fail = bool(raw.get('scoring', {}).get('output_gate_failures'))
    overall = 'fail' if (pre_fail or gate_fail or any(r['decision'] == 'fail' for r in items)) else 'pass'
    return {
        'caseId': manifest['caseId'],
        'requirements': items,
        'overallAcceptance': overall,
        'verifierImageId': image,
        'sourceResultSha256': sha(directory / 'source-evaluation.json'),
        'formalEligible': False,
    }
