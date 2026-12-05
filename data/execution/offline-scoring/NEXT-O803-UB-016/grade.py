from pathlib import Path

FIELDS={'receipts':10,'error':5,'release':15}

MODES=('one_by_one','batch','mixed')

SOURCE='UB-016'

SLUG='quota-batch-binding-commit'

VERSION='3.0.0-'+SLUG

import json

def grade(text,contract):
    candidate=None
    decoder=json.JSONDecoder()
    for offset,char in enumerate(text):
        if char!='{':
            continue
        try:
            datum,_=decoder.raw_decode(text[offset:])
        except json.JSONDecodeError:
            continue
        if isinstance(datum,dict) and set(datum).intersection(MODES):
            candidate=datum
            break
    base=dict(sourceId=SOURCE,sourceVersion=VERSION,formatWeight=0)
    if candidate is None:
        return dict(base,state='carrier_unknown',businessObserved=False,businessScore=None,businessFull=None)
    checks=[]

    def check(target,weight,passed,actual,wanted):
        checks.append(dict(target=target,weight=weight,actual=actual,expected=wanted,axis='business',
                           passed=passed,earned=weight if passed else 0))

    for mode in MODES:
        found=candidate.get(mode)
        found=found if isinstance(found,dict) else {}
        expected=contract['reference'][mode]
        actual=found.get('receipts')
        safe=(isinstance(actual,list) and all(isinstance(row,list) and len(row)==3 and
              isinstance(row[0],str) and type(row[1]) is int and type(row[2]) is int for row in actual))
        check(mode+'.receipts',FIELDS['receipts'],safe and sorted(actual)==expected['receipts'],actual,expected['receipts'])
        actual=found.get('error')
        check(mode+'.error',FIELDS['error'],'error' in found and actual==expected['error'],actual,expected['error'])
        result=found.get('release')
        result=result if isinstance(result,dict) else {}
        for area,want in expected['release'].items():
            got=result.get(area)
            weight=15 if mode=='mixed' and area=='W' else 5
            check(mode+'.publishable.'+area,weight,area in result and type(got) is type(want) and got==want,got,want)
    score=sum(row['earned'] for row in checks)
    return dict(base,state='normal_scored',businessObserved=True,businessScore=score,
                businessFull=score==100,score=score,cases=checks)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path,value):
    with Path(path).open('x',encoding='utf-8',newline='\n') as output:
        output.write(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n')

import sys

if __name__ == '__main__':
    contract, answer, out = map(Path, sys.argv[1:])
    save(out, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
