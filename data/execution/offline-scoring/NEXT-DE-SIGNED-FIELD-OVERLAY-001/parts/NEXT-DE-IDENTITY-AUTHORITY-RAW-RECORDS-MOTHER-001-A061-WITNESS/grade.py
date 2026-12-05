from hashlib import sha256
from pathlib import Path
import json
import sys

def same(x,y):
    return type(x) is type(y) and (x==y if not isinstance(y,(dict,list)) else json.dumps(x,sort_keys=True)==json.dumps(y,sort_keys=True))
def read(p):
    return json.loads(Path(p).read_text(encoding='utf-8-sig'))

def applied(case,paths):
    final=dict(case['initialProfile'])
    matching=[]
    for edit in sorted(case['changeRecords'],key=lambda r:r['revision']):
        if paths[edit['path']] and edit['customerId']==case['targetCustomerId']:
            final.update(edit['changes'])
            matching.append(edit['id'])
    return final,matching

def authority(answer,c):
    target=c['reference']
    supplied=answer.get('paths')
    if not isinstance(supplied,dict) or set(supplied)!=set(target['paths']) or any(type(x) is not bool for x in supplied.values()):
        return [False,False,False],[]
    right=same(supplied,target['paths'])
    profile,updates=applied(c['case'],supplied)
    coherent=same(answer.get('finalProfile'),profile) and same(answer.get('appliedIds'),updates)
    conditions=answer.get('basis')
    cue={path:code for path,code in c['basis'].items() if supplied[path]==target['paths'][path]}
    propagation={'h31':'intermediate_name_constraint_failed','h74':'intermediate_not_counted_and_target_permitted'}
    independent=isinstance(conditions,dict) and set(conditions)==set(supplied) and all(
        conditions.get(path)==(cue[path] if path in cue else propagation[path]) for path in supplied)
    neutral=[k for k,valid in (('c2',coherent),('c3',independent)) if valid and not right]
    return [right,coherent,independent],neutral

def master(answer,c):
    m=answer.get('master')
    m=m if isinstance(m,dict) else {}
    contact=m.get('contact')
    contact=contact if isinstance(contact,dict) else {}
    expected=c['reference']
    scalar=['customerId','legalName','phone','address']
    verdict=[k in m and same(m[k],expected[k]) for k in scalar]
    verdict.extend(k in contact and same(contact[k],expected['contact'][k]) for k in ('personId','name'))
    docs=m.get('appliedDocumentIds')
    if isinstance(docs,list) and all(type(x) is str for x in docs):
        verdict.extend([sorted(docs)==sorted(expected['appliedDocumentIds']),docs==expected['appliedDocumentIds']])
    else:
        verdict.extend([False,False])
    evidence=answer.get('evidence')
    evidence=evidence if isinstance(evidence,dict) else {}
    def supported(k, alternatives):
        values=evidence.get('master.'+k,evidence.get(k))
        return isinstance(values,list) and all(type(x) is str and x in c['documentIds'] for x in values) and any(set(a)<=set(values) for a in alternatives)
    verdict.append(all(supported(k,v) for k,v in c['evidenceSets'].items()))
    return verdict,[]

contract,answer,output=map(Path,sys.argv[1:])
c=read(contract)
if any(sha256(Path(e['path']).read_bytes()).hexdigest()!=e['sha256'] for e in c['frozenInputs']):
    raise ValueError('FROZEN_FACTS_CHANGED')
s=answer.read_text(encoding='utf-8-sig').strip()
if s.startswith(('\x60\x60\x60json\n','\x60\x60\x60\n')) and s.endswith('\x60\x60\x60'):
    s=s[s.index('\n')+1:-3]
try:
    a=json.loads(s)
except json.JSONDecodeError:
    a=None
parsed=isinstance(a,dict)
method={'authority':authority,'master':master}[c['kind']]
verdict,neutral=method(a,c) if parsed else ([False]*len(c['facts']),[])
score=sum(f['weight'] for f,v in zip(c['facts'],verdict) if v)
result={'state':'normal_scored','score':score,'full':all(verdict),'parseSucceeded':parsed,'neutralSameCause':neutral,
        'facts':[{**f,'correct':v} for f,v in zip(c['facts'],verdict)],'perAnswerSemanticCertificateRequired':False}
output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')

