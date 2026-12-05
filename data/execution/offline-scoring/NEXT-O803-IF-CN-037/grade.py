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

SOURCE = "IF-CN-037"

SLUG = "catalogue-strict-stream-recovery"

VERSION = f"5.0.0-{SLUG}"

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
    for key, (publish_weight, recovery_weight) in contract["weights"].items():
        supplied = answer.get(key)
        actual = supplied if isinstance(supplied, dict) else {}
        expected = contract["reference"][key]
        for fields, weight, purpose in (
            (("state", "catalogue"), publish_weight, "publication"),
            (("recovery",), recovery_weight, "recovery"),
        ):
            values = [actual.get(field) for field in fields]
            wanted = [expected[field] for field in fields]
            checks.append(dict(target=f"{key}.{purpose}", weight=weight, actual=values,
                               expected=wanted, passed=values == wanted))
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
