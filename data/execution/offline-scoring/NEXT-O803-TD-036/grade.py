from pathlib import Path

COMPANIES=('A','B')

MODES=('legacy_global','first_binding','audited')

SOURCE='TD-036'

SLUG='quarter-report-namespace-replay'

VERSION='3.0.0-'+SLUG

import json

def grade(text,contract):
    candidate=None
    decoder=json.JSONDecoder()
    for offset,char in enumerate(text):
        if char!='{':
            continue
        try:
            item,_=decoder.raw_decode(text[offset:])
        except json.JSONDecodeError:
            continue
        if isinstance(item,dict) and set(item).intersection(MODES):
            candidate=item
            break
    base=dict(sourceId=SOURCE,sourceVersion=VERSION,formatWeight=0)
    if candidate is None:
        return dict(base,state='carrier_unknown',businessObserved=False,businessScore=None,businessFull=None)
    rows=[]
    def check(target,weight,actual,expected,provided):
        valid=provided and type(actual) is type(expected) and actual==expected
        rows.append(dict(target=target,weight=weight,passed=valid,axis='business',
                         actual=actual,expected=expected,earned=weight if valid else 0))

    for mode in MODES:
        selected=candidate.get(mode)
        selected=selected if isinstance(selected,dict) else {}
        for company in COMPANIES:
            got=selected.get(company)
            got=got if isinstance(got,dict) else {}
            want=contract['reference'][mode][company]
            for field,weight in [('filing',5),('kind',4),('amount',6)]:
                check(f'{mode}.{company}.{field}',weight,got.get(field),want[field],field in got)
    release=candidate.get('publishable')
    release=release if isinstance(release,dict) else {}
    for company in COMPANIES:
        check(f'publishable.{company}',5,release.get(company),contract['reference']['publishable'][company],company in release)
    score=sum(row['earned'] for row in rows)
    return dict(base,state='normal_scored',businessObserved=True,businessScore=score,
                businessFull=score==100,score=score,cases=rows)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path,value):
    with path.open('x',encoding='utf-8',newline='\n') as output:
        output.write(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n')

import sys

if __name__ == '__main__':
    contract, answer, out = map(Path, sys.argv[1:])
    save(out, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
