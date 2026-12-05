from pathlib import Path

MEASURED = {
    '3.12.14': {'failure': ['meter_error', 'invoice'],
                'operator': ['meter_error', 'invoice'],
                'withdraw': ['cancel_at_group', 'invoice'],
                'two_requests': ['meter_error', 'invoice']},
    '3.14.3': {'failure': ['meter_error', 'invoice'],
               'operator': ['meter_error', 'cancel_before_invoice'],
               'withdraw': ['invoice'],
               'two_requests': ['meter_error', 'cancel_before_invoice']},
}

SOURCE = 'IF-CN-015'

VERSION = '3.0.0-meter-cancellation-release'

import json

def grade(content, contract):
    try:
        text = content.strip()
        fence = chr(96) * 3
        if text.startswith(fence) and text.endswith(fence):
            text = text.split('\n', 1)[1][:-3]
        answer = json.loads(text)
        if not isinstance(answer, dict):
            raise ValueError('Expected result object')
    except (ValueError, IndexError):
        return dict(sourceId=SOURCE, sourceVersion=VERSION, state='answer_unparsed', formatWeight=0,
                    businessObserved=False, businessFull=None, businessScore=None, score=None)
    expected = contract['expected']
    cases = []
    for version in MEASURED:
        submitted = answer.get(version)
        submitted = submitted if isinstance(submitted, dict) else {}
        for mode, receipts in expected[version].items():
            actual = submitted.get(mode)
            passed = actual == receipts
            cases.append(dict(axis='business', target=version + '/' + mode, weight=10, passed=passed,
                              actual=actual, expected=receipts))
    actual = answer.get('eligible')
    passed = isinstance(actual, list) and all(isinstance(item, str) for item in actual) and sorted(actual) == expected['eligible']
    cases.append(dict(axis='business', target='classroom_release', weight=20, passed=passed,
                      actual=actual, expected=expected['eligible']))
    score = sum(item['weight'] for item in cases if item['passed'])
    return dict(sourceId=SOURCE, sourceVersion=VERSION, state='normal_scored', formatWeight=0,
                businessObserved=True, businessFull=score == 100, businessScore=score, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

import sys

def write(path, value):
    payload = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n'
    with path.open('x', encoding='utf-8', newline='\n') as handle:
        handle.write(payload)

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    write(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
