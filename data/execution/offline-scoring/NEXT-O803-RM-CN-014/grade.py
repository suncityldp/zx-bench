from pathlib import Path

SID = 'RM-CN-014'

SLUG = 'meeting-fold-ledger'

VERSION = f'2.0.0-{SLUG}'

WEIGHTS = dict(booked=25, early=10, late=15, utc=10, physical=15, cancelled=10, remaining=15)

import json

def grade(text, contract):
    basis = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    text = text.strip()
    fence = '\x60' * 3
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text = text.split('\n', 1)[1][:-3]
    try:
        answer = json.loads(text)
    except json.JSONDecodeError:
        answer = None
    if not isinstance(answer, dict) or not any(key in answer for key in WEIGHTS):
        return dict(basis, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for key, weight in WEIGHTS.items():
        expected = contract['reference'][key]
        actual = answer.get(key)
        passed = key in answer and actual == expected
        cases.append(dict(target=key, axis='business', weight=weight, earned=weight if passed else 0,
                          actual=actual, expected=expected, passed=passed))
    score = sum(item['earned'] for item in cases)
    return dict(basis, state='normal_scored', businessObserved=True, businessFull=score == 100,
                score=score, businessScore=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as out:
        out.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
