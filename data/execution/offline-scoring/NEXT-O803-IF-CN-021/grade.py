from pathlib import Path

SOURCE = 'IF-CN-021'

SLUG = 'weekly-mainline-rollback'

VERSION = '3.0.0-' + SLUG

WEIGHTS = dict(completed=28,ready=17,rollback_changed=20,production_history=20,default_history=15)

import json

def grade(text,contract):
    text=text.strip()
    fence='\x60'*3
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text=text.split('\n',1)[1][:-3].strip()
    try:
        actual=json.loads(text)
    except json.JSONDecodeError:
        actual=None
    base=dict(sourceId=SOURCE,sourceVersion=VERSION,formatWeight=0)
    if not isinstance(actual,dict):
        return dict(base,state='answer_unknown',businessObserved=False,businessFull=None,businessScore=None,cases=[])
    cases=[]
    for field,weight in WEIGHTS.items():
        expected=contract['reference'][field]
        received=actual.get(field)
        passes=received==expected
        cases.append(dict(target=field,axis='business',weight=weight,actual=received,expected=expected,passed=passes,
                          earned=weight if passes else 0))
    score=sum(case['earned'] for case in cases)
    return dict(base,state='normal_scored',businessObserved=True,businessFull=score==100,businessScore=score,score=score,cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

import sys

def write(path,value):
    with path.open('x',encoding='utf8',newline='\n') as stream:
        stream.write(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n')

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    write(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
