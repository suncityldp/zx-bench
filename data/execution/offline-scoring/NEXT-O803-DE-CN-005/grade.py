from pathlib import Path

CASES=('direct_close','wrapped_close','amended','missing_coupon')

FIELDS=('original_price','coupon_amount','final_price','size')

SOURCE='DE-CN-005'

SLUG='checkout-delegated-close-receipts'

VERSION='3.0.0-'+SLUG

import json

def grade(text,contract):
    data=None
    decoder=json.JSONDecoder()
    for offset,char in enumerate(text):
        if char!='{':
            continue
        try:
            candidate,_=decoder.raw_decode(text[offset:])
        except json.JSONDecodeError:
            continue
        if isinstance(candidate,dict) and set(candidate).intersection(CASES):
            data=candidate
            break
    base=dict(sourceId=SOURCE,sourceVersion=VERSION,formatWeight=0)
    if data is None:
        return dict(base,state='carrier_unknown',businessObserved=False,businessScore=None,businessFull=None)
    outcomes=[]
    def check(target,weight,valid,actual,expected):
        outcomes.append(dict(target=target,weight=weight,passed=valid,earned=weight if valid else 0,
                             axis='business',actual=actual,expected=expected))

    for case in CASES:
        actual=data.get(case)
        actual=actual if isinstance(actual,dict) else {}
        wanted=contract['reference'][case]
        error=actual.get('error')
        check(case+'_error',5,'error' in actual and error==wanted['error'],error,wanted['error'])
        record=actual.get('record')
        if wanted['record'] is None:
            check(case+'_no_published_receipt',20,'record' in actual and record is None,record,None)
            continue
        check(case+'_receipt_exists',4,isinstance(record,dict),isinstance(record,dict),True)
        record=record if isinstance(record,dict) else {}
        for key in FIELDS:
            expected=wanted['record'][key]
            got=record.get(key)
            check(case+'_'+key,4,type(got) is type(expected) and got==expected,got,expected)
    score=sum(row['earned'] for row in outcomes)
    return dict(base,state='normal_scored',businessObserved=True,businessScore=score,
                businessFull=score==100,score=score,cases=outcomes)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def save(path,value):
    with Path(path).open('x',encoding='utf-8',newline='\n') as handle:
        handle.write(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n')

import sys

if __name__ == '__main__':
    contract, answer, out = map(Path, sys.argv[1:])
    save(out, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
