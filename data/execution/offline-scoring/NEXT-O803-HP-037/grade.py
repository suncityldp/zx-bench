from pathlib import Path

SID = 'HP-037'

VERSION = '2.0.0-chronicle-joint-readings'

import json

def read_set(value):
    if not isinstance(value,list) or any(not isinstance(item,str) for item in value):
        return None
    return frozenset(value)

def admitted(numbers):
    return (len(numbers & {2,7})==1 and len(numbers & {3,4})<=1
            and (5 not in numbers or 9 in numbers) and len(numbers & {1,6,10})==1)

EVENTS = 'ZABCDEFGH'

def closure(rows, initial=None):
    count = len(EVENTS)
    path = ([[0 if i==j else float('inf') for j in range(count)] for i in range(count)]
            if initial is None else [row[:] for row in initial])
    for before,after,lower,upper in rows:
        i,j = EVENTS.index(before),EVENTS.index(after)
        path[i][j] = min(path[i][j],upper)
        path[j][i] = min(path[j][i],-lower)
    for k in range(count):
        dist = path[k]
        for source in path:
            to_k = source[k]
            for j,end in enumerate(dist):
                source[j] = min(source[j],to_k+end)
        if any(path[i][i]<0 for i in range(count)):
            return None
    return path

from itertools import combinations

from itertools import product

def supported(contract):
    base = closure(contract['fixed'])
    support = {}
    for ids in combinations(range(1,len(contract['cards'])+1),5):
        ids = frozenset(ids)
        if not admitted(ids):
            continue
        records = []
        for k,(before,after,lo,hi,shift) in enumerate(contract['cards'],1):
            delta = shift if k in ids else 0
            records.append((before,after,lo+delta,hi+delta))
        path = closure(records,base)
        if path is None:
            continue
        pairs = set()
        for bits in product((0,1),repeat=len(contract['claims'])):
            row = [(before,after,-float('inf'),hi) if b else (before,after,hi+1,float('inf'))
                   for (before,after,hi),b in zip(contract['claims'],bits)]
            if closure(row,path) is not None:
                pairs.add(''.join(map(str,bits)))
        support[frozenset(f'T{k:02d}' for k in ids)] = frozenset(pairs)
    return support

def grade(text, contract):
    try:
        body = text.strip()
        if body.startswith('```') and body.endswith('```'):
            body = body.split('\n',1)[1][:-3]
        answer = json.loads(body)
        if not isinstance(answer,dict):
            raise ValueError('Expected object')
    except (IndexError,ValueError):
        return dict(sourceId=SID,sourceVersion=VERSION,state='answer_unparsed',formatWeight=0,
                    businessObserved=False,businessFull=None,businessScore=None,score=None)
    truth = supported(contract)
    actual = {}
    rows = answer.get('readings')
    for row in rows if isinstance(rows,list) else []:
        if isinstance(row,dict) and (ids:= read_set(row.get('shifted'))) is not None:
            values = read_set(row.get('claims'))
            actual[ids] = values if ids not in actual or actual[ids]==values else None
    common = truth.keys() & actual.keys()
    union = truth.keys() | actual.keys()
    discrepancies = []
    for ids in sorted(common,key=sorted):
        values = actual[ids]
        if values!=truth[ids]:
            discrepancies.append(dict(shifted=sorted(ids),missing=sorted(truth[ids]-(values or set())),
                                      unsupported=sorted((values or set())-truth[ids])))
    overall = frozenset.union(*truth.values())
    submitted_overall = read_set(answer.get('overall'))
    cases = [
        dict(target='exact_coherent_transcription_sets',weight=40,passed=truth.keys()==actual.keys(),
             earned=40*len(common)/len(union),missing=[sorted(ids) for ids in sorted(truth.keys()-actual.keys(),key=sorted)],
             unsupported=[sorted(ids) for ids in sorted(actual.keys()-truth.keys(),key=sorted)]),
        dict(target='joint_chronologies_under_each_transcription',weight=45,
             passed=len(common)==len(truth) and not discrepancies,
             earned=45*(len(common)-len(discrepancies))/len(truth),discrepancies=discrepancies),
        dict(target='joint_editorial_publication_scope',weight=15,passed=submitted_overall==overall,
             earned=15*int(submitted_overall==overall),
             missing=sorted(overall-(submitted_overall or set())),
             unsupported=sorted((submitted_overall or set())-overall)),
    ]
    for case in cases:
        case['axis'] = 'business'
    score = round(sum(case['earned'] for case in cases),8)
    return dict(sourceId=SID,sourceVersion=VERSION,state='normal_scored',formatWeight=0,
                businessObserved=True,businessFull=score==100,businessScore=score,score=score,cases=cases)

def read(path):
    return json.loads(path.read_text('utf-8-sig'))

def save(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('x',encoding='utf-8') as output:
        output.write(data if isinstance(data,str) else json.dumps(data,ensure_ascii=False,indent=2)+'\n')

import sys

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    save(output, grade(answer.read_text('utf-8-sig'), read(contract)))
