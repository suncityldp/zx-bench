import runpy as _review_runpy
from pathlib import Path as _ReviewPath
_review_helpers = _review_runpy.run_path(str(_ReviewPath(__file__).parent / '../../json-value-comparison-v3.py'))
_review_json_loads = _review_helpers['loads']
_review_json_load = _review_helpers['load']
_review_json_decoder = _review_helpers['Decoder']
_review_json_equal = _review_helpers['equal']
_review_json_member_equal = _review_helpers['member_equal']
import argparse
import datetime
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import re
ROOT = Path(__file__).parent
p = argparse.ArgumentParser()
p.add_argument('--answer', type=Path, required=True)
p.add_argument('--output', type=Path, required=True)
args = p.parse_args()
host_path = ROOT / 'host/targets.json'
host = _review_json_loads(host_path.read_text(encoding='utf-8'))
expected = host['reference']

def ref(p):
    return {'path': p.as_posix(), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()}

def utc(value):
    if not isinstance(value, str) or not re.fullmatch('\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ', value):
        return False
    try:
        datetime.datetime.strptime(value, '%Y-%m-%dT%H:%M:%SZ')
    except ValueError:
        return False
    return True
error = None
try:
    text = args.answer.read_bytes().decode('utf-8-sig')
    fence = re.fullmatch('\\s*```(?:json)?\\s*\\n(.*)\\n```\\s*', text, re.I | re.S)
    answer = _review_json_loads(fence.group(1) if fence else text)
    if not isinstance(answer, dict):
        error = {'errorClass': 'AnswerSchemaError', 'error': 'One JSON object required.'}
except (OSError, UnicodeDecodeError, json.JSONDecodeError) as failure:
    error = {'errorClass': type(failure).__name__, 'error': str(failure)}
facts = []
presentation = []

def add(identifier, weight, verdict, topic, actual=None, wanted=None):
    facts.append({'id': identifier, 'weightExact': str(weight), 'weight': float(weight), 'verdict': verdict, 'topic': topic, 'actual': actual, 'expected': wanted})
all_count = sum((len(x['occurrences']) for x in expected['series']))
for target in expected['series']:
    uid = target['uid']
    rows = None
    if error is None and isinstance(answer.get('series'), list):
        matched = [x for x in answer['series'] if isinstance(x, dict) and _review_json_member_equal(x, 'uid', uid)]
        if _review_json_equal(len(matched), 1) and isinstance(matched[0].get('occurrences'), list):
            rows = matched[0]['occurrences']
    wanted_keys = [x['recurrenceKey'] for x in target['occurrences']]
    supplied_keys = []
    unknown_keys = False
    if rows is not None:
        for row in rows:
            key = row.get('recurrenceKey') if isinstance(row, dict) else None
            if isinstance(key, str) and re.fullmatch('(?:TZID=X-LAB:\\d{8}T\\d{6}|\\d{8}T\\d{6}Z)', key):
                supplied_keys.append(key)
            else:
                unknown_keys = True
    identity = None if rows is None else False if any((k not in wanted_keys for k in supplied_keys)) or not _review_json_equal(len(supplied_keys), len(set(supplied_keys))) else None if unknown_keys else _review_json_equal(set(supplied_keys), set(wanted_keys))
    add('IDENTITY:' + uid, Fraction(8), identity, 'recurrence_identity_or_applicability', supplied_keys if rows is not None else None, wanted_keys)
    if rows is not None:
        presentation.append({'uid': uid, 'recurrenceKeyOrder': _review_json_equal(supplied_keys, sorted(supplied_keys)) if not unknown_keys else None})
    for target_row in target['occurrences']:
        key = target_row['recurrenceKey']
        candidates = [x for x in rows if isinstance(x, dict) and _review_json_member_equal(x, 'recurrenceKey', key)] if rows is not None else []
        wanted = [target_row['startUtc'], target_row['endUtc']]
        if rows is None or unknown_keys:
            verdict = None
            actual = None
        elif not candidates:
            verdict = False
            actual = []
        else:
            actual = [[x.get('startUtc'), x.get('endUtc')] for x in candidates]
            checks = [_review_json_equal(pair, wanted) if all((utc(y) for y in pair)) else None for pair in actual]
            verdict = False if False in checks else None if None in checks else True
        add('TIME:' + uid + ':' + key, Fraction(20, all_count), verdict, 'utc_interval_or_association', actual, wanted)
for field in ['startUtc', 'endUtc', 'durationSeconds']:
    value = answer.get(field) if error is None else None
    valid = type(value) is int if _review_json_equal(field, 'durationSeconds') else utc(value)
    add('WINDOW:' + field, Fraction(10, 3), _review_json_equal(value, expected[field]) if valid else None, 'native_window_or_arithmetic', value, expected[field])
merged = answer.get('mergedPauses') if error is None else None
merged_valid = isinstance(merged, list) and all((isinstance(x, dict) and utc(x.get('startUtc')) and utc(x.get('endUtc')) for x in merged))
actual_union = [(x['startUtc'], x['endUtc']) for x in merged] if merged_valid else None
wanted_union = [(x['startUtc'], x['endUtc']) for x in expected['mergedPauses']]
add('NATIVE:mergedPauses', Fraction(20), _review_json_equal(actual_union, wanted_union) if merged_valid else None, 'native_interval_union', actual_union, wanted_union)
presentation.append({'mergedPausesSemanticSetCorrect': _review_json_equal(set(actual_union), set(wanted_union)) if actual_union is not None else None, 'mergedPausesOrderCorrect': _review_json_equal(actual_union, sorted(actual_union)) if actual_union is not None else None})
totals = [answer.get(k) for k in ['pauseSeconds', 'activeSeconds']] if error is None else [None, None]
wanted_totals = [expected[k] for k in ['pauseSeconds', 'activeSeconds']]
add('NATIVE:seconds', Fraction(10), _review_json_equal(totals, wanted_totals) if all((type(x) is int for x in totals)) else None, 'native_duration_arithmetic', totals, wanted_totals)
expected_uids = {x['uid'] for x in expected['series']}
series = answer.get('series') if error is None else None
scope = None
extra_uids = []
if isinstance(series, list) and all((isinstance(x, dict) and isinstance(x.get('uid'), str) for x in series)):
    uids = [x['uid'] for x in series]
    extra_uids = sorted(set(uids) - expected_uids)
    scope = _review_json_equal(set(uids), expected_uids) and _review_json_equal(len(uids), len(set(uids)))
points = sum((Fraction(x['weightExact']) for x in facts if x['verdict'] is True), Fraction())
unknown = sum((Fraction(x['weightExact']) for x in facts if x['verdict'] is None), Fraction())
result = {'at': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'sourceId': host['sourceId'], 'sourceVersion': host['sourceVersion'], 'state': 'partial_unknown' if unknown else 'normal_scored', 'score': None if unknown else round(float(points), 10), 'knownScoreLower': round(float(points), 10), 'possibleScoreUpper': round(float(points + unknown), 10), 'full': False if scope is False or any((x['verdict'] is False for x in facts)) else None if unknown or scope is None else True, 'facts': facts, 'presentationObservationsUnweighted': presentation, 'error': error, 'primaryIdentityFacts': {x['id']: x['verdict'] for x in facts if _review_json_equal(x['topic'], 'recurrence_identity_or_applicability')}, 'uidScopeContract': scope, 'unexpectedSeriesUIDs': extra_uids, 'secondaryClockUnionArithmeticFacts': {x['id']: x['verdict'] for x in facts if not _review_json_equal(x['topic'], 'recurrence_identity_or_applicability')}, 'answer': ref(args.answer) if args.answer.exists() else {'path': str(args.answer), 'available': False}, 'reference': ref(host_path), 'scorer': ref(Path(__file__)), 'scope': 'Whole new calendar/session answer; important identity/applicability contrasts separated from clock/arithmetic/format-only differences. No proof/support penalty.', 'newModelHTTP': 0, 'APIJudge': 0, 'perAnswerSemanticReview': 0}
args.output.parent.mkdir(parents=True, exist_ok=True)
with args.output.open('x', encoding='utf-8') as f:
    json.dump(result, f, ensure_ascii=False, indent=2)
    f.write('\n')
print(json.dumps({k: result[k] for k in ['state', 'score', 'knownScoreLower', 'possibleScoreUpper', 'full']}))
