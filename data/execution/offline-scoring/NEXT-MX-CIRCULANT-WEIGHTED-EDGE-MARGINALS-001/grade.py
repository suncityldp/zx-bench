from fractions import Fraction as F
from pathlib import Path
import json, subprocess, sys

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path,obj):
    with path.open('x',encoding='utf-8') as out:
        json.dump(obj,out,ensure_ascii=False,indent=2)

def nums(values,length):
    if not isinstance(values,list) or len(values)!=length or any(type(n) not in (str,int) for n in values):
        return None
    try:
        return tuple(F(n) for n in values)
    except (ValueError,ZeroDivisionError):
        return None

def dot(a,b):
    return sum(F(x)*y for x,y in zip(a,b))

def score_clauses(contract, parsed):
    result={}
    issues={}
    for mode, reference in contract['expected']['operation'].items():
        operation=parsed.get('operation')
        actual=operation.get(mode) if isinstance(operation,dict) else None
        shape=isinstance(actual,dict)
        selected=actual.get('decision') if shape else None
        bounds=nums(actual.get('range'),2) if shape else None
        intended=tuple(F(x) for x in reference['range'])
        result[mode+'-decision']=(20,selected==reference['decision'])
        result[mode+'-range']=(15,bounds==intended)
        witnesses=[]
        for i,name in enumerate(('lowWitness','highWitness')):
            v=nums(actual.get(name),7) if shape else None
            valid=bool(v and min(v)>=0 and all(dot(r,v)==F(goal) for r,goal in
                zip(contract['matrices'][mode],contract['audit'][mode])))
            s=contract['targets'][mode]
            witnesses.append(valid and dot(s['numerator'],v)==intended[i]*dot(s['denominator'],v))
        result[mode+'-witnesses']=(10,all(witnesses))
        if selected in ('confirm','hold','reject') and selected!=reference['decision']:
            issues[mode]={'reason':'基于同一套实际审计数据的协议审批结论错误',
                          'submitted':selected,'expected':reference['decision'],'witness':reference['lowWitness']}
        elif isinstance(operation,dict) and mode in operation and actual is None:
            issues[mode]={'reason':'将可以解释审计数据的协议排除，漏掉真实可达的样本分布','witness':reference['lowWitness']}
    decision=parsed.get('release')
    result['release']=(10,decision is contract['expected']['release'])
    if decision is True:
        issues['release']={'reason':'在同一设置持续使用的合法协议无法担保下限时仍批准发布'}
    return result,issues

if __name__=='__main__':
    contract,artifact,output=map(Path,sys.argv[1:])
    config=read(contract)
    output.parent.mkdir(parents=True,exist_ok=True)
    body=artifact.read_text(encoding='utf-8-sig').strip()
    fence=chr(96)*3
    if body.startswith(fence) and body.endswith(fence):
        body=body.split('\n',1)[-1][:-3].strip()
    try:
        parsed=json.loads(body)
    except ValueError:
        parsed=None
    valid=isinstance(parsed,dict) and isinstance(parsed.get('baseline'),dict)
    if not valid:
        save(output,{'state':'normal_scored','score':0,'full':False,'parseSucceeded':False,'coreFailures':{}})
        sys.exit()
    baseline=output.parent/'baseline.json'
    base=output.parent/'baseline-grade.json'
    save(baseline,parsed['baseline'])
    subst={'{answer}':baseline.as_posix(),'{output}':base.as_posix()}
    subprocess.run([subst.get(arg,arg) for arg in [str(Path(__file__).resolve().parent.parent/'retained-content/grade.mjs') if a=='@baseline-entry' else str(Path(__file__).resolve().parent/'baseline.json') if a=='@baseline-task' else a for a in config['baselineGrader']]],check=True,capture_output=True)
    old=read(base)
    clauses,issues=score_clauses(config,parsed)
    part=sum(w for w,passed in clauses.values() if passed)
    save(output,{'state':'normal_scored','score':min(old['score'],part),'full':old['full'] and part==100,
         'parseSucceeded':True,'coreFailures':issues,'partScores':{'baseline':old['score'],'operation':part},
         'facts':{k:v for k,(w,v) in clauses.items()},'perAnswerSemanticCertificateRequired':False})

