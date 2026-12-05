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

SOURCE = "FR-005"

SLUG = "friction-hysteresis-shared-bank"

VERSION = "5.0.0-" + SLUG

ARCHIVE = (
    ((9,), 22),
    ((9, 3, 6, 5), 12),
    ((7, 3, 6, 5), 8),
    ((9, 3, 7, 5), 14),
    ((9, 4, 7, 5), 18),
    ((6,), 6),
    ((9, 3), 9),
    ((7, 4, 6, 5), 10),
    ((9, 3, 8, 5), 17),
)

POLICIES = ((9, 2, 7, 5), (8, 4, 6, 5))

GRID = tuple((down, up) for down in range(1, 5) for up in range(6, 10))

def inner(left, right):
    return sum(a*b for a, b in zip(left, right))

def forward(path, bank):
    active = [False] * len(bank)
    for value in path:
        for i, (down, up) in enumerate(GRID):
            if value >= up:
                active[i] = True
            elif value <= down:
                active[i] = False
    return inner(active, bank)

def intake(raw):
    if isinstance(raw, dict):
        row_keys = set("1234")
        columns = set("6789")
        if any(key not in row_keys or not isinstance(value, dict) or value.keys()-columns
               for key, value in raw.items()):
            return None
        raw = [[raw.get(str(i), {}).get(str(j), 0) for j in range(6, 10)] for i in range(1, 5)]
    if not isinstance(raw, list) or len(raw) != 4:
        return None
    if any(not isinstance(row, list) or len(row) != 4
           or any(type(value) is not int or not 0 <= value <= 3 for value in row) for row in raw):
        return None
    return tuple(value for row in raw for value in row)

def paired_result(raw):
    bank = intake(raw)
    if bank is None or any(forward(path, bank) != reading for path, reading in ARCHIVE):
        return None
    p, q = (forward(path, bank) for path in POLICIES)
    return p-q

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
    rows = []
    paired = {}
    for label, target in contract["gaps"].items():
        item = answer.get(label)
        item = item if isinstance(item, dict) else {}
        actual = item.get("gap")
        verified = paired_result(item.get("bank"))
        paired[label] = verified
        correct_gap = type(actual) is int and actual == target
        rows.extend([
            dict(target=f"{label}_exact_gap", weight=15, actual=actual, expected=target, passed=correct_gap),
            dict(target=f"{label}_same_bank_passes_calibration_and_both_paths", weight=20,
                 actual=verified, expected=target, passed=correct_gap and verified == target),
        ])
    upper = answer.get("maximum")
    upper = upper.get("gap") if isinstance(upper, dict) else None
    rows.extend([
        dict(target="qualify_replacement", weight=20, actual=answer.get("replace"), expected="approve",
             passed=answer.get("replace") == "approve" and paired["maximum"] == upper == 2),
        dict(target="claim_strict_reduction", weight=10, actual=answer.get("guaranteedReduction"),
             expected=False, passed=answer.get("guaranteedReduction") is False
             and paired["maximum"] is not None and paired["maximum"] >= 0),
    ])
    return score(SOURCE, VERSION, rows, bool(set(answer).intersection(
        ("minimum", "maximum", "replace", "guaranteedReduction"))))

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

import sys

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

if __name__ == '__main__':
    contract_path, answer_path, output_path = map(Path, sys.argv[1:])
    write(output_path, grade(answer_object(answer_path), read(contract_path)))
