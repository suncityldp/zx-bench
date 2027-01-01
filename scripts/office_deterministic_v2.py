"""Execute deterministic + recalculation + visual layout verification inside an isolated container."""
import json
import shutil
import subprocess
from pathlib import Path

from office_storage import ROOT
from office_run_packet import sha


import hashlib

SCORING_VERSION = 'scoring14.20261231.1'
PROFILE_SHA256 = '2e12e1d8c929683af3ca56b22a29e6af51fa6362bb1f1b77a5523a29d7380e75'
TARGETS = frozenset('OFF-R-' + n for n in '001 014 015 018 020 021 022 025 027 028'.split())

def _code_digest(p):
    return hashlib.sha256(p.read_bytes().replace(b'\r\n', b'\n')).hexdigest()

def _profile(case, manifest, image):
    task = manifest['caseId']
    if task not in TARGETS:
        return None
    root = ROOT / 'scripts' / 'office_scoring14'
    if _code_digest(root / 'profile.json') != PROFILE_SHA256:
        raise ValueError('Office scoring profile mismatch')
    profile = json.loads((root / 'profile.json').read_bytes())
    if profile['version'] != SCORING_VERSION:
        raise ValueError('Office scoring profile version mismatch')
    packet = sha(case / 'manifest.json')
    spec = profile['tasks'][task].get(packet)
    if not spec:
        # Explicit pre-2.1 archives retain their historical contract. Never silently downgrade 2.1.
        if 'office-files-2.0' in case.parts:
            return None
        raise ValueError('Unregistered office packet for scoring14: ' + task)
    if manifest != json.loads((case / 'manifest.json').read_bytes()):
        raise ValueError('Office packet data differs from manifest')
    if sha(case / 'private' / 'rubric.json') != spec['rubric'] or image != spec['image']:
        raise ValueError('Office scoring rubric or image mismatch')
    for file, digest in profile['files'].items():
        if _code_digest(root / file) != digest:
            raise ValueError('Office scoring code mismatch: ' + file)
    return dict(spec, manifestSha256=packet)

def _save_dual(directory, task, payload, spec):
    original, current = payload['original'], payload['current']
    for result in (original, current):
        checks = result.get('checks') or []
        if (sorted(c.get('name', '') for c in checks) != sorted(spec['checks'])
                or any(type(c.get('passed')) is not bool for c in checks)):
            raise ValueError('Office scoring criteria no longer match the frozen rubric')
    original_file = directory / 'source-evaluation.original.json'
    with original_file.open('x', encoding='utf-8', newline='\n') as f:
        json.dump(original, f, ensure_ascii=False, allow_nan=False)
    stamp = dict(scoringVersion=SCORING_VERSION, scoringProfileSha256=PROFILE_SHA256,
                 originalSourceResultSha256=sha(original_file))
    current['scoringRevision'] = dict(stamp, caseId=task, manifestSha256=spec['manifestSha256'],
                                      rubricSha256=spec['rubric'], evidence=payload['evidence'])
    with (directory / 'source-evaluation.json').open('x', encoding='utf-8', newline='\n') as f:
        json.dump(current, f, ensure_ascii=False, allow_nan=False)
    return current, stamp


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

    spec = _profile(case, manifest, image)
    if spec and any((directory / name).exists() for name in
                    ('source-evaluation.original.json', 'source-evaluation.json', 'first-evaluation.json')):
        raise FileExistsError('New office verdicts require a fresh attempt directory')
    entry = (['/opt/zxlib/office_scoring14/entry.py',manifest['caseId']]
             if spec else ['/contract/verify.py'])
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
        image, 'python3', '-B', *entry,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', timeout=180)
    (directory / 'verifier.stderr').write_text(proc.stderr, encoding='utf-8')
    if proc.returncode != 0:
        raise RuntimeError(f'Office deterministic v2 verifier failed (rc={proc.returncode}): {proc.stderr[-1500:]}')

    raw = json.loads(proc.stdout)
    stamp = {}
    if spec:
        raw, stamp = _save_dual(directory, manifest['caseId'], raw, spec)
    else:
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
        **stamp,
        'caseId': manifest['caseId'],
        'requirements': items,
        'overallAcceptance': overall,
        'verifierImageId': image,
        'sourceResultSha256': sha(directory / 'source-evaluation.json'),
        'formalEligible': False,
    }
