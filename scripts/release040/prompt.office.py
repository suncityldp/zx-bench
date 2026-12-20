"""Stage the 11 prompt repairs as an isolated Office 2.1.3 overlay.

The 49 unmodified cases continue to resolve against the 2.1.3 storage root.
Only hash-pinned manifests and case resources are read. No grader is executed.
"""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = "8d8780265750c9db9a0482fe2efcebcbc4ce086e97d3b44bae7ee86268802387"
REVISION = "c9549ab2b304c1d08e093064e7d1e8a7b355e8475c2fd04d2dd2587171395bee"
IDS = {"OFF-" + code for code in (
    "V2-001", "V2-010", "V2-013", "V2-014", "V2-025",
    "R-008", "R-012", "R-014", "R-017", "E-006", "E-011",
)}


def sha(payload):
    return hashlib.sha256(payload).hexdigest()


def checked(path, expected):
    data = path.read_bytes()
    if sha(data) != expected:
        raise ValueError(f"Digest mismatch: {path}")
    return data


def dump(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()


def packet(root, entry):
    case = root / entry["directory"]
    manifest = json.loads(checked(case / "manifest.json", entry["manifestSha256"]))
    rubric = json.loads(checked(root / entry["rubric"]["file"], entry["rubric"]["sha256"]))
    if manifest["caseId"] != entry["id"] or rubric["caseId"] != entry["id"]:
        raise ValueError(f"Mismatched case {entry['id']}")
    files = {}
    for sub, key in [("public", "files"), ("private", "verifierFiles")]:
        for name, digest in manifest[key].items():
            files[sub + "/" + name] = checked(case / sub / name, digest)
    return manifest, rubric, files


def stage(storage, revision, out):
    if out.resolve().is_relative_to(ROOT) or any(out.resolve().is_relative_to(src.resolve())
                                                 for src in (storage, revision)):
        raise ValueError("Use an independent staging directory outside the repository and source roots")
    catalog = ROOT / "data/office/file-release-2.1.3.json"
    source = revision / "candidate/data/office/file-release-2.1.2.json"
    base = json.loads(checked(catalog, BASE))
    revised = {e["id"]: e for e in json.loads(checked(source, REVISION))["cases"]}
    pending = {}
    for entry in base["cases"]:
        key = entry["id"]
        original, rubric, old_files = packet(storage, entry)
        if rubric["manifestSha256"] != entry["manifestSha256"]:
            raise ValueError(f"Stale 2.1.3 rubric: {key}")
        if key not in IDS:
            continue
        manifest, old_rubric, files = packet(revision / "office", revised[key])
        if (rubric["checks"], rubric["blankPasses"]) != (old_rubric["checks"], old_rubric["blankPasses"]):
            raise ValueError(f"Rubric drift: {key}")
        if key == "OFF-E-006":
            # Preserve the slide-density fix that postdates the prompt branch.
            for name in ("private/density_lib.py", "private/verify.py"):
                if name.endswith("density_lib.py"):
                    data = old_files[name]
                else:
                    data = files[name]
                    if data.count(b"import office_v2_lib as ov2") != 1:
                        raise ValueError("Unexpected E-006 verifier")
                    data = data.replace(b"import office_v2_lib as ov2", b"import density_lib as ov2")
                compile(data, name, "exec")
                files[name] = data
                manifest["verifierFiles"][name.split("/")[1]] = sha(data)
        if original["files"] == manifest["files"]:
            raise ValueError(f"No public revision: {key}")
        files["manifest.json"] = dump(manifest)
        entry["manifestSha256"] = rubric["manifestSha256"] = sha(files["manifest.json"])
        files["private/rubric.json"] = dump(rubric)
        entry["directory"] = f"releases/office-prompt040/cases/{key}"
        entry["rubric"].update(file=entry["directory"] + "/private/rubric.json",
                                sha256=sha(files["private/rubric.json"]))
        pending[key] = files
    if pending.keys() != IDS or len(base["cases"]) != 60:
        raise ValueError("Unexpected case coverage")
    out.mkdir(parents=True, exist_ok=False)
    for entry in base["cases"]:
        if entry["id"] not in IDS:
            continue
        for name, payload in pending[entry["id"]].items():
            target = out / entry["directory"] / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(payload)
        _, rubric, _ = packet(out, entry)
        if rubric["manifestSha256"] != entry["manifestSha256"]:
            raise ValueError("Staged rubric binding failed")
    base.update(version="ZXBench Office Files 2.1.3 prompt040 candidate",
                parentReleaseSha256=BASE, calibrationRuns={}, calibrationSummary={},
                includedInOverallScore=False)
    payload = dump(base)
    (out / "release.json").write_bytes(payload)
    return dict(changed=sorted(pending), retained=49, sha256=sha(payload))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("storage", "revision", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    print(json.dumps(stage(**vars(parser.parse_args())), ensure_ascii=False))
