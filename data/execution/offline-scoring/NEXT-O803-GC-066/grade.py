from pathlib import Path

COSTS = (5, 2, 7, 6, 3, 6, 2, 4, 8, 2, 4, 5)

PROBES = tuple(f'R{i:02d}' for i in range(1, len(COSTS) + 1))

READINGS = {
    'read1': ('R01 R02 R04 R07 R10', '11000'),
    'read2': ('R02 R03 R06 R09', '1110'),
    'read3': ('R03 R04 R07 R08 R10 R12', '000000'),
}

SID = 'GC-066'

SLUG = 'cause-receipt-correction'

VERSION = f'2.0.0-{SLUG}'

WEIGHTS = {'plan_coverage': 35, 'plan_cost': 35, 'read1': 10, 'read2': 10, 'read3': 10}

WORLDS = [
    ('W1', 'WEATHER', '110110001100'), ('W2', 'WEATHER', '100011011000'),
    ('S1', 'SUPPLY', '010001110011'), ('S2', 'SUPPLY', '001010100111'),
    ('B1', 'BOTH', '001101010101'), ('B2', 'BOTH', '000000011110'),
    ('N1', 'NEITHER', '111101101010'), ('N2', 'NEITHER', '111000000001'),
]

from itertools import combinations

def distinguish(indices):
    return all(sum(bits[i] != other[i] for i in indices) >= 3
               for (_, label, bits), (_, label2, other) in combinations(WORLDS, 2) if label != label2)

import json

def grade(text, contract):
    basis = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    text = text.strip()
    fence = '\x60' * 3
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text = text.split('\n', 1)[1][:-3]
    try:
        answer = json.loads(text)
    except json.JSONDecodeError:
        answer = None
    if isinstance(answer, dict) and set(answer) == {'report'}:
        answer = answer['report']
    if not isinstance(answer, dict) or not any(key in answer for key in ('plan', *READINGS)):
        return dict(basis, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    plan = answer.get('plan')
    valid = (isinstance(plan, list) and all(isinstance(p, str) and p in PROBES for p in plan)
             and len(plan) == len(set(plan)))
    indices = tuple(PROBES.index(probe) for probe in plan) if valid else ()
    coverage = valid and distinguish(indices)
    cost = sum(COSTS[i] for i in indices) if valid else None
    collisions = []
    for (world, label, bits), (other, label2, bits2) in combinations(WORLDS, 2):
        distance = sum(bits[i] != bits2[i] for i in indices)
        if label != label2 and distance < 3:
            collisions.append([world, other, distance])
    optimum = contract['reference']['bestCost']
    checks = {
        'plan_coverage': (coverage, dict(actual=plan, incompatiblePairs=collisions)),
        'plan_cost': (coverage and cost == optimum, dict(actual=cost, expected=optimum)),
    }
    for name, expected in contract['reference']['readings'].items():
        checks[name] = (answer.get(name) == expected, dict(actual=answer.get(name), expected=expected))
    cases = [dict(target=name, axis='business', weight=weight, passed=checks[name][0],
                  earned=weight if checks[name][0] else 0, **checks[name][1]) for name, weight in WEIGHTS.items()]
    score = sum(case['earned'] for case in cases)
    return dict(basis, state='normal_scored', businessObserved=True,
                businessFull=score == 100, businessScore=score, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as output:
        output.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
