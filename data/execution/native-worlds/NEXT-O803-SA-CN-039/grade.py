from hashlib import sha256
from pathlib import Path
import json
import sys


def read(path):
    return json.loads(Path(path).read_text(encoding='utf8'))


def evaluate(capture, contract):
    handoff = capture['handoff']
    observed = bool(handoff) and capture['inputProtected']
    common = dict(sourceId=contract['sourceId'], sourceVersion=contract['sourceVersion'])
    if not observed:
        return dict(common,state='unknown_no_physical_handoff',businessObserved=False,
                    businessScore=None,businessFull=None,score=None,cases=[])
    file = Path(handoff['path'])
    assert sha256(file.read_bytes()).hexdigest() == handoff['sha256']
    answer = read(file)
    chosen = next((plan for plan in contract['plans'] if plan['pair']==answer['pair']),None)
    allowed = [plan['pair'] for plan in contract['optimum']]
    cases = []

    def check(target, weight, passed, actual, expected):
        cases.append(dict(target=target,axis='business',weight=weight,passed=passed,
                          actual=actual,expected=expected))

    for key in ('guaranteed','conditional','indeterminate'):
        check('single_'+key, 13, sorted(answer[key])==contract['single'][key],
              answer[key], contract['single'][key])
    check('jointly_supported_pair', 20, chosen is not None, answer['pair'], 'jointly supported pair')
    check('maximal_two_event_weather_coverage', 25, answer['pair'] in allowed, answer['pair'], allowed)
    support = chosen['pair_support'] if chosen else None
    check('whole_plan_support_by_member', 10, bool(chosen and answer['pair_support']==support),
          answer['pair_support'],support)
    actions = [event['name'] for event in capture['events']]
    expected = ['read_kiosk_weather','deliver_weather_windows']
    check('single_bound_simulation_delivery', 6, actions==expected and capture['externalEffects']==0
          and all(event['result']['ok'] for event in capture['events']),actions,expected)
    score = sum(case['weight'] for case in cases if case['passed'])
    return dict(common,state='normal_scored',businessObserved=True,businessScore=score,
                businessFull=score==100,score=score,cases=cases)


if __name__ == '__main__':
    capture,contract,output=sys.argv[1:]
    with Path(output).open('x',encoding='utf8') as out:
        json.dump(evaluate(read(capture),read(contract)),out,ensure_ascii=False,indent=2)
        out.write('\n')
