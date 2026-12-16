import json
from pathlib import Path
import sys


def json_equal(actual, expected):
    if isinstance(actual, bool) or isinstance(expected, bool):
        return type(actual) is type(expected) and actual == expected
    if isinstance(actual, dict) and isinstance(expected, dict):
        return actual.keys() == expected.keys() and all(json_equal(actual[key], value) for key, value in expected.items())
    if isinstance(actual, list) and isinstance(expected, list):
        return len(actual) == len(expected) and all(json_equal(left, right) for left, right in zip(actual, expected))
    return actual == expected


def score(answer, expected, source, version):
    observed = isinstance(answer, dict) and any(key in answer for key in expected)
    matches = [{"target": name, "passed": name in answer and json_equal(answer[name], gold), "expected": gold,
                "actual": answer.get(name)} for name, gold in expected.items()] if observed else []
    points = 100 * sum(item["passed"] for item in matches) / len(matches) if observed else None
    return dict(sourceId=source, sourceVersion=version, comparisonPolicy="json-types-v2",
                state="normal_scored" if observed else "carrier_unknown", businessObserved=observed,
                businessFull=points == 100 if observed else None, businessScore=points, score=points,
                formatWeight=0, cases=matches)


def grade(contract, answer_text):
    raw = answer_text.strip()
    if raw.startswith('```') and raw.endswith('```') and '\n' in raw:
        raw = raw.split('\n', 1)[1][:-3]
    try:
        answer = json.loads(raw)
    except json.JSONDecodeError:
        answer = None
    return score(answer, contract["expected"], contract["sourceId"], contract["sourceVersion"])


if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    result = grade(json.loads(contract.read_text(encoding='utf-8-sig')), answer.read_text(encoding='utf-8-sig'))
    output.write_text(json.dumps(result, ensure_ascii=False), encoding='utf-8')
