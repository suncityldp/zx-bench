from pathlib import Path

SID = 'GC-059'

SLUG = 'paired-assay-audit-policy'

VERSION = f'2.0.0-{SLUG}'

def decision(row):
    improves = all(sum((row[i] >> 1) - (row[i] & 1) for i in group) > 0
                   for group in (range(4), range(4, 8)))
    return 'release' if improves else 'hold'

import json

PROBES = {
    'P1': ((0,1,2,4),0,1), 'P2': ((0,1,2,4,7),1,2), 'P3': ((0,1,3,4,6),0,3),
    'P4': ((1,4,7),2,4), 'P5': ((3,5),0,1), 'P6': ((3,5,6),0,2),
}

def stat(row, positions, mode):
    if mode == 0:
        return sum(row[i] >> 1 for i in positions)
    if mode == 1:
        return sum(row[i] & 1 for i in positions)
    return sum(row[i] in (1, 2) for i in positions)

def traverse(tree, world):
    paid = 0
    used = set()
    while isinstance(tree, dict):
        probe, branches = tree.get('probe'), tree.get('after')
        if not isinstance(probe, str) or probe not in PROBES or probe in used or not isinstance(branches, dict):
            return None, paid
        used.add(probe)
        positions, mode, price = PROBES[probe]
        paid += price
        tree = branches.get(str(stat(world, positions, mode)))
    return (tree if isinstance(tree, str) and tree in ('release','hold') else None), paid

def grade(text, contract):
    basis = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    text = text.strip()
    fence = '\x60' * 3
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text = text.split('\n', 1)[1][:-3]
    try:
        tree = json.loads(text)
    except json.JSONDecodeError:
        tree = None
    if not isinstance(tree, dict) and tree not in ('release', 'hold'):
        return dict(basis, state='carrier_unknown', businessObserved=False, businessScore=None, businessFull=None)
    values = contract['worlds']
    observed = [traverse(tree, row) for row in values]
    covers = all(verdict is not None for verdict, _ in observed)
    cases = []
    for index, (world, (actual, price)) in enumerate(zip(values, observed), 1):
        expected = decision(world)
        cases.append(dict(target=f'world_{index}', weight=60 / len(values), passed=actual == expected,
                          expected=expected, actual=actual, price=price))
    worst = max(price for _, price in observed)
    cases.extend([
        dict(target='complete_audit_policy', weight=15, passed=covers),
        dict(target='optimal_worst_fee', weight=25, passed=all(item['passed'] for item in cases)
             and worst == contract['bestWorstFee'], actual=worst, expected=contract['bestWorstFee']),
    ])
    for item in cases:
        item.update(axis='business', earned=item['weight'] if item['passed'] else 0)
    full = all(item['passed'] for item in cases)
    score = 100 if full else round(sum(item['earned'] for item in cases), 8)
    return dict(basis, state='normal_scored', businessObserved=True, businessFull=full,
                score=score, businessScore=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    with Path(path).open('x', encoding='utf-8', newline='\n') as out:
        out.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
