from pathlib import Path

SID = 'DE-CN-023'

SLUG = 'contract-archive-aliases'

VERSION = f'2.0.0-{SLUG}'

WEIGHTS = dict(counterparty=20, intake=10, current=15, signed_revision=20, certified_alias=25, export=10)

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
    if isinstance(answer, dict) and set(answer) == {'report'}:
        answer = answer['report']
    if not isinstance(answer, dict) or not any(key in answer for key in WEIGHTS):
        return dict(basis, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for name, weight in WEIGHTS.items():
        actual = answer.get(name)
        expected = contract['reference'][name]
        # Accept an equivalent integer amount without making its carrier a business deduction.
        if isinstance(actual, list) and len(actual) == 3 and type(actual[2]) is int:
            actual = [*actual[:2], str(actual[2])]
        passed = actual == expected
        cases.append(dict(target=name, axis='business', weight=weight, earned=weight if passed else 0,
                          actual=actual, expected=expected, passed=passed))
    score = sum(case['earned'] for case in cases)
    return dict(basis, state='normal_scored', businessObserved=True, businessScore=score,
                businessFull=score == 100, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        output.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
