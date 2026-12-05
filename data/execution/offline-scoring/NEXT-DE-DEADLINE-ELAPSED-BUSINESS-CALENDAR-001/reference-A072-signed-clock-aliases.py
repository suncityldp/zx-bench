from itertools import product

def domains(case):
    return {name:sorted({event['wall']-offset for lo,hi,offset in case['clocks'][event['clock']]
                         if lo<=event['wall']-offset<hi})
            for name,event in case['events'].items()}

def signed(case,epoch):
    return all(epoch[a]==epoch[b] for a,b in case.get('sameReceipt',[])) and all(
        epoch[a]!=epoch[b] for a,b in case.get('separateReceipt',[]))
def sound(case,epoch):
    choices=domains(case)
    return epoch.keys()==choices.keys() and signed(case,epoch) and all(type(v) is int and v in choices[k] for k,v in epoch.items()) and all(
        low<=epoch[end]-epoch[start]<=high for start,end,low,high in case['constraints'])

def due(case,instant,rule):
    fmt=rule['kind']
    if fmt=='elapsedHours':
        return instant+rule['value']*60
    zone=case['serviceOffset']
    day,clock=divmod(instant+zone,1440)
    if fmt=='nextMonday':
        return ((day//7+1)*7)*1440+rule['value']-zone
    work=sorted(k for k in case['workingDays'] if k>day)
    return 1440*work[rule['value']-1]+clock-zone

def solve(case):
    choices=domains(case)
    slacks={name:set() for name in case['claims']}
    witness=None
    for row in product(*choices.values()):
        event=dict(zip(choices,row))
        if not signed(case,event) or not all(lo<=event[end]-event[start]<=hi for start,end,lo,hi in case['constraints']):
            continue
        witness=event
        for name,q in case['claims'].items():
            slack=due(case,event[q['base']],q['rule'])-event[q['delivered']]
            slacks[name].add(slack)
    if witness is None:
        return {'status':'inconsistent'}
    report={}
    for name,all_ in slacks.items():
        lo,hi=min(all_),max(all_)
        report[name]={'status':'always' if lo>=0 else 'sometimes' if hi>=0 else 'never','slack':[lo,hi]}
    return {'status':'consistent','claims':report,'witness':witness}

