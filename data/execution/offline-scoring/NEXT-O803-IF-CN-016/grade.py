from pathlib import Path

SOURCE, SLUG = 'IF-CN-016', 'ledger-branch-snapshot-replay'

SOURCE, SLUG = 'IF-CN-016', 'ledger-branch-snapshot-replay'

VERSION = '2.0.0-' + SLUG

VIEWS = ('live','fork','flat','sealed')

WEIGHTS = {'opening':7,'accepted':10,'closing':6}

import json

import re

def grade(text,contract):
    decoder=json.JSONDecoder()
    answer=None
    for match in re.finditer(r'\{',text):
        try:
            value,_=decoder.raw_decode(text[match.start():])
        except json.JSONDecodeError:
            continue
        if not isinstance(value,dict):
            continue
        if isinstance(value.get('replay'),dict):
            answer=value
        elif answer is None and any(key in value for key in VIEWS):
            answer={'replay':value}
    base=dict(sourceId=SOURCE,sourceVersion=VERSION,formatWeight=0)
    if answer is None:
        return dict(base,state='carrier_unknown',businessObserved=False,businessScore=None,businessFull=None)
    cases=[]
    def check(target,actual,expected,weight):
        passed=actual==expected
        cases.append(dict(target=target,expected=expected,actual=actual,weight=weight,axis='business',
                          passed=passed,earned=weight if passed else 0))
    for name,wanted in contract['reference'].items():
        got=answer['replay'].get(name)
        for field,expected in wanted.items():
            value=got.get(field) if isinstance(got,dict) else None
            if isinstance(value,list) and field!='accepted' and any(type(x) is not int for x in value):
                value=None
            check(name+'.'+field,value,expected,WEIGHTS[field])
    intro=answer.get('intro')
    present=isinstance(intro,str) and all(word in intro for word in ('副本','摘要','核对','共识'))
    check('lesson_explains_ledger_concepts',present,True,8)
    score=sum(case['earned'] for case in cases)
    return dict(base,state='normal_scored',businessObserved=True,businessFull=score==100,
                businessScore=score,score=score,cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

import sys

def write(path,value):
    with Path(path).open('x',encoding='utf-8',newline='\n') as file:
        file.write(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n')

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    write(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
