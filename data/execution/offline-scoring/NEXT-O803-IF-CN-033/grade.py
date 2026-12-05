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

EDITIONS = ("wall", "phone")

SOURCE = "IF-CN-033"

SLUG = "exhibit-reopened-apng-captions"

VERSION = f"7.0.0-{SLUG}"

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
    for edition in EDITIONS:
        supplied = answer.get(edition)
        if not isinstance(supplied, dict):
            supplied = {}
        expected = contract["reference"][edition]
        cover = supplied.get("cover")
        checks.append(dict(target=f"{edition}.cover", weight=4, actual=cover,
                           expected=expected["cover"], passed=cover == expected["cover"]))
        clips = supplied.get("clips")
        clips = clips if isinstance(clips, list) else []
        checks.append(dict(target=f"{edition}.clip_count", weight=2, actual=len(clips),
                           expected=4, passed=len(clips) == 4))
        for index, wanted in enumerate(expected["clips"], 1):
            actual = clips[index - 1] if index <= len(clips) else None
            for field, weight in (("pixels", 3), ("captions", 8)):
                value = actual.get(field) if isinstance(actual, dict) else None
                checks.append(dict(target=f"{edition}.clip{index}.{field}", weight=weight,
                                   actual=value, expected=wanted[field], passed=value == wanted[field]))
    return score(SOURCE, VERSION, checks, bool(set(EDITIONS) & answer.keys()))

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

import sys

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

if __name__ == '__main__':
    contract_path, answer_path, output_path = sys.argv[1:]
    write(output_path, grade(answer_object(answer_path), read(contract_path)))
