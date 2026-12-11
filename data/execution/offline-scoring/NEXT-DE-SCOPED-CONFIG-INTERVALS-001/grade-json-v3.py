import runpy as _review_runpy
from pathlib import Path as _ReviewPath
_review_helpers = _review_runpy.run_path(str(_ReviewPath(__file__).parent / '../../json-value-comparison-v3.py'))
_review_json_loads = _review_helpers['loads']
_review_json_load = _review_helpers['load']
_review_json_decoder = _review_helpers['Decoder']
_review_json_equal = _review_helpers['equal']
_review_json_member_equal = _review_helpers['member_equal']
from pathlib import Path
import json, sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
_review_dependency=_review_runpy.run_path(str(Path(__file__).parent / 'grade_redesign_json_v3.py'))
parse_format=_review_dependency['parse_format']
equal=_review_dependency['equal']

def read(path):
    return _review_json_loads(path.read_text(encoding='utf-8-sig'))

def value_at(obj, pointer):
    for field in pointer.strip('/').split('/'):
        if not isinstance(obj, dict) or field not in obj:
            return (False, None)
        obj = obj[field]
    return (True, obj)

def normalize(answer, paths):
    for pointer in paths:
        parent, field = pointer.rsplit('/', 1)
        found, data = value_at(answer, parent)
        if found and isinstance(data, dict) and isinstance(data.get(field), list) and all((isinstance(x, str) for x in data[field])):
            data[field] = sorted(data[field])
    return answer

def score_answer(raw, contract):
    try:
        answer = parse_format(raw.strip(), contract)
    except ValueError:
        answer = None
    good = isinstance(answer, dict)
    expected = contract['expected']
    facts = {}
    if good:
        normalize(answer, contract['unordered'])
    for group in contract['groups']:
        facts[group['id']] = good and all(((observed := value_at(answer, part))[0] and equal(observed[1], value_at(expected, part)[1]) for part in group['keys']))
    return {'state': 'normal_scored', 'score': sum((x['weight'] for x in contract['groups'] if facts[x['id']])), 'full': all(facts.values()), 'parseSucceeded': good, 'facts': facts, 'businessObserved': good, 'perAnswerSemanticCertificateRequired': False}
if _review_json_equal(__name__, '__main__'):
    rules, answer, out = map(Path, sys.argv[1:])
    result = score_answer(answer.read_text(encoding='utf-8-sig'), read(rules))
    with out.open('x', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
        f.write('\n')
