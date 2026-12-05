from pathlib import Path

SID = 'DE-CN-002'

SLUG = 'review-export-enumeration'

VERSION = f'2.0.0-{SLUG}'

WEIGHTS = dict(fresh_wire=25, fresh_spread=30, copy_check=25, reused=20)

import json

def grade(text, contract):
    base = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    text = text.strip()
    fence = '\x60' * 3
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text = text.split('\n',1)[1][:-3]
    try:
        answer = json.loads(text)
    except json.JSONDecodeError:
        answer = None
    if not isinstance(answer, dict) or not any(key in answer for key in WEIGHTS):
        return dict(base, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for key, weight in contract['weights'].items():
        expected = contract['reference'][key]
        actual = answer.get(key)
        passed = actual == expected
        cases.append(dict(target=key, axis='business', weight=weight, earned=weight if passed else 0,
                          actual=actual, expected=expected, passed=passed))
    score = sum(item['earned'] for item in cases)
    return dict(base, state='normal_scored', businessObserved=True, score=score,
                businessScore=score, businessFull=score == 100, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, data):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        output.write(data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
