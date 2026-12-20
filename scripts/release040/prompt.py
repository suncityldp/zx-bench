"""Apply the reviewed 0.4.0 prompt changes before computing release hashes."""
import copy
import hashlib
import json
from pathlib import Path


def _digest(value):
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _patch(row, path, operation, expected, value=None):
    parent = row
    for key in path[:-1]:
        parent = parent[key]
    key = path[-1]
    if operation == "add":
        if key in parent:
            raise ValueError(f"{row['id']} field already exists: {path}")
        parent[key] = expected
        return
    if _digest(parent[key]) != expected:
        raise ValueError(f"{row['id']} changed upstream field: {path}")
    if operation == "remove":
        del parent[key]
    elif operation == "set":
        parent[key] = value
    elif operation == "edit":
        text = parent[key]
        end = len(text)
        for left, right, insert in reversed(value):
            if not 0 <= left <= right <= end:
                raise ValueError(f"{row['id']} invalid text edit: {path}")
            text = text[:left] + insert + text[right:]
            end = left
        parent[key] = text
    else:
        raise ValueError(f"Unknown patch operation {operation}")


def apply(bank):
    """Mutate the bank only after every field precondition has succeeded."""
    changes = json.loads(Path(__file__).with_suffix(".json").read_bytes())
    rows = {row["id"]: row for row in bank}
    if len(rows) != len(bank) or changes.keys() - rows.keys():
        raise ValueError("Duplicate or missing prompt targets")
    updated = {}
    for key, operations in changes.items():
        updated[key] = copy.deepcopy(rows[key])
        for operation in operations:
            _patch(updated[key], *operation)
    for key, row in updated.items():
        rows[key].update(row)
    return sorted(updated)


def progressive(bank):
    """Return the exact upstream paper before the c25 citation notice."""
    result = {}
    for row in bank:
        req = row["requirements"]
        key = row["id"]
        if not key.startswith(("DX3-", "HX3-", "MX3-")) or "questionHash" not in req:
            continue
        text = row["promptTemplate"]
        version = row["scenarioVersion"]
        if req.get("offlineRevision", {}).get("policy") == "citation-membership-v1":
            base, marker, _ = text.rpartition("\nsources 在各自字段内按材料编号逐项核对")
            if not marker:
                raise ValueError(f"{key} missing citation notice")
            text = base.rsplit("\n", 1)[0] if key in ("DX3-01-P1", "DX3-01-P2", "DX3-01-P3") else base
            version = version.removesuffix("+c25.7").removesuffix("+c25.3")
        question = dict(id=key, dimension=row["dimension"], messages=[dict(role="user", content=text)])
        if _digest(question) != req["questionHash"]:
            raise ValueError(f"{key} stale progressive question")
        result[key] = dict(scenarioVersion=version, promptTemplate=text, questionHash=req["questionHash"])
    return result
