
from functools import cache
from pathlib import Path
import sys,json

def targets(data):
    names='ABCDE'
    return tuple(''.join(sorted(sorted(names,key=lambda k:(-data['ledgers'][label][ord(k)-65],k))[:3]))
         for label in data['ledgerOrder'])

def partition(state, audit, errors):
    fee,can_error,signal=audit
    by={}
    for code in sorted(set(signal)):
        ns=tuple((i,spent+(signal[i]!=code)) for i,spent in state
                 if signal[i]==code or can_error and spent<errors)
        if ns:by[code]=ns
    return by

def actual(policy, data, config):
    ranks=targets(data);audits=data['audits'];max_error,budget=config
    start=tuple((i,0) for i in range(len(ranks)))
    def replay(node,state,left,spent,steps):
        if not isinstance(node,dict):return ('unreadable_node',steps)
        possible=sorted({ranks[i] for i,_ in state})
        if set(node)=={'release'}:
            if len(possible)!=1 or node['release']!=possible[0]:return ('unjustified_publication',steps,possible,node['release'])
            return None
        if set(node)!={'inspect','byResult'}:return ('unreadable_node',steps)
        action=node['inspect']
        if not isinstance(action,str) or action not in left:return ('invalid_or_repeated_query',steps,action)
        if len(possible)==1:return ('inspection_after_decidable',steps,possible)
        cost=spent+audits[action][0]
        if cost>budget:return ('budget_exceeded',steps,action,cost,budget)
        eligible=partition(state,audits[action],max_error)
        chosen=node['byResult']
        if not isinstance(chosen,dict) or set(chosen)!=set(eligible):return ('wrong_receipt_cover',steps,action,sorted(eligible))
        remainder=tuple(x for x in left if x!=action)
        for signal,states in eligible.items():
            failure=replay(chosen[signal],states,remainder,cost,steps+[[action,signal]])
            if failure:return failure
        return None
    return replay(policy,start,tuple(sorted(audits)),0,[])

def solve(data,max_error):
    ranks=targets(data);audits=data['audits']
    @cache
    def visit(state,left):
        possible=set(ranks[i] for i,_ in state)
        if len(possible)==1:return 0,{'release':min(possible)}
        choices=[]
        for q in left:
            rest=tuple(x for x in left if x!=q)
            branches={s:visit(r,rest) for s,r in partition(state,audits[q],max_error).items()}
            if any(x is None for x in branches.values()):continue
            cost=audits[q][0]+max(x[0] for x in branches.values())
            choices.append((cost,q,{'inspect':q,'byResult':{s:r[1] for s,r in branches.items()}}))
        if not choices:return None
        cost,_,chosen=min(choices,key=lambda x:x[:2])
        return cost,chosen
    return visit(tuple((i,0) for i in range(len(ranks))),tuple(sorted(audits)))

def grade(contract,answer):
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    from grade_redesign import parse_format
    try:obj=parse_format(answer.strip(),{'format':'json'})
    except ValueError:obj=None
    parsed=isinstance(obj,dict);comp=contract['cases'];data=contract['input']
    facts={};fail={}
    for k,row in comp.items():
        if not parsed or k not in obj:fail[k]=('missing_delivery',);continue
        policy=obj[k]
        if policy is None:
            if row['canRelease']:fail[k]=('incorrectly_blocked',)
        elif not row['canRelease']:fail[k]=actual(policy,data,row['config']) or ('invalid_impossibility_oracle',)
        else:
            problem=actual(policy,data,row['config'])
            if problem:fail[k]=problem
    facts={k:k not in fail for k in comp}
    return {'state':'normal_scored','parseSucceeded':parsed,
        'score':sum(row['weight'] for k,row in comp.items() if facts[k]),'full':all(facts.values()),
        'facts':facts,'executionFailures':fail,'gradingCoverage':'whole_source','perAnswerSemanticCertificateRequired':False}

if __name__=='__main__':
    contract,answer,out=map(Path,sys.argv[1:])
    result=grade(json.loads(contract.read_text(encoding='utf-8')),answer.read_text(encoding='utf-8-sig'))
    with out.open('x',encoding='utf-8') as f:json.dump(result,f,ensure_ascii=False,indent=2)
