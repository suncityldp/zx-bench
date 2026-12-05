from pathlib import Path

BASE = '<route city="North Bay" id="007"/><route city="Harbor" id="7"/>'

CASES = {
    'A': BASE + '<dispatch city=" North   Bay " id="7" channel="wind"/>',
    'B': BASE + '<dispatch city="East" id="7" channel="wind"/>',
    'C': BASE + '<dispatch city="Harbor" channel="wind"/><dispatch city="Harbor" channel="wind"/>',
    'D': BASE + '<dispatch id="999" channel="wind"/>',
    'E': '<route city="North Bay"/><dispatch city="North Bay" channel="wind"/>',
    'F': BASE + '<route city="North  Bay" id="+7"/><dispatch city="North Bay" id="7" channel="wind"/>',
    'G': BASE + '<dispatch city="Harbor" id="7" channel="wind"/><dispatch city="Harbor" id="007" channel=" wind "/>',
    'H': BASE + '<dispatch city="Harbor" id="7" channel="wind"/><dispatch city="Harbor" id="007" channel="rain"/>',
    'I': BASE + '<dispatch city="Harbor" id="7" channel="wind"/><dispatch city="North Bay" id="7" channel="wind"/>',
    'J': BASE + '<dispatch city="Harbor" id="7" channel=""/><dispatch city="Harbor" id="007" channel=" "/>',
}

SID = 'SO-CN-014'

SLUG = 'weather-route-keys'

VERSION = f'2.0.0-{SLUG}'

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
    values = answer.get('accepted') if isinstance(answer, dict) else None
    if not isinstance(values, list) or not all(isinstance(value, str) and value in CASES for value in values):
        return dict(basis, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    accepted = set(values)
    cases = []
    for key in CASES:
        expected = key in contract['reference']
        actual = key in accepted
        passed = actual == expected
        cases.append(dict(target=key, axis='business', weight=10, earned=10 if passed else 0,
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
