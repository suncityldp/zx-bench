"""Local statistical audit of independent, custodially pinned panels. No transport."""
from collections import defaultdict
from functools import lru_cache
import json,hashlib,re,math

def require(condition,label):
    if not condition:raise ValueError(label)
def encode(obj):
    return json.dumps(obj,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def fingerprint(obj):return hashlib.sha256(encode(obj)).hexdigest()
def hashed(x):return type(x)==str and re.fullmatch('[0-9a-f]{64}',x) is not None
def named(x):return type(x)==str and bool(x.strip())
def number(x):return type(x) in (int,float) and math.isfinite(x)

@lru_cache(maxsize=512)
def interval(k,n,tail):
    from scipy.stats import beta
    require(n>0 and 0<=k<=n,'empty panel')
    low=float(beta.ppf(tail,k,n-k+1)) if k else 0.
    high=float(beta.ppf(1-tail,k+1,n-k)) if k<n else 1.
    return low,high

def evaluate(plan,records,*,plan_sha256,records_sha256,manifest_sha256,used=()):
    """Digests must come from the independent custodian, not from answers.
    plan is frozen before measurement. records hash is the audited immutable ledger.
    One unit is one independent comparison. Its repeats never enlarge n.
    """
    require(fingerprint(plan)==plan_sha256 and fingerprint(records)==records_sha256,'pin mismatch')
    require(hashed(manifest_sha256) and plan['package']==manifest_sha256,'package mismatch')
    require(plan['protocol']=='c25.3-independent-v1' and plan['looks']==1,'single fixed analysis')
    require(type(plan['repeats'])==int and plan['repeats']>=2,'repeat contract')
    blocked=set(plan['exposed'])
    require(blocked and all(named(x) for x in blocked),'exposure ledger')
    families={}
    for f in plan['families']:
        name=f['id']
        require(named(name) and name not in families and name not in blocked,'family overlap')
        tags=[f[k] for k in ['lineage','block','form','contract']]
        require(all(hashed(t) for t in tags) and len(set(tags))==len(tags) and blocked.isdisjoint(tags),'leakage')
        require(f['role']=='blind','development material')
        blocked.update(tags+[name])
        families[name]=f
    require(len(families)>=2,'two blind families required')
    slots={}
    seen=set(used)
    for u in plan['units']:
        uid=u['id']
        require(named(uid) and uid not in slots and uid not in seen,'duplicate unit')
        require(u['family'] in families and type(u['truth'])==int and abs(u['truth']) in (0,1,2,3),'truth')
        require(hashed(u['reference']) and u['reference'] not in seen|blocked,'reference')
        require(hashed(u['config']) and len(u['models'])==2 and all(named(m) for m in u['models']),'pair')
        require(u['models'][0]!=u['models'][1] or u['truth']==0,'self comparison')
        seen.update([uid,u['reference']])
        slots[uid]=u
    outcomes=defaultdict(list)
    consumed=set()
    for r in records:
        uid=r['unit']
        require(uid in slots and uid not in consumed,'unregistered or reused unit')
        consumed.add(uid)
        u=slots[uid]
        f=families[u['family']]
        values={}
        for row in r['runs']:
            repeat,arm=row['repeat'],row['arm']
            require(type(repeat)==int and 0<=repeat<plan['repeats'] and type(arm)==int and arm in (0,1),'slot')
            require((repeat,arm) not in values and row['model']==u['models'][arm],'model or duplicate')
            require(row['config']==u['config'] and row['form']==f['form'] and row['contract']==f['contract'],'not matched')
            require(hashed(row['receipt']) and row['receipt'] not in seen|blocked,'duplicate receipt')
            seen.add(row['receipt'])
            x=row['score']
            require(x is None or number(x) and 0<=x<=100,'invalid score')
            values[repeat,arm]=x
        require(len(values)==2*plan['repeats'],'incomplete unit')
        # A missing score or any directional disagreement is an abstention.
        diffs=[values[j,0]-values[j,1] for j in range(plan['repeats']) if None not in (values[j,0],values[j,1])]
        direction=0
        if len(diffs)==plan['repeats']:
            direction=int(min(diffs)>0)-int(max(diffs)<0)
        outcomes[u['family'],u['truth']].append(direction)
    require(consumed==set(slots),'incomplete ledger')
    # Per family: one null endpoint plus power and reversal for both directions at three levels.
    tail=.05/(13*len(families))
    rows=[]
    for family in families:
        zero=outcomes[family,0]
        risk=interval(len(zero)-zero.count(0),len(zero),tail)[1]
        for level in (1,2,3):
            for sign in (-1,1):
                x=outcomes[family,level*sign]
                power=interval(x.count(sign),len(x),tail)[0]
                reverse=interval(x.count(-sign),len(x),tail)[1]
                rows.append(dict(family=family,level=level,sign=sign,n=len(x),nullN=len(zero),
                   riskUpper=risk,powerLower=power,reverseUpper=reverse,unresolved=x.count(0),
                   passed=max(risk,reverse)<=.05 and power>=.90))
    return dict(plan=plan_sha256,records=records_sha256,units=len(slots),families=len(families),rows=rows,
        levels={str(level):all(r['passed'] for r in rows if r['level']==level) for level in (1,2,3)})
