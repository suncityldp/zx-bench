from pathlib import Path

RUBRIC = dict(zip(('R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'), (15, 20, 15, 20, 15, 10, 5)))

SID = 'CP-L3-SEM-CS-002'

SLUG = 'settlement-rail-conversions'

VERSION = f'2.0.0-{SLUG}'

import json

def grade(text, contract):
    base = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    text = text.strip()
    fence = '\x60' * 3
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text = text.split('\n', 1)[1][:-3]
    try:
        answer = json.loads(text)
    except json.JSONDecodeError:
        answer = None
    if isinstance(answer, dict) and set(answer) == {'report'}:
        answer = answer['report']
    if not isinstance(answer, dict) or not any(key in answer for key in RUBRIC):
        return dict(base, state='carrier_unknown', businessObserved=False, businessFull=None, businessScore=None)
    cases = []
    for key, weight in contract['rubric'].items():
        expected = contract['reference'][key]
        actual = answer.get(key)
        passed = actual == expected
        cases.append(dict(target=key, axis='business', weight=weight, earned=weight if passed else 0,
                          actual=actual, expected=expected, passed=passed))
    score = sum(case['earned'] for case in cases)
    return dict(base, state='normal_scored', businessObserved=True, businessFull=score == 100,
                businessScore=score, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        output.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
