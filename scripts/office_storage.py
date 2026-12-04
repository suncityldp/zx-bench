"""Keep Office evaluation writes inside the operator-configured workspace."""
import hashlib,json,os,tempfile
from datetime import datetime,timezone
from pathlib import Path
from uuid import uuid4

ROOT=Path(__file__).resolve().parents[1]
STORAGE=(ROOT / json.loads((ROOT/'OFFICE_STORAGE.json').read_text(encoding='utf-8-sig'))['officeDataRoot']).resolve()

def ensure_target(target):
    resolved=target.resolve()
    if not resolved.is_relative_to(STORAGE):
        raise ValueError('New office data must stay under '+str(STORAGE)+'')
    return resolved

def default_attempt(prefix):
    return STORAGE/'runs'/(prefix+'-'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S')+'-'+uuid4().hex[:8])

def office_temporary_directory(prefix='office-'):
    """Use the Office storage location even when the global temporary directory differs."""
    scratch=ensure_target(STORAGE/'test-scratch')
    scratch.mkdir(parents=True,exist_ok=True)
    return tempfile.TemporaryDirectory(prefix=prefix,dir=scratch)

def cache_archive(archive):
    """Reuse identical archives with local hard links."""
    ensure_target(archive)
    with archive.open('rb') as handle:digest=hashlib.file_digest(handle,'sha256').hexdigest()
    cache=STORAGE/'client-cache'/ (digest+'.zip');cache.parent.mkdir(parents=True,exist_ok=True)
    if cache.exists():
        with cache.open('rb') as handle:
            if hashlib.file_digest(handle,'sha256').hexdigest()!=digest:raise ValueError('Client cache hash mismatch')
        archive.unlink()
    else:archive.replace(cache)
    os.link(cache,archive)
    return digest
