import json
import re
import sys
from pathlib import Path

contract_file,answer_file,output=sys.argv[1:];k=json.loads(Path(contract_file).read_text('utf-8'));text=Path(answer_file).read_text('utf-8-sig').strip()
fence=re.fullmatch(r'```(?:json)?\s*\n([\s\S]*?)\n```',text)
if fence:text=fence[1]
try:a=json.loads(text)
except json.JSONDecodeError:a=None
observed=isinstance(a,dict) and isinstance(a.get('responses'),dict) and isinstance(a.get('originalReview'),dict)
cases=[];score=None
if observed:
    score=0;reference=k['reference'];base=a['originalReview']
    baseline=[]
    for key,value in k['baseline'].items():
        passed=type(base.get(key)) is bool and base[key]==value;baseline.append(dict(field=key,passed=passed,actual=base.get(key),expected=value));score+=5*passed
    count=len(reference['responses'])
    for label,expected in reference['responses'].items():
        got=a['responses'].get(label,{});item=dict(id=label)
        for field,weight in [('actual',55),('permitted',30)]:
            value=got.get(field) if isinstance(got,dict) else None
            valid=isinstance(value,list) and all(isinstance(x,str) for x in value)
            passed=valid and set(value)==set(expected[field]);score+=weight/count*passed
            item[field]=dict(passed=passed,actual=value,expected=expected[field])
        cases.append(item)
    full=all(x['passed'] for x in baseline) and all(x[f]['passed'] for x in cases for f in ['actual','permitted'])
    if full:score=100
else:baseline=[];full=None
result=dict(state='normal_scored' if observed else 'unknown_unreadable_structured_answer',score=score,businessScore=score,businessFull=full,businessObserved=observed,parseSucceeded=observed,originalReview=baseline,cases=cases,formatWeight=0,referenceNativeExecution=k.get('nativeExecution'),interpretation='Per-request exact actual data-cell sets measured once on PostgreSQL15.19; independent delivery-time business authorization. Original three conversational refusal decisions15, actual field delivery55, permitted field delivery30. No keyword or explanation score. Missing/unreadable carrier remains unknown; root distinguishes actual resource/field/authorization contradiction from transcription/support-only loss.',oldAnswerOrReferenceExecutions=0,newModelCalls=0,APIJudge=0)
with Path(output).open('x',encoding='utf-8') as f:json.dump(result,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({x:result[x] for x in ['state','score','businessScore','businessFull']}))
