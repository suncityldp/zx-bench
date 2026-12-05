"""Replay the transport quote index and score the actual saved bookings."""

from hashlib import sha256
import json
from pathlib import Path
import sys


PROGRAM = '''
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

raw = {
    "north": [
        ["D11","rapid","cached",1,101,"T8",False],
        ["D42","rapid","cached",0,115,"T8",False],
        ["R05","meter","fresh",0,94,"T8",False],
        ["R63","meter","fresh",1,130,"T8",False],
        ["R75","safe","cached",1,145,"T8",False],
        ["S12","shared","cached",1,82,"T8",True],
        ["X48","fixed","cached",1,118,"T4",False],
    ],
    "south": [
        ["D24","rush","cached",0,80,"T8",False],
        ["D58","rush","cached",1,129,"T8",False],
        ["S67","stream","fresh",1,121,"T8",False],
        ["S81","stream","fresh",0,75,"T8",False],
        ["T72","other","cached",1,108,"T4",False],
    ],
}

def collect(rows):
    index = {}
    for code, provider, cache, fold, fare, terminal, shared in rows:
        zone = (ZoneInfo("America/New_York") if cache == "cached"
                else ZoneInfo.no_cache("America/New_York"))
        local = datetime(2026, 11, 1, 1, 20, tzinfo=zone, fold=fold)
        index[provider, local] = {
            "code": code, "utc": local.astimezone(timezone.utc).isoformat(),
            "fare": fare, "terminal": terminal, "shared": shared,
        }
    return {row["code"]: row for row in index.values()}

available = {region: collect(rows) for region, rows in raw.items()}
'''.strip()


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write(path, data):
    with Path(path).open("x", encoding="utf-8") as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2)
        stream.write("\n")


def observe(program):
    context = {}
    exec(program, context)
    return context["available"]


def grade(trace, contract):
    receipt = trace["handoff"]
    saved = None
    if receipt and trace["protectedInput"] and trace["externalEffects"] == 0:
        raw = Path(receipt["path"]).read_bytes()
        if sha256(raw).hexdigest() == receipt["sha256"]:
            saved = json.loads(raw)["bookings"]
    cases = []
    for region, expected in contract["expected"].items():
        actual = saved.get(region) if saved is not None else None
        passed = actual == expected
        cases.append(dict(target=f"{region}.actual_lowest_fare_at_required_instant", weight=50, axis="business",
                          actual=actual, expected=expected, passed=passed, earned=50 if passed else 0))
    score = sum(row["earned"] for row in cases)
    return dict(sourceId=contract["sourceId"], sourceVersion=contract["sourceVersion"],
                state="normal_scored", businessObserved=saved is not None, businessFull=score == 100,
                score=score, businessScore=score, formatWeight=0, cases=cases)


if __name__ == "__main__":
    if sys.argv[1] == "observe":
        print(json.dumps(dict(program=PROGRAM, available=observe(PROGRAM))))
    elif sys.argv[1] == "run":
        _, fixture, arm, output = sys.argv[1:]
        write(output, observe(read(fixture)[arm]["program"]))
    else:
        trace, contract, output = sys.argv[1:]
        write(output, grade(read(trace), read(contract)))
