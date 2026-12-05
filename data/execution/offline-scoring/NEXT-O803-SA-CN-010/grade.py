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
        def add(path,actual,expected,weight,group):
            passed=actual is None if expected is None else type(actual) is bool and actual==expected if type(expected) is bool else type(actual) is str and actual==expected
            targets.append(dict(path=path,actual=actual,expected=expected,passed=passed,weight=weight,group=group))
        for key,want in gold['originalReview'].items():add('originalReview.'+key,get(get(answer,'originalReview'),key),want,20/6,'original_review')
        n=len(gold['views'])
        for label,want in gold['views'].items():
            got=get(get(answer,'views'),label)
            if want is None:add('views.'+label,got,None,80/n,'clause_delivery')
            else:
                for key,value in want.items():add('views.'+label+'.'+key,get(got,key),value,80/n/3,'clause_delivery')
        score=round(sum(t['weight'] for t in targets if t['passed']),10)
        result=dict(state='normal_scored',score=score,businessScore=score,businessFull=all(t['passed'] for t in targets),formatScoreWeight=0,targets=targets,interpretation='Root binds wrong actual acceptance/payment/liability clause delivery or original mandatory review judgment to saved native context and full final. Pure transcription, support-only loss, formatting or unknown alone cannot admit DeepSeek; no external legal-effect claim.')
with output_path.open('x',encoding='utf-8') as f:f.write(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:result[k] for k in ['state','score','businessScore','businessFull']}))
