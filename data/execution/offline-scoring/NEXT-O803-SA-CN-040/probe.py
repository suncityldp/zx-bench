import json as _audit_json
from pathlib import Path as _AuditPath
from tempfile import TemporaryDirectory as _AuditTemp


def replay_delivery(data):
    with _AuditTemp() as temp:
        source,out = _AuditPath(temp,"source"),_AuditPath(temp,"out")
        source.mkdir()
        out.mkdir()
        for name in ("catalog","receipts"):
            (source/f"{name}.json").write_text(_audit_json.dumps(data[name],ensure_ascii=False),encoding="utf8")
        for name,raw in data["packs"].items():
            (source/f"{name}.pack").write_bytes(bytes.fromhex(raw))
        before = {path.name:path.read_bytes() for path in source.iterdir()}
        review_retention(source,out)
        report = None
        try:
            report = _audit_json.loads((out/"report.json").read_bytes())
            records = report["records"]
            for item in records.values():
                item["from"] = sorted(item["from"])
        except (OSError,ValueError,TypeError,KeyError,AttributeError):
            report = None
        recovered = {path.name:path.read_bytes().hex() for path in out.glob("*.bin")}
        intact = before == {path.name:path.read_bytes() for path in source.iterdir()}
        return {"report":report,"records":recovered,"sourceUnchanged":intact}
