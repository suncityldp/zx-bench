from pathlib import Path

def render(case,plan):
    rows=case['amendments']
    doc={key:[value,'BASE'] for key,value in case['baseline'].items()}
    chosen=set(plan)
    if len(chosen)!=len(plan):
        return None,None,'同一批准重复签发'
    for name in plan:
        edit=rows[name]
        if not edit['signed']:
            return None,None,'采用了未签发的修订'
        for partner in edit['incompatible']:
            if partner in chosen:
                return None,None,'把有冲突的批准稿合成同一份正式指南'
        for slot,copy in edit['writes'].items():
            if doc[slot][1]!='BASE':
                return None,None,'同一章节同时被不同的原子修订占用'
            doc[slot]=[copy,name]
    if any(doc[key][1]=='BASE' for key in case['requiredChanges']):
        return None,None,'实际指南仍有必须修订的章节停在旧稿'
    return doc,sum(rows[x]['value'] for x in plan),None

def grade(contract,output):
    received=output.get('releases') if isinstance(output,dict) else None
    received=received if isinstance(received,dict) else {}
    facts={};wrong={}
    for key,args in contract['items'].items():
        response=received.get(key)
        facts[key]=False
        if not isinstance(response,dict) or response.get('status') not in ('publish','hold'):
            continue
        if response['status']=='hold':
            if args['best'] is None:
                facts[key]=True
            else:
                wrong[key]={'reason':'没有发现实际可签发的相容修订集合'}
            continue
        plan=response.get('plan')
        if not isinstance(plan,list) or not all(isinstance(x,str) and x in args['case']['amendments'] for x in plan):
            continue
        assembled,value,error=render(args['case'],plan)
        if error:
            wrong[key]={'reason':error}
        elif value!=args['best']:
            wrong[key]={'reason':'选择的修订可签发，但遗漏了更多已批准且可同时采用的客户更新',
                        'selectedValue':value,'maximumAvailable':args['best']}
        elif response.get('document')==assembled and response.get('value')==value:
            facts[key]=True
        elif isinstance(response.get('document'),dict) and response['document'].keys()==assembled.keys() and response['document']!=assembled:
            wrong[key]={'reason':'实际客户指导文本或签发来源与所选批准稿不符'}
    score=sum(arg['weight'] for k,arg in contract['items'].items() if facts[k])
    return {'state':'normal_scored','score':score,'full':score==100,'parseSucceeded':bool(received),'facts':facts,
            'coreFailures':wrong,'perAnswerSemanticCertificateRequired':False}

import json

def read(p):
    return json.loads(Path(p).read_text(encoding='utf-8-sig'))

def save(p, value):
    Path(p).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')

import sys

if __name__ == '__main__':
    c, a, o = map(Path, sys.argv[1:])
    doc = a.read_text(encoding='utf-8-sig').strip()
    fence = chr(96) * 3
    if doc.startswith(fence) and doc.endswith(fence):
        doc = doc.split('\n', 1)[-1][:-3].strip()
    try:
        response = json.loads(doc)
    except ValueError:
        response = {}
    o.parent.mkdir(parents=True, exist_ok=True)
    save(o, grade(read(c), response))
