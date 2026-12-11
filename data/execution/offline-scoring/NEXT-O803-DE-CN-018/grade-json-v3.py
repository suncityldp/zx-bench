import runpy as _review_runpy
from pathlib import Path as _ReviewPath
_review_helpers = _review_runpy.run_path(str(_ReviewPath(__file__).parent / '../../json-value-comparison-v3.py'))
_review_json_loads = _review_helpers['loads']
_review_json_load = _review_helpers['load']
_review_json_decoder = _review_helpers['Decoder']
_review_json_equal = _review_helpers['equal']
_review_json_member_equal = _review_helpers['member_equal']
from pathlib import Path
SID = 'DE-CN-018'
SLUG = 'payroll-fold-archive'
VERSION = f'4.0.0-{SLUG}'
WEIGHTS = dict(wall=30, timeline=30, indexed=40)
import json

def grade(text, contract):
    evidence = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    fence = '`' * 3
    text = text.strip()
    if text.startswith(fence) and text.endswith(fence) and ('\n' in text):
        text = text.split('\n', 1)[1][:-3]
    try:
        answer = _review_json_loads(text)
    except json.JSONDecodeError:
        answer = None
    if isinstance(answer, dict) and _review_json_equal(set(answer), {'report'}):
        answer = answer['report']
    if not isinstance(answer, dict) or not any((key in answer for key in WEIGHTS)):
        return dict(evidence, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for key, weight in WEIGHTS.items():
        actual, expected = (answer.get(key), contract['reference'][key])
        passed = _review_json_equal(actual, expected)
        cases.append(dict(target=key, axis='business', weight=weight, earned=weight if passed else 0, actual=actual, expected=expected, passed=passed))
    score = sum((case['earned'] for case in cases))
    return dict(evidence, state='normal_scored', businessObserved=True, businessScore=score, businessFull=_review_json_equal(score, 100), score=score, cases=cases)

def read(path):
    return _review_json_loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        output.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')
import sys
if _review_json_equal(__name__, '__main__'):
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
