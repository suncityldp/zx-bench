"""Bind operator-observed product entry/read/export checks to one guest instance.

Hashes detect missing or changed evidence; they do not establish that a claim is
true. Independent observation and the existing isolation/state/engine gates are
still required. Never infer authentication from a network self-test.
"""
from datetime import datetime, timezone
from pathlib import Path
import hashlib


def product_blockers(env, product, evidence_root):
    missing = []
    instance = env.get('runtimeInstanceId')
    q = env.get('productQualification')
    if not isinstance(q, dict):
        return ['productQualification: absent']
    if q.get('schemaVersion') != 1:
        missing.append('productQualification: unsupported schema')
    if not instance or q.get('runtimeInstanceId') != instance:
        missing.append('productQualification: runtime instance mismatch or absent')
    if not product or q.get('product') != product:
        missing.append('productQualification: product mismatch or absent')
    try:
        observed = datetime.fromisoformat(q.get('observedAt', '').replace('Z', '+00:00'))
        if observed.tzinfo is None or observed > datetime.now(timezone.utc):
            raise ValueError('Unqualified observation time')
    except (ValueError, TypeError, AttributeError):
        missing.append('productQualification: invalid observation time')
    checks = q.get('checks')
    if not isinstance(checks, dict):checks = {}
    for name in ['authentication', 'publicInputRead', 'artifactExport']:
        check = checks.get(name)
        if not isinstance(check, dict) or check.get('verified') is not True:
            missing.append('productQualification: '+name+' unverified')
            continue
        evidence = check.get('evidence')
        if not isinstance(evidence, list) or not evidence:
            missing.append('productQualification: '+name+' evidence absent')
            continue
        for item in evidence:
            try:
                if not isinstance(item, dict) or not isinstance(item.get('path'), str) or not item['path']:
                    raise ValueError('Invalid evidence reference')
                path = Path(item['path'])
                if not path.is_absolute():
                    if evidence_root is None:raise ValueError('Evidence base absent')
                    path = Path(evidence_root)/path
                with path.open('rb') as handle:
                    digest = hashlib.file_digest(handle, 'sha256').hexdigest()
                if item.get('sha256') != digest:raise ValueError('Evidence changed')
            except (OSError, ValueError, TypeError):
                missing.append('productQualification: '+name+' evidence missing or changed')
                break
    return missing
