from pathlib import Path

import json

def answer_object(path):
    raw = Path(path).read_text(encoding="utf-8-sig").strip()
    fence = chr(96) * 3
    if raw.startswith(fence) and raw.endswith(fence) and "\n" in raw:
        raw = raw.split("\n", 1)[1][:-3]
    try:
        value = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return value if isinstance(value, dict) else {}

DESKS = ("local_desk", "elapsed_desk", "receipt_desk", "roundtrip_desk")

SOURCE = "IF-CN-012"

SLUG = "rail-fold-reopened-tickets"

VERSION = f"6.0.0-{SLUG}"

def score(source, version, cases, observed):
    info = dict(sourceId=source, sourceVersion=version, formatWeight=0)
    if not observed:
        return dict(info, state="carrier_unknown", businessObserved=False, businessScore=None, businessFull=None)
    for row in cases:
        row.update(axis="business", earned=row["weight"] if row["passed"] else 0)
    points = sum(row["earned"] for row in cases)
    return dict(info, state="normal_scored", businessObserved=True, businessScore=points,
                businessFull=points == 100, score=points, cases=cases)

def grade(answer, contract):
    checks = []
    for case, weights in contract["weights"].items():
        supplied = answer.get(case)
        delivered = supplied if isinstance(supplied, dict) else {}
        for desk, weight in zip(DESKS, weights, strict=True):
            expected = contract["reference"][case][desk]
            actual = delivered.get(desk)
            checks.append(dict(target=f"{case}.{desk}", weight=weight, actual=actual,
                              expected=expected, passed=actual == expected))
    return score(SOURCE, VERSION, checks, bool(contract["weights"].keys() & answer.keys()))

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

import sys

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

if __name__ == '__main__':
    contract_path, answer_path, output_path = sys.argv[1:]
    write(output_path, grade(answer_object(answer_path), read(contract_path)))
