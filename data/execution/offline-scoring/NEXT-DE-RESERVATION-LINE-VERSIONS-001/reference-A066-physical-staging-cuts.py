from collections import Counter,deque

def movement(case):
    lots=case['lots']
    operators={}
    initial={}
    for k,lot in lots.items():
        initial[k]=lot['origin']
        prev=None
        for id_,dest in lot['moves']:
            operators[id_]=(k,dest,{prev} if prev is not None else set())
            prev=id_
    for a,b in case['before']:
        operators[b][2].add(a)
    return operators,initial

def available(case,positions):
    counts=Counter()
    for k,where in positions.items():
        counts[where]+=case['lots'][k]['units']
    return counts

def accept(ceiling,inventory):
    return all(players<=ceiling.get(key,0) for key,players in inventory.items())

def matches(epoch,completed):
    return all(sum(k in completed for k in scan['moves'])==scan['count'] for scan in epoch['scans'])

def next_state(case,state,action,operators,ceiling):
    done,positions=state
    if action in done:
        return None
    batch,target,needs=operators[action]
    if not needs<=done:
        return None
    moved={**positions,batch:target}
    return (done|{action},moved) if accept(ceiling,available(case,moved)) else None

def certificate(case,layers):
    if len(layers)!=len(case['epochs']):
        return False
    operators,positions=movement(case)
    state=(frozenset(),positions)
    for layer,epoch in zip(layers,case['epochs']):
        if not accept(epoch['capacity'],available(case,state[1])):
            return False
        for action in layer:
            if action not in operators:
                return False
            state=next_state(case,state,action,operators,epoch['capacity'])
            if state is None:
                return False
        if not matches(epoch,state[0]):
            return False
    return True

def solve(case):
    operators,initial=movement(case)
    current={frozenset():(initial,[])}
    for epoch in case['epochs']:
        cutoff=epoch['capacity']
        seen={}
        q=deque()
        for done,(positions,history) in current.items():
            if accept(cutoff,available(case,positions)):
                q.append((done,positions,history,[]))
                seen[done]=None
        frontier={}
        while q:
            done,positions,history,step=q.popleft()
            if matches(epoch,done):
                frontier[done]=(positions,[*history,step])
            for action in operators.keys()-done:
                following=next_state(case,(done,positions),action,operators,cutoff)
                if following is None or following[0] in seen:
                    continue
                after,pos=following
                seen[after]=None
                q.append((after,pos,history,[*step,action]))
        current=frontier
    if not current:
        return {'status':'inconsistent'}
    possible=[]
    for positions,_ in current.values():
        possible.append(available(case,positions))
    outcome={}
    for key,requirement in case['orders'].items():
        results=[all(available[warehouse]>=units for warehouse,units in requirement.items()) for available in possible]
        outcome[key]='always' if all(results) else 'sometimes' if any(results) else 'never'
    return {'status':'consistent','orders':outcome,'witness':next(iter(current.values()))[1]}

