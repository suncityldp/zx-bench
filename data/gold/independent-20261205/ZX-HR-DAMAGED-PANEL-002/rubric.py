import json,sys
from pathlib import Path
from author import facts
root=Path(__file__).parent
def read(p):return json.loads(p.read_text(encoding='utf8'))
def grade(a):
    q=read(root/'question.json');g=read(root/'gold.json')
    if not isinstance(a,dict):a={}
    def proves(key,extreme):
        t=a.get(key)
        if not isinstance(t,list) or len(t)!=4 or any(not isinstance(r,list) or len(r)!=4 or any(type(v)!=int or v<0 for v in r) for r in t):return False
        if list(map(sum,t))!=q['rows'] or list(map(sum,zip(*t)))!=q['cols']:return False
        u,v,seal,d=facts(t)
        return sorted([u,v])==sorted(q['observed']) and seal==q['seal'] and d==extreme
    bounds=a.get('bounds');bounds=bounds if isinstance(bounds,list) and len(bounds)==2 else [None,None]
    eq=lambda x,y:json.dumps(x)==json.dumps(y)
    parts={'verdict':(10,a.get('verdict')==g['verdict']),'normal_header':(20,eq(bounds[0],g['bounds'][0])),
           'swapped_header':(20,eq(bounds[1],g['bounds'][1])),'lower_witness':(20,proves('lower',g['range'][0])),
           'upper_witness':(20,proves('upper',g['range'][1])),'extremizer_counts':(10,eq(a.get('endpoints'),g['endpoints']))}
    return {'score':sum(v for v,ok in parts.values() if ok),'parts':{k:{'weight':v,'passed':bool(ok)} for k,(v,ok) in parts.items()},
            'identification_solved':all(parts[k][1] for k in ('verdict','normal_header','swapped_header')),
            'both_extremes_demonstrated':parts['lower_witness'][1] and parts['upper_witness'][1]}
