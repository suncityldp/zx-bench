from pathlib import Path

SID = 'GC-060'

SLUG = 'adaptive-observation-policy'

VERSION = '2.0.0-' + SLUG

import json

import re

BUDGET = 6

def walk(node, worlds, prices, used=frozenset(), total=0):
    if not isinstance(node, dict):
        return [], False
    if 'pairs' in node:
        entries = node['pairs']
        if not isinstance(entries, list) or any(not isinstance(row, list) or len(row) != 2 or
                any(type(x) is not int for x in row) for row in entries):
            return [], False
        target = {tuple(joint) for joint, _ in worlds}
        proposed = {tuple(row) for row in entries}
        return [dict(worldCount=len(worlds), correct=target == proposed, total=total,
                     width=len(target), missing=sorted(target - proposed), unsupported=sorted(proposed - target))], True

    check = node.get('check')
    if not isinstance(check, str) or check not in prices or check in used or total + prices[check] > BUDGET:
        return [], False
    index = list(prices).index(check)
    leaves = []
    valid = True
    for value, edge in [(False, 'different'), (True, 'same')]:
        subset = [(joint, row) for joint, row in worlds if row[index] is value]
        if subset:
            results, state = walk(node.get(edge), subset, prices, used | {check}, total + prices[check])
            leaves.extend(results)
            valid = valid and state
    return leaves, valid

def grade(raw, contract):
    base = dict(sourceId=SID, sourceVersion=VERSION, formatWeight=0)
    try:
        answer = json.loads(re.sub(r'^\s*\x60{3}(?:json)?\s*|\s*\x60{3}\s*$', '', raw, flags=re.I))
    except json.JSONDecodeError:
        answer = None
    if not isinstance(answer, dict):
        return dict(base, state='unobserved_delivery', businessScore=None, score=None,
                    businessObserved=False, businessFull=None, cases=[])
    worlds = contract['worlds']
    leaves, valid = walk(answer.get('policy'), worlds, contract['prices'])
    exact = sum(leaf['worldCount'] for leaf in leaves if leaf['correct'])
    measured = [max(leaf['width'] for leaf in leaves), max(leaf['total'] for leaf in leaves)] if valid else None
    scope_pass = answer.get('population') == 'insufficient'
    achieved = valid and exact == len(worlds) and measured == contract['optimum']
    cases = [
        dict(target='wild_population_evidence', axis='business', weight=15, passed=scope_pass),
        dict(target='joint_reports_under_budget', axis='business', weight=65, passed=valid and exact == len(worlds),
             validPolicy=valid, exactWorlds=exact, totalWorlds=len(worlds), leaves=leaves),
        dict(target='optimal_observation_policy', axis='business', weight=20, passed=achieved,
             actual=measured, expected=contract['optimum']),
    ]
    score = round(15 * scope_pass + 65 * exact / len(worlds) + 20 * achieved, 8)
    return dict(base, state='normal_scored', businessScore=score, score=score, businessObserved=True,
                businessFull=score==100, cases=cases)

def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

def save(path, data):
    with path.open('x', encoding='utf-8') as out:
        json.dump(data, out, ensure_ascii=False, indent=2)
        out.write('\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
