from pathlib import Path
from importlib import import_module
import json,sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
def read(p):
    return json.loads(p.read_text(encoding='utf-8-sig'))
def save(p,v):
    with p.open('x',encoding='utf8') as stream:
        json.dump(v,stream,ensure_ascii=False)
r=import_module('reference-A027-document-redirects')

def evaluate(rules,output):
    reports=output.get('plans') if isinstance(output,dict) else None
    reports=reports if isinstance(reports,dict) else {}
    checks={}; problems={}
    for name,row in rules['cases'].items():
        report=reports.get(name)
        checks[name]=False
        if not isinstance(report,dict) or report.get('status') not in ('hold','publish'):
            continue
        expected=row['value']
        if report['status']=='hold':
            if expected is None:checks[name]=True
            else:problems[name]={'reason':'当前开支上限内有可安全发布的链接补丁'}
            continue
        case=row['case']
        selected=report.get('redirects')
        if not isinstance(selected,list) or not all(isinstance(k,str) and k in case['redirects'] for k in selected):
            continue
        values,issue=r.evaluate(case,selected)
        if issue:
            problems[name]={'reason':'补丁实际把受保护的现行文号切断或把历史链接指向另一个操作',**issue}
            continue
        value,cost=values
        if cost>case['budget']:
            problems[name]={'reason':'实际启用的合法规则超出发行开支','selectedCost':cost,'budget':case['budget']}
        elif [value,cost]!=expected:
            problems[name]={'reason':'开支上限内仍可恢复更多真实历史引用，或等价值计划有更低开支',
                            'observed':[value,cost],'best':expected}
        else:
            checks[name]=len(set(selected))==len(selected) and [report.get('restored'),report.get('cost')]==values
    score=sum(item['weight'] for key,item in rules['cases'].items() if checks[key])
    return {'state':'normal_scored','score':score,'full':score==100,'parseSucceeded':bool(reports),
            'facts':checks,'coreFailures':problems,'perAnswerSemanticCertificateRequired':False}
if __name__=='__main__':
    c,a,o=map(Path,sys.argv[1:])
    body=a.read_text(encoding='utf-8-sig').strip()
    fence=chr(96)*3
    if body.startswith(fence) and body.endswith(fence):body=body.split('\n',1)[-1][:-3].strip()
    try: doc=json.loads(body)
    except ValueError:doc={}
    o.parent.mkdir(parents=True,exist_ok=True)
    save(o,evaluate(read(c),doc))

