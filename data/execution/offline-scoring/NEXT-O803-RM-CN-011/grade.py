from pathlib import Path

import json

import re

def replay_segment(section, current, close, data, world, distances):
    """Return the latest state or the concrete first invalid action."""
    minute, location, delivered, battery, finish = current
    delivered = set(delivered)
    if not isinstance(section, list):
        return None, {'reason': 'missing action array'}
    closures, charging = world

    def invalid(action, why):
        return None, {'reason': why, 'action': action, 'location': location,
                      'battery': battery, 'minute': minute, 'delivered': sorted(delivered)}

    for act in section:
        if not isinstance(act, dict) or finish is not None:
            return invalid(act, 'invalid or post-completion action')
        begin, end = act.get('start'), act.get('end')
        if type(begin) is not int or type(end) is not int or not minute <= begin < end <= close:
            return invalid(act, 'time, overlap or report boundary')
        operation = act.get('type')
        if operation == 'drive':
            arrival = act.get('toNode')
            if act.get('fromNode') != location or not isinstance(arrival, str):
                return invalid(act, 'departure or destination')
            travel = distances.get((location, arrival))
            if travel is None or end - begin != travel * 3:
                return invalid(act, 'no road or incorrect duration')
            consumption = travel * (2 + 2 * (5 - len(delivered)))
            if battery < consumption:
                return invalid(act, {'insufficientBattery': consumption})
            road = ''.join(sorted((location, arrival)))
            if any(begin < high and low < end for low, high in closures.get(road, [])):
                return invalid(act, {'closedRoad': road, 'closures': closures[road]})
            battery -= consumption
            location = arrival
        elif operation == 'deliver':
            if act.get('at') != location or location not in data['windows'] or location in delivered:
                return invalid(act, 'wrong delivery node or repeated delivery')
            left, right = data['windows'][location]
            if end - begin != 2 or begin < left or end > right:
                return invalid(act, {'outsideDeliveryWindow': [left, right]})
            delivered.add(location)
        elif operation == 'charge':
            if act.get('at') != location or location not in charging:
                return invalid(act, 'wrong charging node')
            if not any(left <= begin and end <= right for left, right in charging[location]):
                return invalid(act, {'outsideChargingWindow': charging[location]})
            battery = min(data['capacity'], battery + data['rates'][location] * (end - begin))
        else:
            return invalid(act, 'unknown action')
        minute = end
        if location == 'W' and len(delivered) == 5:
            finish = minute
    return (close, location, delivered, battery, finish), None

def replay(answer, data, index):
    world = data['worlds'][index]
    distances = {}
    for a, b, km in data['roads']:
        distances[a, b] = km
        distances[b, a] = km
    sections = [('before24', data['firstReportMinute']),
                ('after24', data['fullReportMinute']), ('after53', data['horizon'])]
    state = (0, 'W', set(), data['initialBattery'], None)
    for part, until in sections:
        block = answer.get(part)
        if part != 'before24':
            if part == 'after24':
                signal = data['firstReports'].get(state[1])
                key = signal[index] if signal else 'no-report'
            else:
                key = 'S' + str(index)
            block = block.get(key) if isinstance(block, dict) else None
        state, issue = replay_segment(block, state, until, data, world, distances)
        if issue:
            return None, dict(phase=part, **issue)
    if state[-1] is None:
        return None, {'phase': 'after53', 'reason': 'all deliveries and final warehouse return not achieved',
                      'location': state[1], 'delivered': sorted(state[2]), 'battery': state[3]}
    return state[-1], None

def grade(contract, raw):
    fence = re.fullmatch(r'\s*\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}\s*', raw, flags=re.I)
    try:
        answer = json.loads(fence[1] if fence else raw)
    except (ValueError, RecursionError):
        answer = None
    observed = isinstance(answer, dict)
    result = dict(sourceId=contract['sourceId'], sourceVersion=contract['sourceVersion'],
                  state='normal_scored' if observed else 'unknown_unparseable_answer',
                  businessObserved=observed, parseSucceeded=observed, businessFull=None,
                  businessScore=None, score=None, cases=[])
    if not observed:
        return result

    def check(key, weight, actual, expected, passed):
        result['cases'].append(dict(id=key, weight=weight, actual=actual, expected=expected, passed=passed))

    for key, weight, target in [('baselineRoute',10,'greedyRoute'),('baselineDistanceKm',4,'greedyDistance')]:
        actual, expected = answer.get(key), contract[target]
        check(key, weight, actual, expected, actual == expected)
    finish = {}
    told = answer.get('finishMinutes')
    told = told if isinstance(told,dict) else {}
    for index in range(len(contract['fixture']['worlds'])):
        world = 'S' + str(index)
        actual, issue = replay(answer, contract['fixture'], index)
        if actual is not None:
            finish[world] = actual
        check(world + '.actualPlan', 15, dict(issue=issue, finishedAt=actual),
              'legal contingent plan reaching all five deliveries and W', issue is None)
        reported = told.get(world)
        check(world + '.finishMinute', 1, reported, actual, actual is not None and actual == reported)
    worst = max(finish.values()) if len(finish) == len(contract['fixture']['worlds']) else None
    claimed = answer.get('worstFinishMinute')
    check('reportedWorstTime', 2, claimed, worst, worst is not None and worst == claimed)
    optimum = contract['referenceOptimum']
    check('optimalWorstTime', 20, worst, optimum, worst == optimum)
    full = all(case['passed'] for case in result['cases'])
    score = sum(case['weight'] for case in result['cases'] if case['passed'])
    result.update(businessFull=full, businessScore=score, score=score)
    return result

import sys

if __name__ == '__main__':
    c, a, o = map(Path, sys.argv[1:])
    result = grade(json.loads(c.read_text(encoding='utf-8')), a.read_text(encoding='utf-8-sig'))
    with o.open('x', encoding='utf-8') as report:
        json.dump(result, report, ensure_ascii=False, indent=2)
        report.write('\n')
