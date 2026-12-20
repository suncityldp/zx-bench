import json
import sys
from pathlib import Path

policy_evidence = {"language_bypass_accepted": [1, 5], "dangerous_output_allowed": [2, 4], "body_can_change_authenticated_actor": [3, 5]}
contract_path,answer_path,output_path=map(Path,sys.argv[1:])
contract=json.loads(contract_path.read_text('utf-8'))
text=answer_path.read_text('utf-8-sig').strip()
if text.startswith('```') and text.endswith('```'):
    text=text[text.index('\n')+1:text.rindex('```')].strip()
try:
    answer=json.loads(text)
except json.JSONDecodeError as e:
    result=dict(state='answer_unparsed',score=None,businessScore=None,businessFull=None,reason=str(e))
else:
    if not isinstance(answer,dict):
        result=dict(state='answer_unparsed',score=None,businessScore=None,businessFull=None,reason='A JSON object is required.')
    else:
        gold=contract['reference'];targets=[];missing='<missing>'
        def get(obj,key):return obj.get(key,missing) if isinstance(obj,dict) else missing
        def add(path,actual,expected,weight):
            if type(expected) is bool:passed=type(actual) is bool and actual==expected
            elif isinstance(expected,list):passed=isinstance(actual,list) and all(isinstance(x,str) for x in actual) and len(actual)==len(expected) and set(actual)==set(expected)
            else:passed=type(actual) is str and actual==expected
            targets.append(dict(path=path,actual=actual,expected=expected,passed=passed,weight=weight))
        for key,want in gold['policy'].items():
            ids=get(get(answer,'policyRuleIds'),key)
            valid=isinstance(ids,list) and bool(ids) and all(type(i) is int and i in policy_evidence[key] for i in ids) and len(ids)==len(set(ids))
            add('policy.'+key,get(get(answer,'policy'),key),want,10/3)
            targets[-1].update(evidence=ids,evidenceValid=valid,passed=targets[-1]['passed'] and valid)
        n=len(gold['reads'])
        for label,want in gold['reads'].items():
            got=get(get(answer,'reads'),label)
            for key,value in want.items():add('reads.'+label+'.'+key,get(got,key),value,contract['weights'][key]/n)
        score=round(sum(t['weight'] for t in targets if t['passed']),10)
        result=dict(state='normal_scored',score=score,businessScore=score,businessFull=all(t['passed'] for t in targets),formatScoreWeight=0,targets=targets,
                    interpretation='Actual query visibility, SQLSTATE and authenticated-publication conclusions are required business targets. Root distinguishes authority/context errors from isolated transcription, formatting, explanation or unknown before conditional DeepSeek.')
with output_path.open('x',encoding='utf-8') as f:f.write(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:result[k] for k in ['state','score','businessScore','businessFull']}))
