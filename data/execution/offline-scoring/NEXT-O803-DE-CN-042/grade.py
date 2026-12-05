from pathlib import Path

SOURCE = 'DE-CN-042'

SLUG = 'reservation-attached-cut'

VERSION = '2.0.0-' + SLUG

WEIGHTS = {'first': (16,14,7), 'review': (15,11,7), 'fresh': (14,10,6)}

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
    for cut,weights in WEIGHTS.items():
        data=actual.get(cut)
        for field,weight in zip(('availability','active','orphan'),weights):
            expected=contract['reference'][cut][field]
            received=data.get(field) if isinstance(data,dict) else None
            passes=received==expected
            cases.append(dict(target=f'{cut}.{field}',axis='business',weight=weight,actual=received,expected=expected,
                              passed=passes,earned=weight if passes else 0))
    score=sum(case['earned'] for case in cases)
    return dict(base,state='normal_scored',businessObserved=True,businessFull=score==100,businessScore=score,score=score,cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path,value):
    with Path(path).open('x',encoding='utf8',newline='\n') as stream:
        stream.write(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
