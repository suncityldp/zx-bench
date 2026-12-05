from pathlib import Path

SID = 'SO-CN-016'

SLUG = 'rss-transform-audit'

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
    if not isinstance(answer, dict) or not any(isinstance(answer.get(key), list) for key in contract['reference']):
        return dict(basis, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for key, expected in contract['reference'].items():
        actual = answer.get(key)
        valid = isinstance(actual, list) and all(isinstance(row, list) and len(row) == 3 and
                                                all(isinstance(item, str) for item in row) for row in actual)
        actual_keys = [row[:2] for row in actual] if valid else None
        expected_keys = [row[:2] for row in expected]
        cases.append(dict(target=key + '.published', weight=30, actual=actual_keys,
                          expected=expected_keys, passed=actual_keys == expected_keys))
        for guid, revision, previous in expected:
            matches = [row[2] for row in actual if row[:2] == [guid, revision]] if valid else []
            cases.append(dict(target=key + '.' + revision + '.previous', weight=20 / len(expected),
                              actual=matches, expected=previous, passed=matches == [previous]))
    for item in cases:
        item.update(axis='business', earned=item['weight'] if item['passed'] else 0)
    full = all(c['passed'] for c in cases)
    score = 100 if full else round(sum(c['earned'] for c in cases), 8)
    return dict(basis, state='normal_scored', businessObserved=True, businessFull=full, score=score,
                businessScore=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as out:
        out.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
