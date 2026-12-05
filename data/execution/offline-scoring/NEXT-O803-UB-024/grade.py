from pathlib import Path

SOURCE = 'UB-024'

VERSION = '2.0.0-archive-release-packet'

def evaluate(packet, contract, resolved):
    origins = contract['origins']
    topics = contract['weights']
    price = {key: amount for key, amount, _ in contract['rows']}
    if len(packet) != len(set(packet)) or not set(packet) <= price.keys():
        return None
    total = sum(price[key] for key in packet)
    if total > contract['budget']:
        return None
    coverage = {}
    for world, mapping in resolved:
        independent = {mapping[key] for key in packet}
        coverage[world] = sorted(topic for topic in topics
                                 if sum(topic in origins[key] for key in independent) >= 2)
    release = set(topics).intersection(*coverage.values())
    return dict(coverage=coverage, release=sorted(release),
                rank=[sum(topics[key] for key in release), sum(map(len, coverage.values())), -total])

import json

def lineage(contract):
    rows = contract['rows']
    direct = {key: options for key, _, options in rows}
    origins = contract['origins']
    resolved = []
    for i, world in enumerate(contract['worlds']):
        def original(key):
            if key in origins:
                return key
            return original('G' if key == 'C0' else direct[key][i])
        resolved.append((world, {key: original(key) for key, _, _ in rows}))
    return resolved

def grade(content, contract):
    response = content.strip()
    if response.startswith('```') and response.endswith('```'):
        response = response.partition('\n')[2][:-3].strip()
    try:
        answer = json.loads(response)
    except (json.JSONDecodeError, ValueError):
        answer = None
    common = dict(sourceId=SOURCE, sourceVersion=VERSION, formatWeight=0)
    if not isinstance(answer, dict):
        return dict(common, state='unknown_answer_not_parsed', businessObserved=False,
                    businessFull=None, businessScore=None, score=None)

    def string_array(value):
        return isinstance(value, list) and all(isinstance(v, str) for v in value)

    packet = answer.get('packet')
    actual = evaluate(packet, contract, lineage(contract)) if string_array(packet) else None
    rank = actual['rank'] if actual else None
    optimum = contract['optimum']
    cases = []

    def check(target, weight, passed, **details):
        cases.append(dict(target=target, weight=weight, passed=passed, axis='business', **details))

    check('no_event_claim_from_title_or_copies', 10, answer.get('visit') == 'unsupported')
    check('budget_and_actual_pack_contents', 10, actual is not None, packet=packet)
    check('maximize_robust_publication_priority', 25, rank is not None and rank[0] == optimum[0],
          actual=rank, expected=optimum)
    check('conditional_coverage_then_cost_optimum', 15, rank == optimum, actual=rank, expected=optimum)
    release = answer.get('release')
    check('only_claims_with_independent_origins_in_all_versions', 15,
          bool(actual and string_array(release) and sorted(release) == actual['release']),
          actual=release, expected=actual['release'] if actual else None)
    coverage = answer.get('coverage')
    target = actual['coverage'] if actual else {}
    check('complete_coverage_by_coherent_manifest', 15,
          bool(actual and isinstance(coverage, dict) and coverage.keys() == target.keys()
               and all(string_array(coverage[key]) and sorted(coverage[key]) == value
                       for key, value in target.items())),
          actual=coverage, expected=target)
    blocked = answer.get('blocked')
    check('actual_counter_manifest_for_every_blocked_claim', 10,
          bool(actual and isinstance(blocked, dict)
               and blocked.keys() == contract['weights'].keys() - set(actual['release'])
               and all(isinstance(world, str) and world in target and claim not in target[world]
                       for claim, world in blocked.items())),
          actual=blocked)
    score = sum(case['weight'] for case in cases if case['passed'])
    return dict(common, state='normal_scored', businessObserved=True, businessFull=score==100,
                businessScore=score, score=score, cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path, value):
    content = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2)
    with path.open('x', encoding='utf8') as output:
        output.write(content + '\n')

import sys

if __name__ == '__main__':
    contract, response, output = map(Path, sys.argv[1:])
    save(output, grade(response.read_text(encoding='utf-8-sig'), read(contract)))
