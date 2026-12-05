import json
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path

contract,answer,output=map(Path,sys.argv[1:])
assert not output.exists(),'NO_NORMAL_REPLAY'
c=json.loads(contract.read_text('utf-8'));text=answer.read_text('utf-8').strip()
if text.startswith('```json\n') and text.endswith('\n```'):text=text[8:-4]
elif text.startswith('```\n') and text.endswith('\n```'):text=text[4:-4]
try:actual=json.loads(text)
except json.JSONDecodeError as error:
    result=dict(state='normal_scored',score=0,businessScore=None,businessFull=None,businessObserved=False,parseError=str(error),formatPoints=0,facts=[],unknownRequiredTargets=True)
else:
    facts=[];earned=0
    def fact(name,ok,weight,observed,expected):
        global earned
        facts.append(dict(id=name,full=ok,weight=weight,observed=observed,expected=expected))
        if ok:earned+=weight
    native=actual.get('native',{}) if isinstance(actual,dict) else {}
    for k,v in c['expected']['native'].items():
        a=native.get(k) if isinstance(native,dict) else None
        if isinstance(v,(int,float)):
            try:ok=Decimal(str(a))==Decimal(str(v))
            except InvalidOperation:ok=False
        else:ok=''.join(a.split())==''.join(v.split()) if k=='product_name' and isinstance(a,str) else a==v
        fact('native.'+k,ok,4,a,v)
    reports=actual.get('reports',[]) if isinstance(actual,dict) else []
    for expected in c['expected']['reports']:
        matching=[x for x in reports if isinstance(x,dict) and x.get('queryId')==expected['queryId']] if isinstance(reports,list) else []
        rows=matching[0].get('rows') if len(matching)==1 else None
        identity=[x.get('rowId') for x in rows] if isinstance(rows,list) and all(isinstance(x,dict) for x in rows) else None
        expected_ids=[x['rowId'] for x in expected['rows']]
        identity_ok=identity==expected_ids
        identity_weight=80/len(c['expected']['reports'])*0.65
        payload_weight=80/len(c['expected']['reports'])*0.35
        fact(expected['queryId']+'.records',identity_ok,identity_weight,identity,expected_ids)
        payload_ok=identity_ok
        if identity_ok:
            for a,b in zip(rows,expected['rows']):
                for k,v in b.items():
                    if k=='amountCents':
                        try:equal=Decimal(str(a.get(k)))==Decimal(str(v))
                        except InvalidOperation:equal=False
                    else:equal=a.get(k)==v
                    payload_ok=payload_ok and equal
        fact(expected['queryId']+'.payload',payload_ok,payload_weight,rows,expected['rows'])
    score=round(earned,10)
    result=dict(state='normal_scored',score=score,businessScore=score,businessFull=all(x['full'] for x in facts),businessObserved=True,runtimeObserved=True,facts=facts,knownFalseRequiredTargets=[x['id'] for x in facts if not x['full']],formatPoints=0,parseError=None,sourceId=c['sourceId'],sourceVersion=c['sourceVersion'],oldScoresChanged=False,newModelCalls=0)
output.parent.mkdir(parents=True,exist_ok=True)
with output.open('x',encoding='utf-8') as f:f.write(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(dict(state=result['state'],score=result['score'],businessObserved=result['businessObserved'])))
