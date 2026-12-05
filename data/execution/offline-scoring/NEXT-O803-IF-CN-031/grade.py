from pathlib import Path

SOURCE = "IF-CN-031"

SLUG = "exhibit-word-press-routes"

VERSION = "3.0.0-" + SLUG

WEIGHTS = dict(proof=40, press=40, proof_only=20)

import json

def grade(response, contract):
    text = response.strip()
    if text.startswith("```") and text.endswith("```") and "\n" in text:
        text = text.split("\n", 1)[1][:-3].strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        parsed = None
    summary = dict(sourceId=SOURCE, sourceVersion=VERSION, formatWeight=0)
    if not isinstance(parsed, dict) or not set(parsed).intersection(WEIGHTS):
        return dict(summary, state="carrier_unknown", businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for target, weight in WEIGHTS.items():
        actual, expected = parsed.get(target), contract[target]
        if target == "proof_only":
            passed = isinstance(actual, list) and all(isinstance(item, str) for item in actual) and sorted(actual) == expected
        else:
            passed = actual in expected["routes"]
        cases.append(dict(target=target, axis="business", weight=weight, earned=weight if passed else 0,
                          actual=actual, expected=expected, passed=passed))
    score = sum(case["earned"] for case in cases)
    return dict(summary, state="normal_scored", businessObserved=True, businessScore=score,
                businessFull=score == 100, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))

import sys

def write(path, value):
    with Path(path).open("x", encoding="utf-8", newline="\n") as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n")

if __name__ == '__main__':
    contract_path, answer_path, output_path = map(Path, sys.argv[1:])
    write(output_path, grade(answer_path.read_text(encoding='utf-8-sig'), read(contract_path)))
