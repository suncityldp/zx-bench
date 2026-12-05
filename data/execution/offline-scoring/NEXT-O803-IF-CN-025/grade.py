from pathlib import Path

NUMERALS = dict(enumerate('壹贰叁肆伍陆柒捌玖拾', 1))

SOURCE = 'IF-CN-025'

VERSION = '2.0.0-label-interleaving'

WEIGHTS = dict(distinctFinalStates=20, minimumAuditCost=10, separating=25, auditOptimal=15, eachLabel=3)

def distinct(states, positions):
    return len({tuple(state[i - 1] for i in positions) for state in states})

import json

import re

def number(value):
    if type(value) is int:
        return value
    return int(value) if isinstance(value, str) and re.fullmatch(r'[0-9]{1,6}', value.strip()) else None

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with path.open('x', encoding='utf-8') as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2)
        handle.write('\n')

def grade(contract_path, answer_path, output_path):
    contract = read(contract_path)
    raw = answer_path.read_text(encoding='utf-8-sig').strip()
    fence = re.fullmatch(r'\x60\x60\x60(?:json)?[^\S\n]*\n([\s\S]+?)\n\x60\x60\x60', raw, re.IGNORECASE)
    try:
        submitted = json.loads(fence[1] if fence else raw)
    except json.JSONDecodeError:
        submitted = None
    answer = submitted if isinstance(submitted, dict) else {}
    checks = []

    def record(target, weight, passed, actual):
        checks.append(dict(target=target, weight=weight, passed=passed, actual=actual, axis='business'))

    for key in ('distinctFinalStates', 'minimumAuditCost'):
        value = number(answer.get(key))
        if value is not None:
            record(key, WEIGHTS[key], value == contract[key], value)
    positions = answer.get('auditPositions')
    if isinstance(positions, list) and all(number(pos) in range(1, 11) for pos in positions):
        selected = {number(pos) for pos in positions}
        readings = distinct(contract['possibleStates'], selected)
        cost = sum(contract['costs'][pos - 1] for pos in selected)
        separates = readings == contract['distinctFinalStates']
        record('separating', WEIGHTS['separating'], separates, readings)
        record('auditOptimal', WEIGHTS['auditOptimal'], separates and cost == contract['minimumAuditCost'], cost)
    lines = answer.get('labelLines')
    if isinstance(lines, list):
        labels = {}
        for line in lines:
            parsed = re.fullmatch(r'\s*(10|[1-9])\s*(?:->|→)\s*([壹贰叁肆伍陆柒捌玖拾])\s*', line) if isinstance(line, str) else None
            if parsed is not None:
                labels.setdefault(int(parsed[1]), set()).add(parsed[2])
        for pos, values in labels.items():
            record(f'label_{pos}', WEIGHTS['eachLabel'], values == {NUMERALS[contract['currentState'][pos - 1]]},
                   sorted(values))
    score = sum(check['weight'] for check in checks if check['passed']) if checks else None
    save(output_path, dict(sourceId=SOURCE, sourceVersion=VERSION, state='normal_scored' if checks else 'unresolved',
                           parseSucceeded=isinstance(submitted, dict), businessObserved=bool(checks), score=score,
                           businessScore=score, businessFull=score == 100 if checks else None, cases=checks))

import sys

if __name__ == '__main__':
    grade(*map(Path, sys.argv[1:]))
