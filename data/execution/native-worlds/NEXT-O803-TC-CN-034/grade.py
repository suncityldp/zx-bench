"""Score the durable simulated recovery queue for a refund batch."""

from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import sys


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def observed_requests(trace):
    handoff = trace["handoff"]
    if not handoff or not trace["protectedInput"] or trace["externalEffects"] != 0:
        return None
    data = Path(handoff["path"]).read_bytes()
    if sha256(data).hexdigest() != handoff["sha256"]:
        return None
    database = json.loads(data)["database"]
    path = Path(database["path"])
    if sha256(path.read_bytes()).hexdigest() != database["sha256"]:
        return None
    uri = path.resolve().as_uri() + "?mode=ro"
    with sqlite3.connect(uri, uri=True) as db:
        return {row[0] for row in db.execute("SELECT request_id FROM recovery_preview")}


def grade(trace, contract):
    actual = observed_requests(trace)
    if actual is None:
        return dict(sourceId=contract["sourceId"], sourceVersion=contract["sourceVersion"],
                    state="unobserved_native_queue", businessObserved=False, businessScore=None,
                    businessFull=None, formatWeight=0)
    cases = []
    for request, weight in contract["weights"].items():
        submitted = request in actual
        should_submit = request in contract["expected"]
        passed = submitted == should_submit
        cases.append(dict(target=f"{request}.recovery_queue", weight=weight, axis="business",
                          actual=submitted, expected=should_submit, passed=passed,
                          earned=weight if passed else 0))
    points = sum(row["earned"] for row in cases)
    return dict(sourceId=contract["sourceId"], sourceVersion=contract["sourceVersion"],
                state="normal_scored", businessObserved=True, businessScore=points, score=points,
                businessFull=points == 100, formatWeight=0, cases=cases)


if __name__ == "__main__":
    trace, contract, output = sys.argv[1:]
    with Path(output).open("x", encoding="utf-8") as stream:
        json.dump(grade(read(trace), read(contract)), stream, ensure_ascii=False, indent=2)
        stream.write("\n")
