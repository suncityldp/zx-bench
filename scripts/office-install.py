"""Check the installed suite, or add missing files from the pinned Office ZIP."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile


def install_missing(archive: Path, destination: Path, digest: str):
    content = archive.read_bytes()
    if sha256(content).hexdigest() != digest:
        raise ValueError('办公材料包 SHA-256 不匹配，未解压')
    # Check every destination before installing any file. Never replace a prior release.
    pending = []
    with ZipFile(BytesIO(content)) as package:
        for entry in package.infolist():
            target = destination / entry.filename
            if (target.resolve() != target or not target.is_relative_to(destination)
                    or '..' in target.parts or entry.is_dir()):
                raise ValueError('不安全的办公材料路径 ' + entry.filename)
            data = package.read(entry)
            if target.exists():
                if not target.is_file() or target.stat().st_size != len(data) or target.read_bytes() != data:
                    raise ValueError('已有文件与办公材料包不一致，已保留原件。请备份后处理 ' + entry.filename)
            else:
                pending.append((target, data))

    # A cancellation can leave a partial set, never half a document. Retry fills gaps.
    with TemporaryDirectory(prefix='office-install-', dir=destination) as staging:
        for index, (target, data) in enumerate(pending):
            target.parent.mkdir(parents=True, exist_ok=True)
            staged = Path(staging) / str(index)
            staged.write_bytes(data)
            target.hardlink_to(staged)


def main():
    from office_storage import ROOT, STORAGE
    from verify_office_2_1 import verify_materials

    release = json.loads((ROOT / 'data/office/file-release-2.1.3.json').read_bytes())
    if len(sys.argv) == 3:
        install_missing(Path(sys.argv[1]), STORAGE, sys.argv[2])
    try:
        verify_materials(release)
    except FileNotFoundError as error:
        if len(sys.argv) == 1 and error.filename and Path(error.filename).is_relative_to(STORAGE):
            print('missing')
            return
        raise
    print('ready')


if __name__ == '__main__':
    main()
