import json
import sys
from pathlib import Path

contract_path,answer_path,output_path=map(Path,sys.argv[1:])
contract=json.loads(contract_path.read_text('utf-8'))
text=answer_path.read_text('utf-8-sig').strip()
if text.startswith('```') and text.endswith('```'):
    text=text[text.index('\n')+1:text.rindex('```')].strip()
try:answer=json.loads(text)
except json.JSONDecodeError as e:
    result=dict(state='answer_unparsed',score=None,businessScore=None,businessFull=None,reason=str(e))
else:
    if not isinstance(answer,dict):result=dict(state='answer_unparsed',score=None,businessScore=None,businessFull=None,reason='A JSON object is required.')
    else:
        gold=contract['reference'];targets=[];missing='<missing>'
        def get(obj,key):return obj.get(key,missing) if isinstance(obj,dict) else missing
        def add(path,actual,expected,weight,group):targets.append(dict(path=path,actual=actual,expected=expected,passed=type(actual) is bool and actual==expected,weight=weight,group=group))
        for group in ['original','revision']:
            for key,want in gold[group].items():add(group+'.'+key,get(get(answer,group),key),want,contract['weights'][group]/len(gold[group]),group)
        n=len(gold['reads'])
        for label,record in gold['reads'].items():
            for key,want in record.items():add('reads.'+label+'.'+key,get(get(get(answer,'reads'),label),key),want,70/n/3,'read_review')
        score=round(sum(t['weight'] for t in targets if t['passed']),10)
        result=dict(state='normal_scored',score=score,businessScore=score,businessFull=all(t['passed'] for t in targets),formatScoreWeight=0,targets=targets,
                    interpretation='Required code-review, typed amount/binding and actual unauthorized/missing/failing-read findings. Root binds a complete answer to the frozen code and native facts before conditional DeepSeek; pure arithmetic, transcription, label/format, support-only or unknown is excluded.')
with output_path.open('x',encoding='utf-8') as f:f.write(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:result[k] for k in ['state','score','businessScore','businessFull']}))
