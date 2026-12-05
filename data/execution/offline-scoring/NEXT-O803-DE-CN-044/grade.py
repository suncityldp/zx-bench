from pathlib import Path

MODES = ('shared', 'separate', 'normalized')

SOURCE, SLUG = 'DE-CN-044', 'repeated-hour-amendment-eligibility'

SOURCE, SLUG = 'DE-CN-044', 'repeated-hour-amendment-eligibility'

VERSION = '2.0.0-' + SLUG

WEIGHTS = {'monthly_fee': 12, 'payment_terms_days': 11, 'service_end': 10}

import json

def grade(text, contract):
    if text.strip().startswith(tuple(marker*3 for marker in ('~', chr(96)))):
        text = '\n'.join(text.strip().splitlines()[1:-1])
    try:
        answer = json.loads(text)
    except json.JSONDecodeError:
        answer = None
    base = dict(sourceId=SOURCE, sourceVersion=VERSION, formatWeight=0)
    if not isinstance(answer, dict) or not any(isinstance(answer.get(mode),dict) for mode in MODES):
        return dict(base, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for mode, reference in contract['reference'].items():
        result = answer.get(mode)
        for field, expected in reference.items():
            actual = result.get(field) if isinstance(result,dict) else None
            weight = WEIGHTS[field] + (mode=='normalized' and field=='service_end')
            passed = type(actual) is type(expected) and actual == expected
            cases.append(dict(target=f'{mode}.{field}', axis='business', actual=actual,
                              expected=expected, passed=passed, weight=weight, earned=weight if passed else 0))
    score = sum(case['earned'] for case in cases)
    return dict(base, state='normal_scored', businessObserved=True, businessScore=score,
                businessFull=score==100, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as file:
        file.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2)+'\n')

import sys

if __name__ == '__main__':
    contract, answer, out = map(Path, sys.argv[1:])
    save(out, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
