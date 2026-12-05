from pathlib import Path

BUCKETS = {
    'success_returning_and_transaction':45,
    'trigger_and_open_writer_state':30,
    'wal_reader_visibility':25,
}

GROUPS = {
    'success_returning_and_transaction':('first_update','failed_update','nested_release','first_commit',
                                         'aborted_update','second_commit'),
    'trigger_and_open_writer_state':('writer_before_release','writer_after_failed_commit'),
    'wal_reader_visibility':('hold_before','fresh_before','hold_after_writer_commit',
                             'fresh_after_writer_commit','hold_after_reopen'),
}

SID = 'DE-CN-030'

VERSION = '2.0.0-deferred-shipping-observations'

import json

def grade(text,contract):
    try:
        body = text.strip()
        if body.startswith('```') and body.endswith('```'):
            body = body.split('\n',1)[1][:-3]
        answer = json.loads(body)
        if not isinstance(answer,dict):
            raise ValueError('expected object')
    except (ValueError,IndexError):
        return dict(sourceId=SID,sourceVersion=VERSION,state='answer_unparsed',formatWeight=0,
                    businessObserved=False,businessFull=None,businessScore=None,score=None)
    truth = contract['observed']
    cases = []
    for category,ids in GROUPS.items():
        weight = BUCKETS[category]/len(ids)
        for key in ids:
            wanted = truth[key]
            actual = answer.get(key)
            same_types = json.dumps(actual,sort_keys=True)==json.dumps(wanted,sort_keys=True)
            cases.append(dict(target=category,observation=key,weight=weight,passed=same_types,axis='business',
                              **({} if same_types else dict(actual=actual,expected=wanted))))
    score = round(sum(item['weight'] for item in cases if item['passed']),8)
    return dict(sourceId=SID,sourceVersion=VERSION,state='normal_scored',formatWeight=0,
                businessObserved=True,businessScore=score,businessFull=score==100,score=score,cases=cases)

def read(path):
    return json.loads(path.read_text('utf-8-sig'))

def save(path,data):
    with path.open('x',encoding='utf-8') as output:
        output.write(data if isinstance(data,str) else json.dumps(data,ensure_ascii=False,indent=2)+'\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text('utf-8-sig'), read(contract)))
