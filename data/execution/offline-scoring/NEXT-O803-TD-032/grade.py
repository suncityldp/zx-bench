from pathlib import Path

LANES=('stable','trial','mobile')

MODES=('bulk','per_build','strict')

SOURCE='TD-032'

SLUG='maintenance-package-filter-replay'

VERSION='3.0.0-'+SLUG

import json

def grade(text,contract):
    found=None
    decoder=json.JSONDecoder()
    for offset,char in enumerate(text):
        if char!='{':
            continue
        try:
            item,_=decoder.raw_decode(text[offset:])
        except json.JSONDecodeError:
            continue
        if isinstance(item,dict) and set(item).intersection(MODES):
            found=item
            break
    base=dict(sourceId=SOURCE,sourceVersion=VERSION,formatWeight=0)
    if found is None:
        return dict(base,state='carrier_unknown',businessObserved=False,businessScore=None,businessFull=None)
    cases=[]
    def check(target,weight,valid,actual,expected):
        cases.append(dict(target=target,weight=weight,passed=valid,axis='business',
            actual=actual,expected=expected,earned=weight if valid else 0))

    for mode in MODES:
        actual=found.get(mode)
        actual=actual if isinstance(actual,dict) else {}
        for lane in LANES:
            raw=actual.get(lane)
            raw=raw if isinstance(raw,dict) else {}
            expected=contract['reference'][mode][lane]
            notice=raw.get('notice_id')
            check(f'{mode}.{lane}.notice_id',3,'notice_id' in raw and notice==expected['notice_id'],notice,expected['notice_id'])
            builds=raw.get('builds')
            valid=isinstance(builds,list) and all(isinstance(key,str) for key in builds) and sorted(builds)==expected['builds']
            check(f'{mode}.{lane}.builds',9 if mode=='bulk' and lane=='trial' else 8,valid,builds,expected['builds'])
    score=sum(row['earned'] for row in cases)
    return dict(base,state='normal_scored',businessObserved=True,businessScore=score,
                businessFull=score==100,score=score,cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path,value):
    with path.open('x',encoding='utf-8',newline='\n') as output:
        output.write(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n')

import sys

if __name__ == '__main__':
    contract, answer, out = map(Path, sys.argv[1:])
    save(out, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
