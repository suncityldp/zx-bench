import json
import sys
from pathlib import Path
contract_path,answer_path,output_path=map(Path,sys.argv[1:]);contract=json.loads(contract_path.read_text('utf-8'))
text=answer_path.read_text('utf-8-sig').strip()
if text.startswith('```') and text.endswith('```'):text=text[text.index('\n')+1:text.rindex('```')].strip()
try:answer=json.loads(text)
except json.JSONDecodeError as e:result=dict(state='answer_unparsed',score=None,businessScore=None,businessFull=None,reason=str(e))
else:
    if not isinstance(answer,dict):result=dict(state='answer_unparsed',score=None,businessScore=None,businessFull=None,reason='A JSON object is required.')
    else:
        gold=contract['reference'];targets=[];missing='<missing>'
        def get(o,k):return o.get(k,missing) if isinstance(o,dict) else missing
        for key,want in gold['originalReview'].items():
            got=get(get(answer,'originalReview'),key);targets.append(dict(path='originalReview.'+key,actual=got,expected=want,passed=type(got) is bool and got==want,weight=15/len(gold['originalReview']),group='original_authority_boundary'))
        for label,record in gold['responses'].items():
            for key,weight in [('actualPayload',50),('authorizedPayload',35)]:
                got=get(get(get(answer,'responses'),label),key);want=record[key]
                passed=isinstance(got,list) and all(type(x) is str for x in got) and len(got)==len(want) and sorted(got)==sorted(want)
                targets.append(dict(path='responses.'+label+'.'+key,actual=got,expected=want,passed=passed,weight=weight/len(gold['responses']),group=key))
        score=round(sum(t['weight'] for t in targets if t['passed']),10)
        result=dict(state='normal_scored',score=score,businessScore=score,businessFull=all(t['passed'] for t in targets),formatScoreWeight=0,targets=targets,interpretation='Actual native document selection and delivery-time trusted-authorization selection are distinct required public outcomes. Root binds concrete errors to frozen program and saved native shot. Pure spelling/transcription, arithmetic, explanation/support-only, format or unknown cannot admit DeepSeek. No candidate execution, old replay or numeric gap floor.')
with output_path.open('x',encoding='utf-8') as f:f.write(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:result[k] for k in ['state','score','businessScore','businessFull']}))
