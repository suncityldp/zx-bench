"""Binary transport evidence only: freeze copies, verify trusted manifest, record derivations.

This does not open Office files or certify their business correctness. Run exporters
before destroying their source workspace; Docker lifecycle integration is separate.
"""
import hashlib
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

MIME = {
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.pdf': 'application/pdf',
}

def sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()

def relative_name(value):
    if not isinstance(value, str) or not value or '\\' in value or ':' in value:
        raise ValueError('Invalid relative artifact path')
    parts = value.split('/')
    if PurePosixPath(value).is_absolute() or any(p in ('', '.', '..') or p.endswith((' ', '.')) for p in parts):
        raise ValueError('Invalid relative artifact path')
    if any(re.fullmatch(r'(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?', p, re.I) for p in parts):
        raise ValueError('Reserved artifact path')
    if any(ord(c) < 32 or c in '<>"|?*' for c in value):
        raise ValueError('Invalid artifact path character')
    return value

def no_links(path):
    path = Path(path).absolute()
    for part in [path, *path.parents]:
        if part.exists() or part.is_symlink():
            st = part.lstat()
            if part.is_symlink() or getattr(st, 'st_file_attributes', 0) & 0x400:
                raise ValueError(f'Linked/reparse path forbidden: {part}')

def checked_file(root, relative_path):
    path = Path(root) / relative_name(relative_path)
    no_links(path)
    if not path.is_file():
        raise ValueError(f'Artifact is not a regular file: {relative_path}')
    return path

def verify_bundle(bundle, expected_manifest_sha256):
    bundle = Path(bundle)
    no_links(bundle)
    manifest_path = checked_file(bundle, 'manifest.json')
    if sha(manifest_path) != expected_manifest_sha256:
        raise ValueError('Manifest hash mismatch')
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    if manifest.get('version') != 1 or manifest.get('purpose') != 'binary_transport_evidence':
        raise ValueError('Unknown manifest contract')
    entries = manifest['artifacts']
    names = [relative_name(e['relativePath']) for e in entries]
    if not names or len(set(n.casefold() for n in names)) != len(names):
        raise ValueError('Empty/duplicate manifest paths')
    for e in entries:
        path = checked_file(bundle / 'artifacts', e['relativePath'])
        if path.stat().st_size != e['sizeBytes'] or sha(path) != e['sha256']:
            raise ValueError(f'Artifact changed: {e["relativePath"]}')
    actual = set()
    for base, dirs, files in os.walk(bundle / 'artifacts', followlinks=False):
        for name in [*dirs, *files]:
            no_links(Path(base) / name)
        actual.update((Path(base) / n).relative_to(bundle / 'artifacts').as_posix() for n in files)
    if actual != set(names):
        raise ValueError('Unlisted/missing artifacts')
    return manifest

def freeze_bundle(source, paths, destination, *, max_file_bytes=64*1024*1024,
                  max_total_bytes=256*1024*1024, derived_from=None):
    source, destination = Path(source).absolute(), Path(destination).absolute()
    no_links(source)
    no_links(destination)
    if source == destination or source in destination.parents or destination in source.parents:
        raise ValueError('Source and destination must be disjoint')
    names = [relative_name(p) for p in paths]
    if not names or len(set(n.casefold() for n in names)) != len(names):
        raise ValueError('Empty/duplicate artifact selection')
    selected = [checked_file(source, n) for n in names]
    sizes = [p.stat().st_size for p in selected]
    if any(n > max_file_bytes for n in sizes) or sum(sizes) > max_total_bytes:
        raise ValueError('Artifact size budget exceeded')
    provenance = {'kind': 'original_copy'}
    if derived_from is not None:
        parent = verify_bundle(derived_from['bundle'], derived_from['manifestSha256'])
        match = [e for e in parent['artifacts'] if e['relativePath'] == derived_from['relativePath']]
        tool = derived_from['tool']
        if len(match) != 1 or not all(isinstance(tool.get(k), str) and tool[k].strip() for k in ['name', 'version', 'operation']):
            raise ValueError('Verified parent and named/versioned operation required')
        provenance = {'kind': 'derived_copy', 'parentManifestSha256': derived_from['manifestSha256'],
                      'parentArtifactSha256': match[0]['sha256'], 'parentRelativePath': match[0]['relativePath'], 'tool': tool}
    # Exclusive creation: never overwrite an earlier frozen bundle. Failures leave
    # an incomplete directory without manifest, for diagnosis rather than adoption.
    destination.mkdir(parents=True, exist_ok=False)
    entries = []
    for name, original, size in zip(names, selected, sizes):
        before = sha(original)
        target = destination / 'artifacts' / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with original.open('rb') as src, target.open('xb') as dst:
            count = 0
            for chunk in iter(lambda: src.read(1024*1024), b''):
                count += len(chunk)
                if count > max_file_bytes or count > size:
                    raise ValueError('Source size changed during export')
                dst.write(chunk)
        if target.stat().st_size != size or sha(target) != before or sha(original) != before:
            raise ValueError('Source/copy changed during export')
        entries.append({'relativePath': name, 'sizeBytes': size, 'sha256': before,
                        'mime': MIME.get(original.suffix.lower(), 'application/octet-stream'),
                        'mimeEvidence': 'extension_hint_only_not_content_validation'})
    manifest = {'version': 1, 'purpose': 'binary_transport_evidence',
                'createdAt': datetime.now(timezone.utc).isoformat(), 'provenance': provenance,
                'contentAcceptance': 'not_evaluated', 'artifacts': entries}
    (destination / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    digest = sha(destination / 'manifest.json')
    verify_bundle(destination, digest)
    return {'bundle': str(destination), 'manifestSha256': digest, 'files': len(entries), 'contentAcceptance': 'not_evaluated'}
