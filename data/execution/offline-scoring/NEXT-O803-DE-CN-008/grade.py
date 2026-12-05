import json
import re
import sys
from pathlib import Path

contract_path,answer_path,output_path=map(Path,sys.argv[1:]);k=json.loads(contract_path.read_text('utf-8'));raw=answer_path.read_text('utf-8').strip()
out=dict(sourceId=k['sourceId'],sourceVersion=k['sourceVersion'],state='carrier_unknown',score=None,businessScore=None,businessFull=None,formatWeight=0)
def complete(value):return isinstance(value,dict) and all(name in value for name in k['reference'])
try:
    decoder=json.JSONDecoder();candidates=[]
    try:
        value=decoder.decode(raw)
        if complete(value):candidates.append((len(raw),value))
    except json.JSONDecodeError:pass
    for m in re.finditer(r'(?m)^```(?:json)?[ \t]*\r?\n(.*?)\r?\n```[ \t]*$',raw,re.S|re.I):
        try:
            value=decoder.decode(m[1])
            if complete(value):candidates.append((m.end(),value))
        except json.JSONDecodeError:pass
    position=0
    while position<len(raw):
        if raw[position]!='{':position+=1;continue
        try:value,end=decoder.raw_decode(raw,position)
        except json.JSONDecodeError:position+=1;continue
        if complete(value):candidates.append((end,value))
        position=end
    if not candidates:raise ValueError('complete response object not decoded')
    actual=max(candidates,key=lambda x:x[0])[1];cases=[]
    for name, expected in k['reference'].items():
        record=actual[name]
        if not isinstance(record,dict):
            raise ValueError('response record must be an object')
        for field in k['fields']:
            got=record.get(field)
            wanted=expected[field]
            passed=field in record and type(got) is type(wanted) and got==wanted
            cases.append(dict(target=name+'.'+field,weight=5,passed=passed,present=field in record,actual=got,expected=wanted))
    score=sum(case['weight'] for case in cases if case['passed'])
    out.update(state='normal_scored',score=score,businessScore=score,businessFull=score==100,parseSucceeded=True,cases=cases,submittedAnswers=actual,formatOnlyNonFull=False)
except (json.JSONDecodeError,ValueError,TypeError,KeyError) as e:out.update(parseSucceeded=False,errorCategory='ticket_import_carrier_unknown',error=str(e))
output_path.parent.mkdir(parents=True,exist_ok=True)
with output_path.open('x',encoding='utf-8') as f:f.write(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(dict(state=out['state'],score=out['score'],businessScore=out['businessScore'],businessFull=out['businessFull'])))
