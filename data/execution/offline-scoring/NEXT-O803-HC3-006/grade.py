from pathlib import Path

CUTOFFS = {'initial': 10, 'audit': 18}

SID = 'HC3-006'

SLUG = 'certificate-minimum-quarantine'

VERSION = f'2.0.0-{SLUG}'

from collections import defaultdict

import json

def active(records, cutoff):
    visible = defaultdict(lambda: defaultdict(set))
    for row in records:
        if row['signed'] and row['seen'] <= cutoff:
            payload = (row['state'], row['cost'], json.dumps(row['alternatives'], sort_keys=True))
            visible[row['id']][row['rev']].add(payload)
    current = []
    for history in visible.values():
        latest = history[max(history)]
        if len(latest) == 1:
            state, cost, options = next(iter(latest))
            if state == 'active':
                current.append((cost, json.loads(options)))
    return current

def cost(assignment, records):
    return sum(fee for fee, options in records if not any(
        all(assignment[key] == target for key, target in option.items()) for option in options))

DOMAINS = dict(E1='ABC', E2='ABCD', E3='CDEF', E4='AEG', E5='DFH', E6='AGHI', E7='EGI')

def valid(assignment):
    return (isinstance(assignment, dict) and assignment.keys() == DOMAINS.keys()
            and all(isinstance(value, str) and value in set(DOMAINS[key]) for key, value in assignment.items())
            and len(set(assignment.values())) == len(DOMAINS))

def grade(raw, contract):
    base = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    raw = raw.strip()
    fence = '\x60' * 3
    if raw.startswith(fence) and raw.endswith(fence) and '\n' in raw:
        raw = raw.split('\n', 1)[1][:-3]
    try:
        answer = json.loads(raw)
    except json.JSONDecodeError:
        answer = None
    if not isinstance(answer, dict) or not any(isinstance(answer.get(key), dict) for key in CUTOFFS):
        return dict(base, state='answer_unparsed', businessObserved=False, businessFull=None,
                    businessScore=None, score=None, cases=[])
    cases = []
    for window, cutoff in CUTOFFS.items():
        actual = answer.get(window)
        actual = actual if isinstance(actual, dict) else {}
        expected = contract['reference'][window]
        records = active(contract['archive'], cutoff)
        best, constrained = actual.get('best'), actual.get('without_G')
        best_cost = cost(best, records) if valid(best) else None
        no_g_cost = cost(constrained, records) if valid(constrained) and 'G' not in constrained.values() else None
        claims = actual.get('coverage')
        claims = claims if isinstance(claims, dict) else {}
        checks = [
            ('minimum_cost', 10, type(actual.get('minimum')) is int and actual['minimum'] == expected['minimum'],
             actual.get('minimum'), expected['minimum']),
            ('ordinary_minimum_witness', 7, best_cost == expected['minimum'], best_cost, expected['minimum']),
            ('exclusion_minimum_witness', 6, no_g_cost == contract['withoutGCost'][window], no_g_cost,
             contract['withoutGCost'][window]),
        ]
        for target, gold in expected['coverage'].items():
            checks.append((f'coverage_{target}', 3, claims.get(target) == gold, claims.get(target), gold))
        cases += [dict(window=window, target=target, axis='business', weight=weight, passed=passed,
                       earned=weight if passed else 0, actual=actual_value, expected=expected_value)
                  for target, weight, passed, actual_value, expected_value in checks]
    score = sum(case['earned'] for case in cases)
    return dict(base, state='normal_scored', businessObserved=True, businessFull=score == 100,
                businessScore=score, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as out:
        out.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
