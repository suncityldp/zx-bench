import runpy as _review_runpy
from pathlib import Path as _ReviewPath
_review_helpers = _review_runpy.run_path(str(_ReviewPath(__file__).parent / '../../json-value-comparison-v3.py'))
_review_json_loads = _review_helpers['loads']
_review_json_load = _review_helpers['load']
_review_json_decoder = _review_helpers['Decoder']
_review_json_equal = _review_helpers['equal']
_review_json_member_equal = _review_helpers['member_equal']
from pathlib import Path
from fractions import Fraction
import re, json, sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
_review_dependency=_review_runpy.run_path(str(Path(__file__).parent / 'grade_redesign_json_v3.py'))
parse_format=_review_dependency['parse_format']

def compare(a, b):
    if isinstance(b, dict):
        return isinstance(a, dict) and _review_json_equal(a.keys(), b.keys()) and all((compare(a[k], b[k]) for k in b))
    if isinstance(b, list):
        return isinstance(a, list) and _review_json_equal(len(a), len(b)) and all((compare(x, y) for x, y in zip(a, b)))
    if isinstance(b, str) and re.fullmatch('-?\\d+(?:/\\d+)?', b):
        if type(a) not in (int, str):
            return False
        if isinstance(a, str) and (not re.fullmatch('[+-]?\\d+(?:/\\d+)?', a.strip())):
            return False
        try:
            return _review_json_equal(Fraction(a), Fraction(b))
        except (ValueError, ZeroDivisionError, OverflowError):
            return False
    return _review_json_equal(type(a), type(b)) and _review_json_equal(a, b)
c, a, o = map(Path, sys.argv[1:])
rules = _review_json_loads(c.read_text(encoding='utf-8'))
try:
    actual = parse_format(a.read_text(encoding='utf-8-sig').strip(), {'format': 'json'})
except ValueError:
    actual = None
parsed = isinstance(actual, dict)
goals = rules['expected']
marks = {g['id']: parsed and all((k in actual and compare(actual[k], goals[k]) for k in g['keys'])) for g in rules['groups']}
report = {'state': 'normal_scored', 'parseSucceeded': parsed, 'score': sum((g['weight'] for g in rules['groups'] if marks[g['id']])), 'full': all(marks.values()), 'facts': marks, 'gradingCoverage': 'whole_source', 'perAnswerSemanticCertificateRequired': False}
with o.open('x', encoding='utf-8') as f:
    json.dump(report, f, ensure_ascii=False, indent=2)
