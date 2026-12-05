from pathlib import Path

SID = 'SO-CN-056'

SLUG = 'versioned-manifest-rebase'

VERSION = '2.0.0-' + SLUG

import json

import re

def grade(raw, contract):
    base = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    try:
        answer = json.loads(re.sub(r'^\s*\x60{3}(?:json)?\s*|\s*\x60{3}\s*$', '', raw, flags=re.I))
    except json.JSONDecodeError:
        answer = None
    weight = {'outcomes': 30, 'zones': 50, 'remap': 20}
    if not isinstance(answer, dict) or not all(isinstance(answer.get(k), dict) for k in weight):
        return dict(base, state='unobserved_delivery', businessScore=None, score=None,
                    businessObserved=False, businessFull=None, cases=[])
    cases = []
    for target, points in weight.items():
        expected, observed = contract['reference'][target], answer[target]
        keys = expected.keys() | observed.keys()
        for key in sorted(keys):
            passed = key in expected and key in observed and expected[key] == observed[key]
            cases.append(dict(target=target, key=key, passed=passed, weight=points / len(keys),
                              expected=expected.get(key), actual=observed.get(key), axis='business'))
    full = all(case['passed'] for case in cases)
    score = 100 if full else round(sum(case['weight'] for case in cases if case['passed']), 8)
    return dict(base, state='normal_scored', businessScore=score, score=score,
                businessObserved=True, businessFull=full, cases=cases)

def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

def save(path, data):
    with path.open('x', encoding='utf-8') as out:
        json.dump(data, out, ensure_ascii=False, indent=2)
        out.write('\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
