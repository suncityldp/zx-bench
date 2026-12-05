PROVINCES = ("A", "B", "C", "D", "E")

SOURCE = "IF-CN-006"

SLUG = "province-published-change-gate"

VERSION = "6.0.0-" + SLUG

WINDOWS = ("intake", "first", "catchup", "second")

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

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

def score(source, version, cases, observed):
    info = dict(sourceId=source, sourceVersion=version, formatWeight=0)
    if not observed:
        return dict(info, state="carrier_unknown", businessObserved=False, businessScore=None, businessFull=None)
    for row in cases:
        row.update(axis="business", earned=row["weight"] if row["passed"] else 0)
    points = sum(row["earned"] for row in cases)
    return dict(info, state="normal_scored", businessObserved=True, businessScore=points,
                businessFull=points == 100, score=points, cases=cases)

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

def grade(contract_path, answer_path, output_path):
    contract = read(contract_path)
    submitted = answer_object(answer_path)
    expected = contract["reference"]
    cases = []
    observed = True
    for window in WINDOWS:
        rows = submitted.get(window)
        if not isinstance(rows, list) or any(not isinstance(row, list) or len(row) != 4
                                             or not isinstance(row[0], str) for row in rows):
            observed = False
            continue
        expected_keys = set(PROVINCES)
        unexpected = sorted({row[0] for row in rows} - expected_keys)
        for reference in expected[window]:
            province = reference[0]
            actual = [row for row in rows if row[0] == province]
            correct = len(actual) == 1 and actual[0] == reference
            if province == PROVINCES[0] and unexpected:
                correct = False
            cases.append({"id": f"{window}:{province}", "weight": contract["rowWeight"], "passed": correct,
                          "expected": reference, "actualRows": actual,
                          "unexpectedProvinces": unexpected if province == PROVINCES[0] else []})
    receipt = score(SOURCE, VERSION, cases, observed)
    write(output_path, receipt)
    return receipt

import sys

if __name__ == '__main__':
    grade(*sys.argv[1:])
