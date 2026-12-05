from pathlib import Path

SID = 'HP-040'

SLUG = 'catalogue-attribution-dispositions'

VERSION = '2.0.0-' + SLUG

WEIGHTS = dict(history=10, earlyCaptions=23, lateCaptions=27, earlyRecheck=20, lateRecheck=20)

import json

def parse_recheck(rows):
    if not isinstance(rows, list):
        return None
    result = set()
    for row in rows:
        if not isinstance(row, (list, tuple)) or len(row) != 2:
            return None
        name, flags = row
        if not isinstance(name, str) or not isinstance(flags, list):
            return None
        if any(not isinstance(flag, str) for flag in flags):
            return None
        result.add((name, tuple(sorted(set(flags)))))
    return result

import re

def grade(raw, contract):
    base = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    unknown = dict(base, state='unobserved_delivery', businessScore=None, score=None,
                   businessObserved=False, businessFull=None, cases=[])
    try:
        answer = json.loads(re.sub(r'^\s*\x60{3}(?:json)?\s*|\s*\x60{3}\s*$', '', raw, flags=re.I))
    except json.JSONDecodeError:
        return unknown
    if not isinstance(answer, dict):
        return unknown

    cases = []
    achieved = 0
    for field, weight in WEIGHTS.items():
        observed, expected = answer.get(field), contract['reference'][field]
        if field.endswith('Recheck'):
            observed, expected = map(parse_recheck, (observed, expected))
            if observed is None:
                return unknown
            missing, extra = sorted(expected - observed), sorted(observed - expected)
            achieved += weight * len(observed & expected) / len(observed | expected)
            cases.append(dict(target=field, axis='business', passed=not missing and not extra,
                              missing=missing, extra=extra, weight=weight))
        else:
            if not isinstance(observed, dict):
                return unknown
            for claim, disposition in expected.items():
                actual = observed.get(claim)
                passed = actual == disposition
                if passed:
                    achieved += weight / len(expected)
                cases.append(dict(target=field, claim=claim, axis='business', passed=passed,
                                  expected=disposition, actual=actual, weight=weight / len(expected)))
    full = all(case['passed'] for case in cases)
    score = 100 if full else round(achieved, 8)
    return dict(base, state='normal_scored', businessScore=score, score=score,
                businessObserved=True, businessFull=full, cases=cases)

def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

def save(path, data):
    with path.open('x', encoding='utf-8') as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)
        handle.write('\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
