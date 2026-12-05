from pathlib import Path

SID = 'CP-L2-JV-001'

SLUG = 'money-collection-receipts'

VERSION = f'2.0.0-{SLUG}'

WEIGHTS = dict(tree_more=20,tree_equal=20,hash_more=15,hash_equal=20,posted=25)

import json

def same_members(actual,expected):
    return isinstance(actual,list) and all(isinstance(item,str) for item in actual) and sorted(actual)==sorted(expected)

def grade(text,contract):
    evidence = dict(sourceId=SID,sourceVersion=VERSION,formatWeight=0)
    fence = '\x60'*3
    text = text.strip()
    if text.startswith(fence) and text.endswith(fence) and '\n' in text:
        text = text.split('\n',1)[1][:-3]
    try:
        answer = json.loads(text)
    except json.JSONDecodeError:
        answer = None
    if isinstance(answer,dict) and set(answer)=={'report'}:
        answer = answer['report']
    if not isinstance(answer,dict) or not any(key in answer for key in WEIGHTS):
        return dict(evidence,state='carrier_unknown',businessObserved=False,businessScore=None,businessFull=None)
    cases = []
    for key,weight in WEIGHTS.items():
        actual,expected = answer.get(key),contract['reference'][key]
        if key=='posted':
            passed = (isinstance(actual,dict) and actual.get('removed')==expected['removed']
                      and same_members(actual.get('remaining'),expected['remaining']))
        else:
            passed = same_members(actual,expected)
        cases.append(dict(target=key,axis='business',weight=weight,earned=weight if passed else 0,
                          actual=actual,expected=expected,passed=passed))
    score = sum(case['earned'] for case in cases)
    return dict(evidence,state='normal_scored',businessObserved=True,businessScore=score,
                businessFull=score==100,score=score,cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path,value):
    with Path(path).open('x',encoding='utf-8',newline='\n') as output:
        output.write(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
