from pathlib import Path
import json,re,sys

folder,answer_path,output_path=map(Path,sys.argv[1:])
sys.path.insert(0,str(folder.resolve()))
from rubric import grade
text=answer_path.read_text(encoding='utf-8-sig').strip()
try:
    answer=json.loads(text)
except ValueError:
    answers=[]
    for block in re.findall(chr(96)*3+r'(?:json)?\s*\n(.*?)'+chr(96)*3,text,re.S|re.I):
        try:
            value=json.loads(block.strip())
        except ValueError:
            continue
        if isinstance(value,dict):answers.append(value)
    answer=answers[0] if len(answers)==1 else None
if isinstance(answer,dict):
    if folder.name=='ZX-HR-SHARED-PROBE-003' and answer.get('panel') is None and isinstance(answer.get('feasible'),dict):
        answer=dict(answer,panel=answer['feasible'].get('panel'))
    parts=grade(answer)
    result={**parts,'state':'normal_scored','businessScore':parts['score'],'businessObserved':True,'full':parts['score']==100}
else:
    result={'state':'carrier_unknown','score':None,'businessObserved':False}
with output_path.open('x',encoding='utf8') as output:
    json.dump(result,output,ensure_ascii=False)
