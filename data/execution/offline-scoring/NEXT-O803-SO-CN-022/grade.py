from pathlib import Path

SID = 'SO-CN-022'

SLUG = 'session-completion-receipts'

VERSION = f'2.0.0-{SLUG}'

WEIGHTS = {'group': 15, 'gather': 25, 'shield': 20, 'recover': 25, 'cancel': 15}

import json

def grade(text, reference):
    basis = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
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
    if not isinstance(answer, dict) or not any(key in answer for key in WEIGHTS):
        return dict(basis, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for target, weight in WEIGHTS.items():
        actual = answer.get(target)
        expected = reference[target]
        passed = isinstance(actual, dict) and all(
            key in actual and actual[key] == value for key, value in expected.items()
        )
        cases.append(dict(target=target, axis='business', weight=weight, earned=weight if passed else 0,
                          actual=actual, expected=expected, passed=passed))
    score = sum(case['earned'] for case in cases)
    return dict(basis, state='normal_scored', businessObserved=True,
                businessFull=score == 100, businessScore=score, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        output.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)['reference']))
