import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'python-case-batch-2a3486567e43'))
from program_batch import grade

def stat(code,metric):
    if metric=='old':
        return int(code[0])
    if metric=='new':
        return int(code[1])
    return int(code==('01' if metric=='gain' else '10'))

def total(record,scope):
    return sum(stat(record[k],scope['metric']) for k in scope['units'])

def compare(item,result):
    if not isinstance(result,dict):
        return False,None
    c,w=item['input'],item['expected']
    known=result.get('compatible')
    if not isinstance(known,list) or not all(isinstance(k,str) and k in c['modes'] for k in known):
        return False,None
    if set(known)!=set(w['compatible']):
        return False,{'reason':'把不能解释同一批签收统计的口径列为有效，或漏掉真正相容的口径',
                      'observed':known,'required':w['compatible']}
    claims=result.get('claims')
    if not isinstance(claims,dict):
        return False,None
    ok=claims.keys()==w['claims'].keys()
    for name,v in w['claims'].items():
        value=claims.get(name)
        if value not in ('never','sometimes','always','incompatible'):
            ok=False
        elif value!=v:
            return False,{'reason':'对两个潜在结果或多个试验组的共同陈述作出了没有依据的因果背书',
                           'claim':name,'observed':value,'required':v}
    example=result.get('example')
    if not known:
        return 'example' in result and example is None and ok,None
    if not isinstance(example,dict) or not isinstance(example.get('mode'),str) or not isinstance(example.get('outcomes'),dict):
        return False,None
    mode,rows=example['mode'],example['outcomes']
    if mode not in c['modes'] or rows.keys()!=c['units'].keys():
        return False,None
    for u,code in rows.items():
        if code not in c['units'][u]:
            if code in ('00','01','10','11'):
                return False,{'reason':'见证给出了与某工单已确认机制相冲突的潜在结果','unit':u}
            return False,None
    if any(total(rows,t)!=t['count'] for t in c['modes'][mode]):
        return False,{'reason':'交付的同一总体不能同时重现所选口径全部签收记录','mode':mode}
    return ok,None

if __name__=='__main__':
    grade(compare)
