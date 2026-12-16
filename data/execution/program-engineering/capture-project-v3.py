"""Read the Docker-owned project archive without executing candidate startup code."""
import base64
import json
import posixpath
import sys
import tarfile

files = {}
with tarfile.open(sys.argv[1], "r:*") as archive:
    for member in archive:
        name = posixpath.normpath(member.name)
        if name == ".":
            continue
        if name.startswith("/") or name == ".." or name.startswith("../") or "\\" in name:
            raise ValueError("Project archive path escapes root: " + name)
        if name in files:
            raise ValueError("Duplicate project archive path: " + name)
        entry = {"mode": member.mode, "mtime": member.mtime}
        if member.isfile():
            entry.update(type="file", base64=base64.b64encode(archive.extractfile(member).read()).decode("ascii"))
        elif member.isdir():
            entry.update(type="directory")
        elif member.issym() or member.islnk():
            target = member.linkname
            resolved = posixpath.normpath(posixpath.join(posixpath.dirname(name), target) if member.issym() else target)
            if target.startswith("/") or "\\" in target or resolved == ".." or resolved.startswith("../"):
                raise ValueError("Project archive link escapes root: " + name)
            entry.update(type="symlink" if member.issym() else "hardlink", target=target)
        else:
            raise ValueError("Unsupported project archive entry: " + name)
        files[name] = entry
with open(sys.argv[2], "x", encoding="utf-8") as output:
    json.dump({"captureVersion": 3, "snapshotComplete": True, "files": files}, output, ensure_ascii=True)
