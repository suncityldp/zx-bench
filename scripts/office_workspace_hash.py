"""Fingerprint changed workspace files without extracting or executing submissions."""
import hashlib
import json
import stat
import sys
import zipfile
import zlib
from pathlib import Path

OFFICE = {'.xlsx', '.xlsm', '.docx', '.docm', '.pptx', '.pptm'}
LIMIT = 64 * 1024 * 1024


def fingerprint(path):
    # Ignore ZIP ordering, compression and timestamps, but keep every named part.
    if path.suffix.lower() in OFFICE:
        try:
            with zipfile.ZipFile(path) as archive:
                parts = archive.infolist()
                if len(parts) <= 4096 and sum(p.file_size for p in parts) <= LIMIT:
                    hashes = []
                    for part in parts:
                        if not part.is_dir():
                            hashes.append((part.filename, hashlib.sha256(archive.read(part)).hexdigest()))
                    return hashlib.sha256(json.dumps(sorted(hashes)).encode()).hexdigest()
        except (zipfile.BadZipFile, RuntimeError, EOFError, ValueError, zlib.error):
            # Incomplete or encrypted drafts can still be compared byte for byte.
            pass
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def scan(root, previous):
    current = {}
    changed = {}
    pending = [root]
    remaining = LIMIT
    while pending:
        for path in pending.pop().iterdir():
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                continue
            if stat.S_ISDIR(info.st_mode):
                pending.append(path)
                continue
            if not stat.S_ISREG(info.st_mode):
                continue
            name = path.relative_to(root).as_posix()
            stamp = f'{info.st_ino}:{info.st_mtime_ns}:{info.st_ctime_ns}:{info.st_size}'
            prior = previous.get(name)
            if prior and prior[0] == stamp:
                current[name] = prior
                continue
            remaining -= info.st_size
            if remaining < 0:
                return None
            digest = fingerprint(path)
            current[name] = [stamp, digest]
            changed[name] = digest
    return dict(index=current, changed=changed, removed=bool(previous.keys() - current.keys()))


if __name__ == '__main__':
    print(json.dumps(scan(Path(sys.argv[1]), json.load(sys.stdin))))
