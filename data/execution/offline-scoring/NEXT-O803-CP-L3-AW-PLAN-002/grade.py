from pathlib import Path

GROUPS = ('运行指标', '近期变更', '依赖观测')

def assess(contract, answer):
    probes = {row[0]: row for row in contract['probes']}
    worlds = contract['worlds']
    policy = answer.get('tree')

    def replay(node, w, path, queries, groups, spent, cost):
        if not isinstance(node, dict):
            return cost, dict(reason='missing_reachable_node', path=path)
        if 'probe' not in node:
            world = worlds[w]
            needed = dict(cause=world[0], recommendation=world[3], approval='human')
            if len(groups) != len(GROUPS) or any(node.get(key) != value for key, value in needed.items()):
                return cost, dict(reason='incorrect_diagnosis_or_incomplete_evidence',
                                  path=path, expected=needed, actual=node, groupsRead=sorted(groups))
            return cost, None
        name = node['probe']
        if not isinstance(name, str) or name not in probes or name in queries:
            return cost, dict(reason='unavailable_or_repeated_probe', path=path, actual=name)
        _, _, group, extra, uncertain, truth = probes[name]
        bit = truth[w]
        outcomes = [(bit, spent)]
        if uncertain and not spent:
            outcomes.append(('0' if bit=='1' else '1', True))
        worst = cost
        first_failure = None
        for digit, used in outcomes:
            reached, issue = replay(node.get(digit), w, path+[[name,digit]], queries|{name},
                                    groups|{group}, used, cost+extra)
            worst = max(worst, reached)
            if first_failure is None:
                first_failure = issue
        return worst, first_failure

    cases = []
    for w, world in enumerate(worlds):
        cost, failure = replay(policy, w, [], set(), set(), False, 0)
        cases.append(dict(target=world[0], axis='business', weight=8.75, passed=failure is None,
                          maximumCost=cost, failure=failure))
    worst = max(case['maximumCost'] for case in cases)
    best = contract['optimalMaximumCost']
    cases.append(dict(target='optimal_reliable_read_cost', axis='business', weight=30,
                      passed=all(case['passed'] for case in cases) and worst==best, actual=worst, expected=best))
    return cases

import json

import re

def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

def save(path, data):
    with path.open('x', encoding='utf8') as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2)
        stream.write('\n')

def grade(contract_path, answer_path, output_path):
    contract = read(contract_path)
    raw = answer_path.read_text(encoding='utf-8-sig').strip()
    fence = re.fullmatch(r'\x60\x60\x60(?:json)?[^\S\n]*\n([\s\S]+?)\n\x60\x60\x60', raw, re.IGNORECASE)
    try:
        answer = json.loads(fence[1] if fence else raw)
    except ValueError:
        answer = None
    observed = isinstance(answer, dict)
    cases = assess(contract, answer) if observed else []
    business = sum(case['weight'] for case in cases if case['passed']) if observed else None
    prior = answer.get('initial_order') == contract['initialOrder'] if observed else None
    score = 0.95 * business + 5 * prior if observed else None
    save(output_path, dict(
        sourceId=contract['sourceId'], sourceVersion=contract['sourceVersion'],
        state='normal_scored' if observed else 'unreadable_policy', parseSucceeded=observed,
        businessObserved=observed, businessFull=business == 100 if observed else None,
        businessScore=business, score=score, initialOrderCorrect=prior, cases=cases,
    ))

import sys

if __name__ == '__main__':
    grade(*map(Path, sys.argv[1:]))
