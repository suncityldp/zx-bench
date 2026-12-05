from pathlib import Path

SOURCE = 'CI-075'

SLUG = 'catalogue-tar-linked-claims'

VERSION = '3.0.0-' + SLUG

WEIGHTS = {'3':(18,6,6), '5':(28,6,6), '9':(18,6,6)}

import json

def grade(text, contract):
    value = text.strip()
    fence = '\x60' * 3
    if value.startswith(fence) and value.endswith(fence) and '\n' in value:
        value = value.split('\n',1)[1][:-3].strip()
    try:
        result = json.loads(value)
    except json.JSONDecodeError:
        result = None
    base = dict(sourceId=SOURCE,sourceVersion=VERSION,formatWeight=0)
    if not isinstance(result,dict):
        return dict(base,state='answer_unknown',businessObserved=False,businessFull=None,businessScore=None,cases=[])
    cases = []
    for cutoff, weights in WEIGHTS.items():
        actual = result.get(cutoff)
        for field,weight in zip(('observed','publisher','isbn'),weights):
            expected = contract['reference'][cutoff][field]
            received = actual.get(field) if isinstance(actual,dict) else None
            passed = isinstance(actual,dict) and field in actual and received == expected
            cases.append(dict(target=f'{cutoff}.{field}',axis='business',weight=weight,actual=received,
                              expected=expected,passed=passed,earned=weight if passed else 0))
    score = sum(row['earned'] for row in cases)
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
