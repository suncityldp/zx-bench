"""Evaluate one submitted delivery against a frozen whole-question rubric."""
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
import re
import subprocess
import sys

def strict_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate object member')
        result[key] = value
    return result

def forbidden_number(value):
    raise ValueError('Invalid JSON number ' + value)

def parse_format(raw, contract):
    fmt = contract['format']
    start = chr(96) * 3
    if raw.startswith(start) and raw.endswith(start):
        label, raw = raw[len(start):].split('\n', 1)
        if label.strip().casefold() not in ('', fmt, 'yml' if _review_json_equal(fmt, 'yaml') else fmt):
            raise ValueError('Incorrect fence language')
        raw = raw[:-len(start)].rstrip()
    if _review_json_equal(fmt, 'json'):
        return _review_json_loads(raw, object_pairs_hook=strict_object, parse_constant=forbidden_number)
    parser = contract['parser']['path']
    report = subprocess.run([sys.executable, '-B', '-X', 'utf8', parser], input=json.dumps({'format': fmt, 'text': raw}, ensure_ascii=False), encoding='utf-8', capture_output=True, check=True)
    parsed = _review_json_loads(report.stdout)
    if not parsed['ok']:
        raise ValueError(parsed['error'])
    value = parsed['value']
    if _review_json_equal(fmt, 'csv'):
        columns = contract['csvColumns']
        if not _review_json_equal(len(value), len(contract['expected']['rows'])) or any((not _review_json_equal(set(row), set(columns)) for row in value)):
            raise ValueError('Wrong row count or header set')
        numeric = ('minCount', 'maxCount', 'bestRank', 'worstRank')
        for row in value:
            if any((not re.fullmatch('[+-]?[0-9]+', row[k]) for k in numeric)):
                raise ValueError('Expected integer count/rank')
            for k in numeric:
                row[k] = str(int(row[k]))
        return {'rows': value}
    return value

def equal(a, b):
    if type(a) is not type(b):
        return False
    if isinstance(b, dict):
        return _review_json_equal(a.keys(), b.keys()) and all((equal(a[k], b[k]) for k in b))
    if isinstance(b, list):
        return _review_json_equal(len(a), len(b)) and all((equal(x, y) for x, y in zip(a, b)))
    return _review_json_equal(a, b)

def score_answer(raw, contract):
    try:
        answer = parse_format(raw.strip(), contract)
    except ValueError:
        answer = None
    parsed = isinstance(answer, dict)
    expected = contract['expected']
    decisions = {}
    for group in contract['groups']:
        if 'columns' in group and parsed:
            columns = group['columns']
            actual = [{k: r[k] for k in columns} for r in answer['rows']]
            target = [{k: r[k] for k in columns} for r in expected['rows']]
            decisions[group['id']] = equal(actual, target)
        else:
            decisions[group['id']] = parsed and all((k in answer and equal(answer[k], expected[k]) for k in group['keys']))
    score = sum((g['weight'] for g in contract['groups'] if decisions[g['id']]))
    return {'state': 'normal_scored', 'score': score, 'full': all(decisions.values()), 'parseSucceeded': parsed, 'facts': decisions, 'businessObserved': parsed, 'perAnswerSemanticCertificateRequired': False}
if _review_json_equal(__name__, '__main__'):
    contract, answer, output = map(Path, sys.argv[1:])
    result = score_answer(answer.read_text(encoding='utf-8-sig'), _review_json_loads(contract.read_text(encoding='utf-8-sig')))
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
