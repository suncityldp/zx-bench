import runpy as _review_runpy
from pathlib import Path as _ReviewPath
_review_helpers = _review_runpy.run_path(str(_ReviewPath(__file__).parent / '../../json-value-comparison-v3.py'))
_review_json_loads = _review_helpers['loads']
_review_json_load = _review_helpers['load']
_review_json_decoder = _review_helpers['Decoder']
_review_json_equal = _review_helpers['equal']
_review_json_member_equal = _review_helpers['member_equal']
from pathlib import Path
import json

def answer_object(path):
    raw = Path(path).read_text(encoding='utf-8-sig').strip()
    fence = chr(96) * 3
    if raw.startswith(fence) and raw.endswith(fence) and ('\n' in raw):
        raw = raw.split('\n', 1)[1][:-3]
    try:
        value = _review_json_loads(raw)
    except json.JSONDecodeError:
        return {}
    return value if isinstance(value, dict) else {}
SOURCE = 'HA-CN-008'
SLUG = 'migration-checkpoint-buffered-physical-delivery'
VERSION = '4.0.0-' + SLUG

def grade(answer, contract):
    expected = contract['wanted']
    observed = bool(set(answer).intersection(expected))
    cases = []
    for key, gold in expected.items():
        actual = answer.get(key)
        if isinstance(actual, dict):
            actual = {field: actual.get(field) for field in gold if field in actual}
        cases.append(dict(target=key, actual=actual, expected=gold, axis='business', passed=_review_json_equal(actual, gold)))
    score = 100 * sum((row['passed'] for row in cases)) / len(cases) if observed else None
    return dict(sourceId=SOURCE, sourceVersion=VERSION, state='normal_scored' if observed else 'carrier_unknown', businessObserved=observed, businessFull=observed and _review_json_equal(score, 100), businessScore=score, score=score, formatWeight=0, cases=cases)

def read(path):
    return _review_json_loads(Path(path).read_text(encoding='utf-8-sig'))
import sys

def write(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as handle:
        handle.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')
if _review_json_equal(__name__, '__main__'):
    c, a, o = map(Path, sys.argv[1:])
    write(o, grade(answer_object(a), read(c)))
