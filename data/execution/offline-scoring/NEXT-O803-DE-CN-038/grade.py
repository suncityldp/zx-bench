from pathlib import Path

SID = 'DE-CN-038'

SLUG = 'order-audit-possible-histories'

VERSION = f'2.0.0-{SLUG}'

WEIGHTS = dict(end_states=4.5, always=2.5, sometimes=2.5, paths=3)

WINDOWS = {'desk': 12, 'audit': 19}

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
    if not isinstance(answer, dict) or not any(isinstance(answer.get(key), dict) for key in WINDOWS):
        return dict(base, state='answer_unparsed', businessObserved=False, businessFull=None,
                    businessScore=None, score=None, cases=[])
    cases = []
    for window, orders in contract['reference'].items():
        submitted = answer.get(window)
        submitted = submitted if isinstance(submitted, dict) else {}
        for order, expected in orders.items():
            actual = submitted.get(order)
            actual = actual if isinstance(actual, dict) else {}
            for target, weight in WEIGHTS.items():
                value = actual.get(target)
                if target != 'paths' and isinstance(value, list) and all(isinstance(item, str) for item in value):
                    value = sorted(set(value))
                passed = value == expected[target]
                cases.append(dict(window=window, order=order, target=target, axis='business', weight=weight,
                                  earned=weight if passed else 0, passed=passed, actual=value,
                                  expected=expected[target]))
    score = sum(case['earned'] for case in cases)
    return dict(base, state='normal_scored', businessObserved=True, businessFull=score == 100,
                businessScore=score, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with path.open('x', encoding='utf-8', newline='\n') as output:
        output.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
