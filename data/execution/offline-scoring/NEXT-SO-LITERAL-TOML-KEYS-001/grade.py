import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from pathlib import Path
import json,sys,tomllib
from program_batch import read,save

def at(document,route):
    try:
        for name in route:
            document=document[name]
    except (KeyError,IndexError,TypeError):
        return None
    return document

def realized(case,selection):
    defined=[row[0] for row in case['changes']]
    if not isinstance(selection,list) or any(not isinstance(i,str) for i in selection) or len(set(selection))!=len(selection) or not set(selection)<=set(defined):
        return {'shape':False,'reason':'未提供可执行的收据集合'}
    history=case['seed']
    fee=0
    tree=tomllib.loads(history[0])
    for identifier,price,snippet in case['changes']:
        if identifier not in selection:
            continue
        fee+=price
        if fee>case['budget']:
            return {'shape':True,'reason':'所选收据实际超过了发布预算','receipt':identifier,'partialCost':fee,'budget':case['budget']}
        history=[parser.rstrip()+'\n'+snippet+'\n' for parser in history]
        worlds=[]
        for i,prefix in enumerate(history):
            try:
                worlds.append(tomllib.loads(prefix))
            except tomllib.TOMLDecodeError:
                return {'shape':True,'reason':'选中收据因实际声明历史无法在两份镜像生效','receipt':identifier,'failedMirror':i+1,'commitSnippet':snippet}
        if any(other!=worlds[0] for other in worlds[1:]):
            return {'shape':True,'reason':'选中收据后两个实际配置产生不同解析树','receipt':identifier}
        tree=worlds[0]
    value=sum(weight for route,goal,weight in case['value'] if type(at(tree,route))==type(goal) and at(tree,route)==goal)
    return {'shape':True,'merit':(value,-fee)}

def evaluate(document,rules):
    data=type(document) is dict and document.get('rollouts')
    ok=type(data) is dict and set(data)==set(rules['cases'])
    score=0
    facts={}
    failures={}
    for key,case in rules['cases'].items():
        item=data.get(key) if ok else None
        result=realized(case,item.get('receipts') if type(item) is dict else None)
        observed=result.get('merit')
        actual=observed is not None and list(observed)==case['best']
        facts[key]=actual
        if actual:
            score+=rules['weight'][key]
        elif result['shape']:
            if observed is not None:
                failures[key]={'reason':'实际可执行的发布方案达不到已证明最优的发布结果','observed':observed,'best':case['best']}
            else:
                failures[key]=result
    return {'state':'normal_scored','score':score,'full':score==100,'parseSucceeded':ok,'facts':facts,
            'coreFailures':failures,'perAnswerSemanticCertificateRequired':False}

if __name__=='__main__':
    spec,answer,dest=map(Path,sys.argv[1:])
    raw=answer.read_text(encoding='utf-8-sig').strip()
    fence=chr(96)*3
    if raw.startswith(fence) and raw.endswith(fence):
        raw=raw[raw.index('\n')+1:-3].strip()
    try:
        doc=json.loads(raw)
    except ValueError:
        doc=None
    dest.parent.mkdir(parents=True,exist_ok=True)
    save(dest,evaluate(doc,read(spec)))
