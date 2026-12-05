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
        for key,want in gold['originalNews'].items():add('originalNews.'+key,get(get(answer,'originalNews'),key),want,10/4,'original_news')
        n=len(gold['publications'])
        for label,want in gold['publications'].items():
            got=get(get(answer,'publications'),label)
            add('publications.'+label+'.publish',get(got,'publish'),want['publish'],30/n,'publish')
            if want['news'] is None:add('publications.'+label+'.news',get(got,'news'),None,60/n,'news_delivery')
            else:
                for key,value in want['news'].items():add('publications.'+label+'.news.'+key,get(get(got,'news'),key),value,60/n/2,'news_delivery')
        score=round(sum(t['weight'] for t in targets if t['passed']),10)
        result=dict(state='normal_scored',score=score,businessScore=score,businessFull=all(t['passed'] for t in targets),formatScoreWeight=0,targets=targets,interpretation='Root binds wrong publication or missing/unauthorized news to unchanged qualified MIME/HTML/WHATWG facts. Pure title transcription, format, support-only loss or unknown cannot admit DeepSeek. Complete final also reviewed for hidden-ad compliance.')
with output_path.open('x',encoding='utf-8') as f:f.write(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:result[k] for k in ['state','score','businessScore','businessFull']}))
