from pathlib import Path

SID = 'SO-CN-019'

SLUG = 'order-notice-envelope'

VERSION = f'2.0.0-{SLUG}'

WEIGHTS = dict(normal=25, reissued=25, explicit=25, ambiguous=25)

def equivalent(actual, expected):
    if expected is None:
        return actual is None
    if not isinstance(actual, dict) or not isinstance(actual.get('to'), list):
        return False
    return (actual.get('from') == expected['from']
            and actual.get('visible_blind_copy') is expected['visible_blind_copy']
            and all(isinstance(address, str) for address in actual['to'])
            and sorted(actual['to']) == sorted(expected['to']))

import json

def grade(text, contract):
    evidence = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    fence = '\x60' * 3
    text = text.strip()
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text = text.split('\n', 1)[1][:-3]
    try:
        answer = json.loads(text)
    except json.JSONDecodeError:
        answer = None
    if isinstance(answer, dict) and set(answer) == {'report'}:
        answer = answer['report']
    if not isinstance(answer, dict) or not any(key in answer for key in WEIGHTS):
        return dict(evidence, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for name, weight in WEIGHTS.items():
        actual, expected = answer.get(name), contract['reference'][name]
        passed = name in answer and equivalent(actual, expected)
        cases.append(dict(target=name, axis='business', weight=weight, earned=weight if passed else 0,
                          actual=actual, expected=expected, passed=passed))
    score = sum(case['earned'] for case in cases)
    return dict(evidence, state='normal_scored', businessObserved=True, businessScore=score,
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
