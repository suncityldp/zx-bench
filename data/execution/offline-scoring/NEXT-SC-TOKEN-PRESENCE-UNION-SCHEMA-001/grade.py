from pathlib import Path

from itertools import combinations

from itertools import product

def replay(choices):
    seen={}
    for name,option in choices.items():
        for lease in option['primary']:
            if lease in seen:
                return {'failed':[],'reason':'两个正常运行的工作流同时独占真实凭证','lease':lease,
                        'holders':[seen[lease],name]}
            seen[lease]=name
    worlds=[(job,) for job in choices]
    worlds.extend((a,b) for a,b in combinations(choices,2) if choices[a]['cell']==choices[b]['cell'])
    for failed in worlds:
        in_use={lease for lease,holder in seen.items() if holder not in failed}
        alternatives=[choices[name]['recoveries'] for name in failed]
        blocked=[]
        for candidate in product(*alternatives):
            proposed=[lease for leases in candidate for lease in leases]
            busy=sorted(set(proposed)&in_use)
            duplicate=len(set(proposed))!=len(proposed)
            if not busy and not duplicate:
                break
            blocked.append({'recovery':candidate,'heldByContinuingWorkflow':busy,'duplicatesAcrossRecovery':duplicate})
        else:
            return {'failed':failed,'reason':'符合题设的故障发生后，不能给全部受影响工作流分配合法恢复凭证','actualBlockedAlternatives':blocked}
    return None

def evaluate(answer,rules):
    selected=answer.get('enable') if type(answer) is dict and set(answer)=={'enable'} else None
    bank={o['id']:(workflow['name'],{**o,'cell':workflow['cell']}) for workflow in rules['workflows'] for o in workflow['options']}
    data=type(selected) is list and all(type(x) is str and x in bank for x in selected)
    choices={}
    if data:
        for id in selected:
            name,payload=bank[id]
            choices[name]=payload
        data=len(choices)==len(selected)
    witness=replay(choices) if data else None
    absent=set(rules['required'])-set(choices)
    full=data and not absent and witness is None and len(choices)==rules['maxEnabled']
    facts={'required-admissions':bool(data and not absent),
           'real-failure-recoverability':bool(data and witness is None),
           'maximum-safe-availability':bool(full)}
    errors={}
    if data:
        if absent:
            errors['required-admissions']={'reason':'未为实际必需的工作流保留可上线配置','missing':sorted(absent)}
        if witness is not None:
            errors['real-failure-recoverability']=witness
        if not absent and witness is None and not full:
            errors['maximum-safe-availability']={'reason':'存在能多启用工作流且全域仍可恢复的可靠组合','selected':len(choices),
                                                'provedMaximum':rules['maxEnabled']}
    return {'state':'normal_scored','score':sum(w for key,w in rules['weights'].items() if facts[key]),'full':bool(full),
            'parseSucceeded':bool(data),'facts':facts,'coreFailures':errors,'perAnswerSemanticCertificateRequired':False}

import json

def read(p):
    return json.loads(Path(p).read_text(encoding='utf-8-sig'))

def save(p, value):
    Path(p).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')

import sys

if __name__ == '__main__':
    spec, ans, out = map(Path, sys.argv[1:])
    raw = ans.read_text(encoding='utf-8-sig').strip()
    fence = chr(96) * 3
    if raw.startswith(fence) and raw.endswith(fence):
        raw = raw[raw.index('\n') + 1:-3].strip()
    try:
        answer = json.loads(raw)
    except ValueError:
        answer = None
    out.parent.mkdir(parents=True, exist_ok=True)
    save(out, evaluate(answer, read(spec)))
