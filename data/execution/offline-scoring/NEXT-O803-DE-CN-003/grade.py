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

CHECKPOINTS = ("initial", "ingress", "preview", "restored", "targeted")

SOURCE = "DE-CN-003"

SLUG = "review-search-index-recovery"

VERSION = "12.0.0-" + SLUG

VIEWS = ("register", "repair", "needle", "archive")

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
    cases = []
    for checkpoint in CHECKPOINTS:
        submitted = answer.get(checkpoint)
        for view in VIEWS:
            actual = submitted.get(view) if isinstance(submitted, dict) else None
            expected = contract["expected"][checkpoint][view]
            cases.append(dict(target=f"{checkpoint}.{view}", weight=5, actual=actual, expected=expected,
                              passed=actual == expected))
    observed = any(isinstance(answer.get(key), dict) and set(answer[key]).intersection(VIEWS) for key in CHECKPOINTS)
    return score(SOURCE, VERSION, cases, observed)

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

import sys

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

if __name__ == '__main__':
    contract, response, output = map(Path, sys.argv[1:])
    write(output, grade(answer_object(response), read(contract)))
