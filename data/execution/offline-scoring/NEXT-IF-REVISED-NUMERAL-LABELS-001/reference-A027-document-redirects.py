from itertools import combinations

def route(case,ingress,selected):
    edition,name=ingress['edition'],tuple(ingress['number'].split('.'))
    original=ingress['audience']
    for jumps in range(case['redirectLimit']+1):
        candidates=[]
        for identifier in selected:
            rule=case['redirects'][identifier]
            prefix=tuple(rule['prefix'].split('.'))
            if (rule['audience'] in ('*',original) and rule['source'] in ('*',edition)
                    and prefix==name[:len(prefix)]):
                candidates.append((-len(prefix),rule['priority'],prefix,rule))
        if not candidates:
            found=case['published'].get(edition,{}).get('.'.join(name))
            return found if found in case['visible'][original] else None
        if jumps==case['redirectLimit']:
            return None
        _,_,prefix,rule=min(candidates,key=lambda v:v[:2])
        if rule['target'] is None:
            return None
        edition,target=rule['target']
        name=tuple(target.split('.'))+name[len(prefix):]
    return None

def evaluate(case,rules):
    reward=0
    for entry in case['links']:
        result=route(case,entry,rules)
        if entry['mode']=='must':
            if result!=entry['meaning']:
                return None,{'link':entry['id'],'actual':result,'required':entry['meaning']}
        elif result==entry['meaning']:
            reward+=entry['value']
        elif result is not None:
            return None,{'link':entry['id'],'actual':result,'required':entry['meaning']}
    return [reward,sum(case['redirects'][k]['cost'] for k in rules)],None

def solve(case):
    keys=list(case['redirects'])
    winner=None
    chosen=None
    for n in range(len(keys)+1):
        for selection in combinations(keys,n):
            scored,error=evaluate(case,selection)
            if error is not None:
                continue
            value,cost=scored
            rank=(-value,cost)
            if winner is None or rank<winner:
                chosen=list(selection)
                winner=rank
    if winner is None:
        return {'status':'hold'}
    return {'status':'publish','redirects':chosen,'restored':-winner[0],'cost':winner[1]}

