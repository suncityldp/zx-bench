import runpy as _review_runpy
from pathlib import Path as _ReviewPath
_review_helpers = _review_runpy.run_path(str(_ReviewPath(__file__).parent / '../../json-value-comparison-v3.py'))
_review_json_loads = _review_helpers['loads']
_review_json_load = _review_helpers['load']
_review_json_decoder = _review_helpers['Decoder']
_review_json_equal = _review_helpers['equal']
_review_json_member_equal = _review_helpers['member_equal']
from pathlib import Path
REPORTS = ('capture_1', 'capture_2', 'final')
SOURCE = 'DE-CN-033'
SLUG = 'sales-trigger-conflict-replay'
VERSION = '3.0.0-' + SLUG
WEIGHTS = {'capture_1': {'booked': 15, 'delivered': 10}, 'capture_2': {'booked': 15, 'input': 8, 'delivered': 7}, 'final': {'booked': 15, 'total': 7, 'by_region': 8, 'by_product': 8, 'leader': 7}}
import json

def grade(text, contract):
    decoded = None
    decoder = _review_json_decoder()
    for i, char in enumerate(text):
        if not _review_json_equal(char, '{'):
            continue
        try:
            obj, _ = decoder.raw_decode(text[i:])
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and set(obj).intersection(REPORTS):
            decoded = obj
            break
    base = dict(sourceId=SOURCE, sourceVersion=VERSION, formatWeight=0)
    if decoded is None:
        return dict(base, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    cases = []
    for stage, fields in WEIGHTS.items():
        view = decoded.get(stage)
        view = view if isinstance(view, dict) else {}
        for field, weight in fields.items():
            actual = view.get(field)
            expected = contract['reference'][stage][field]
            if isinstance(expected, list):
                valid = isinstance(actual, list) and all((isinstance(x, str) for x in actual)) and _review_json_equal(sorted(actual), expected)
            else:
                valid = type(actual) is type(expected) and _review_json_equal(actual, expected)
            cases.append(dict(target=f'{stage}.{field}', weight=weight, passed=valid, axis='business', actual=actual, expected=expected, earned=weight if valid else 0))
    score = sum((item['earned'] for item in cases))
    return dict(base, state='normal_scored', businessObserved=True, businessScore=score, businessFull=_review_json_equal(score, 100), score=score, cases=cases)

def read(path):
    return _review_json_loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        output.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')
import sys
if _review_json_equal(__name__, '__main__'):
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
