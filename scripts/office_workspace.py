"""Trusted edit/snapshot commands. Run only inside the per-request inspection container."""
import ast
import hashlib
import json
import os
import re
import stat
import sys
import tempfile
from pathlib import Path

MAX_SOURCE = 2 * 1024 * 1024


def digest(data):
    return hashlib.sha256(data).hexdigest()


def source(root, name):
    parts = name.split('/')
    if (not name.endswith('.py') or any(p in ('', '.', '..') for p in parts)
            or any(c in name for c in ('\\', ':', '\0'))):
        raise ValueError('Expected a relative .py path inside /workspace')
    path = root
    for part in parts:
        path = path / part
        info = path.lstat()
        if stat.S_ISLNK(info.st_mode):
            raise ValueError('Links are not allowed')
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > MAX_SOURCE:
        raise ValueError('Expected a regular Python file up to 2 MiB without hard links')
    with path.open('rb') as stream:
        data = stream.read(MAX_SOURCE + 1)
    if not data.strip() or len(data) > MAX_SOURCE:
        raise ValueError('Empty or oversized script')
    return path, data


def apply(root, op, args):
    fields = {'path', 'sha256'}
    if op == 'edit_file':
        fields.update(('old_text', 'new_text'))
    elif op != 'submit_file':
        raise ValueError('Unknown operation')
    if not isinstance(args, dict) or set(args) != fields or not all(isinstance(v, str) for v in args.values()):
        raise ValueError('Check required string arguments')
    path, data = source(root, args['path'])
    expected = args['sha256']
    if not re.fullmatch('[0-9a-f]{64}', expected) or digest(data) != expected:
        raise ValueError('Version mismatch. Inspect the current file and its SHA-256 first.')
    text = data.decode('utf-8')
    if op == 'submit_file':
        # Seal exactly these bytes. No grading, code execution or artifact selection here.
        return dict(path=args['path'], sha256=expected, program=text)
    old, new = args['old_text'], args['new_text']
    pos = text.find(old)
    if not old or old == new or pos < 0 or text.find(old, pos + 1) >= 0:
        raise ValueError('old_text must be nonempty, unique and changed')
    updated = (text[:pos] + new + text[pos + len(old):]).encode('utf-8')
    if not updated.strip() or len(updated) > MAX_SOURCE:
        raise ValueError('Empty or oversized edit')
    ast.parse(updated)
    # Inspection containers are serialized. No candidate process shares this mount during an edit.
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            tmp = Path(stream.name)
            stream.write(updated)
        if source(root, args['path'])[1] != data:
            raise ValueError('File changed during edit')
        os.replace(tmp, path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
    return dict(path=args['path'], before=expected, sha256=digest(updated))


if __name__ == '__main__':
    try:
        result = apply(Path('/workspace'), sys.argv[1], json.load(sys.stdin))
        print(json.dumps(result, ensure_ascii=False))
    except (ValueError, OSError, SyntaxError, RecursionError) as exc:
        print(json.dumps({'error': str(exc)[:360]}))
        sys.exit(2)
