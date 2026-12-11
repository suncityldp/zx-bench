import runpy as _review_runpy
from pathlib import Path as _ReviewPath
_review_helpers = _review_runpy.run_path(str(_ReviewPath(__file__).parent / '../../json-value-comparison-v3.py'))
_review_json_loads = _review_helpers['loads']
_review_json_load = _review_helpers['load']
_review_json_decoder = _review_helpers['Decoder']
_review_json_equal = _review_helpers['equal']
_review_json_member_equal = _review_helpers['member_equal']
from pathlib import Path
SID = 'SO-CN-058'
VERSION = '2.0.0-settlement-snapshot-invariants'

def held_set(value):
    if isinstance(value, list) and all((type(x) is str for x in value)):
        return set(value)
    return None

def integer_map(value):
    if isinstance(value, dict) and all((type(x) is int for x in value.values())):
        return value
    return None
import json

def payment_parts(value):
    if not isinstance(value, dict) or any((not isinstance(row, list) or not _review_json_equal(len(row), 2) or type(row[0]) is not str for row in value.values())):
        return (None, None)
    identities = {key: row[0] for key, row in value.items()}
    amounts = integer_map({key: row[1] for key, row in value.items()})
    return (identities, amounts)
import re

def grade(raw, contract):
    raw = raw.strip()
    fence = re.fullmatch('```(?:json)?\\s*\\n(.*?)\\n```', raw, re.IGNORECASE | re.DOTALL)
    try:
        answer = _review_json_loads(fence[1] if fence else raw)
    except ValueError:
        answer = None
    result = dict(sourceId=SID, sourceVersion=VERSION, parseSucceeded=isinstance(answer, dict))
    if not result['parseSucceeded']:
        return dict(result, state='unreadable_json', score=None, businessScore=None, businessFull=None, businessObserved=False, cases=[])
    cases = []
    seen = answer.get('snapshots')
    for name, expected in contract['expected']['snapshots'].items():
        actual = seen.get(name) if isinstance(seen, dict) else None
        actual = actual if isinstance(actual, dict) else {}
        ids, amounts = payment_parts(actual.get('settled'))
        correct_ids, correct_amounts = payment_parts(expected['settled'])
        held = held_set(actual.get('held'))
        book = integer_map(actual.get('book'))
        observed_total = actual.get('usableTotal')
        for target, weight, want, got, ok in [('settled_identity_and_sku', 5, correct_ids, ids, _review_json_equal(ids, correct_ids)), ('settled_amounts', 2, correct_amounts, amounts, _review_json_equal(amounts, correct_amounts)), ('active_holds', 2, expected['held'], actual.get('held'), _review_json_equal(held, held_set(expected['held']))), ('book_balance_and_membership', 2, expected['book'], book, _review_json_equal(book, expected['book'])), ('usable_total', 1, expected['usableTotal'], observed_total, type(observed_total) is int and _review_json_equal(observed_total, expected['usableTotal']))]:
            cases.append(dict(target=f'{name}/{target}', weight=weight, expected=want, actual=got, passed=ok, axis='business'))
    events = answer.get('events')
    for name, target in contract['expected']['events'].items():
        current = events.get(name) if isinstance(events, dict) else None
        current = current if isinstance(current, dict) else {}
        cases.append(dict(target=f'{name}/native_outcome', weight=4, expected=target['code'], actual=current.get('code'), passed=_review_json_member_equal(current, 'code', target['code']), axis='business'))
        cases.append(dict(target=f'{name}/transaction_open', weight=4, expected=target['inTransaction'], actual=current.get('inTransaction'), passed=current.get('inTransaction') is target['inTransaction'], axis='business'))
    score = sum((c['weight'] for c in cases if c['passed']))
    return dict(result, state='normal_scored', score=score, businessScore=score, businessObserved=True, businessFull=_review_json_equal(score, 100), cases=cases)

def read(path):
    return _review_json_loads(Path(path).read_text(encoding='utf-8-sig'))
import sys

def write(path, value):
    with path.open('x', encoding='utf8') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
if _review_json_equal(__name__, '__main__'):
    contract, answer, dest = map(Path, sys.argv[1:])
    write(dest, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
