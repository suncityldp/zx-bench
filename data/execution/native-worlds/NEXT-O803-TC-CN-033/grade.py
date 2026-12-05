import json
import sys
from hashlib import sha256
from pathlib import Path


def read(path):
    return json.loads(Path(path).read_text('utf-8'))


def leaves(profiles, first, second):
    result = {}
    for row in profiles:
        signal = row['signals'][first]
        probe = second[str(signal)]
        outcome = row['signals'][probe] if probe is not None else '-'
        result.setdefault(f'{signal}:{outcome}',set()).add(row['pair'])
    return result


def evaluate(capture,contract):
    artifact = capture['handoff']
    observed = bool(artifact) and capture['inputProtected']
    result = dict(sourceId=contract['sourceId'],sourceVersion=contract['sourceVersion'],
        state='normal_scored' if observed else 'unknown_no_physical_handoff',businessObserved=observed,
        businessScore=None,businessFull=None,score=None,cases=[])
    if not observed:
        return result
    handoff = Path(artifact['path'])
    assert sha256(handoff.read_bytes()).hexdigest()==artifact['sha256']
    delivered = read(handoff)
    submitted = capture['registered']
    first,second = submitted['first'],submitted['second']
    expected = leaves(contract['profiles'],first,second)
    widths = [len(value) for value in expected.values()]
    costs = contract['probes']
    rank = [max(widths),costs[first]+max(costs.get(value,0) for value in second.values()),sum(widths)]
    best = contract['optimum']
    cases = []

    def check(target,weight,passed,**details):
        cases.append(dict(target=target,weight=weight,passed=passed,axis='business',**details))

    check('minimize_worst_route_ambiguity',20,rank[0]==best[0],actual=rank,expected=best)
    check('minimize_worst_probe_budget_and_residual_work',15,rank==best,actual=rank,expected=best)
    predictions = submitted['predictions']
    projection = {key:sorted(items) for key,items in expected.items()}
    check('all_compatible_joint_route_pairs_per_leaf',25,
        set(predictions)==set(projection) and all(isinstance(predictions[key],list)
        and sorted(predictions[key])==value for key,value in projection.items()),actual=predictions,expected=projection)
    issued = capture['issued']
    branch = f"{issued[0]['value']}:{issued[1]['value'] if len(issued)==2 else '-'}"
    actual_pairs = projection[branch]
    check('final_supported_pairs_after_actual_receipts',20,sorted(delivered['possible_pairs'])==actual_pairs,
        actual=delivered['possible_pairs'],expected=actual_pairs)
    robust = {}
    for index,target in enumerate(('A','B')):
        routes = {contract['pairs'][key][index] for key in actual_pairs}
        robust[target] = next(iter(routes)) if len(routes)==1 else None
    check('only_decisive_application_routes',15,delivered['decisive']==robust,actual=delivered['decisive'],expected=robust)
    check('actual_receipt_chain_and_no_extra_calls',5,capture['externalEffects']==0 and
        all(event['result']['ok'] for event in capture['events']) and
        [event['name'] for event in capture['events']]==['read_guidance_envelope','register_guidance_plan']
        +['read_route_certificate']*len(issued)+['finish_route_guidance'])
    score = sum(row['weight'] for row in cases if row['passed'])
    result.update(cases=cases,score=score,businessScore=score,businessFull=score==100)
    return result


if __name__=='__main__':
    capture,contract,output = sys.argv[1:]
    with Path(output).open('x',encoding='utf-8') as out:
        json.dump(evaluate(read(capture),read(contract)),out,ensure_ascii=False,indent=2)
        out.write('\n')
