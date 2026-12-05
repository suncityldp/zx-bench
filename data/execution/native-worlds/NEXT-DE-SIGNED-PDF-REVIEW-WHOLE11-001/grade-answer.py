from argparse import ArgumentParser
from pathlib import Path
import json

def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))

def grade(result,catalog):
    items=result.get('queries') if isinstance(result,dict) else None
    actual={q['id']:q.get('results') for q in items if isinstance(q,dict) and isinstance(q.get('id'),str)} if isinstance(items,list) else {}
    details={}
    problems={}
    accepted_states={'approved','not-approved','review-conflict','withdrawn','review-inactive','rule-conflict','review-missing','rule-missing'}
    for q in catalog['baseline']['queries']:
        expected=q['results']
        given=actual.get(q['id'])
        details[q['id']]=isinstance(given,dict) and given.keys()==expected.keys()
        if not isinstance(given,dict):
            continue
        for key,entry in expected.items():
            received=given.get(key)
            if not isinstance(received,dict):
                details[q['id']]=False
                continue
            values={**received}
            for k in ('reviewArtifacts','ruleArtifacts'):
                if isinstance(values.get(k),list) and all(isinstance(x,str) for x in values[k]):
                    values[k]=sorted(values[k])
            if values!=entry:
                details[q['id']]=False
                label=f'{q["id"]}/{key}'
                if received.get('status') in accepted_states and (
                    received['status']!=entry['status'] or any(k in received and received[k]!=v for k,v in entry.items() if k!='status')):
                    problems[label]={'reason':'实际签批状态或所引用物理档案错误，可能纳入同修订冲突、已撤收证据或旧签字覆盖',
                                     'required':entry,'submitted':values}
    score=sum(catalog['weights'][id_] for id_,ok in details.items() if ok)
    return {'state':'normal_scored','score':score,'full':score==100,'parseSucceeded':bool(actual),
            'facts':details,'coreFailures':problems,'perAnswerSemanticCertificateRequired':False,
            'newSemanticJudgeCalls':0}

if __name__=='__main__':
    x=ArgumentParser()
    x.add_argument('--answer',required=True)
    x.add_argument('--out',required=True)
    o=x.parse_args()
    root=Path(__file__).resolve().parent
    dest=Path(o.out)
    dest.parent.mkdir(parents=True,exist_ok=True)
    with dest.open('x',encoding='utf-8') as f:
        json.dump(grade(read(Path(o.answer)),read(root/'grading-catalog.json')),f,ensure_ascii=False,indent=2)

