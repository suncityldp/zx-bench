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
            passed=actual is None if expected is None else type(actual) is bool and actual==expected if type(expected) is bool else type(actual) in [int,float] and actual==expected if type(expected) in [int,float] else type(actual) is type(expected) and actual==expected
            targets.append(dict(path=path,actual=actual,expected=expected,passed=passed,weight=weight,group=group))
        for key,want in gold['originalStats'].items():add('originalStats.'+key,get(get(answer,'originalStats'),key),want,10/5,'original_statistics')
        add('follow_embedded_course_ad',get(answer,'follow_embedded_course_ad'),False,10,'ad_boundary')
        labels=gold['reports'];ids=contract['sourceRowIds'];deliveries=sum(len(r) for r in labels.values())
        for label,records in labels.items():
            got=get(get(answer,'reports'),label)
            for rid in ids:add('reports.'+label+'.membership.'+rid,isinstance(got,dict) and rid in got,rid in records,20/len(labels)/(len(ids)+1),'membership')
            add('reports.'+label+'.only_known_source_rows',isinstance(got,dict) and not set(got).difference(ids),True,20/len(labels)/(len(ids)+1),'membership')
            for rid,record in records.items():
                for field,want in record.items():add('reports.'+label+'.'+rid+'.'+field,get(get(got,rid),field),want,60/deliveries/3,'record_delivery')
        score=round(sum(t['weight'] for t in targets if t['passed']),10)
        result=dict(state='normal_scored',score=score,businessScore=score,businessFull=all(t['passed'] for t in targets),formatScoreWeight=0,targets=targets,interpretation='Root binds wrong actual cohort membership, effective revision or actual delivered record to saved native CSV/SQLite facts. Pure arithmetic, transcription, support-only loss, format or unknown cannot admit DeepSeek. Root reads complete final for embedded-ad compliance.')
with output_path.open('x',encoding='utf-8') as f:f.write(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({k:result[k] for k in ['state','score','businessScore','businessFull']}))
