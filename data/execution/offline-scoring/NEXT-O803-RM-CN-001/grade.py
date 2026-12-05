from pathlib import Path

EXTRA = ((9,0,8,12),(12,6,0,14),(0,14,17,5),(9,0,9,6),
         (14,9,0,6),(8,14,0,5),(0,17,9,14),(17,0,5,15))

WORLD_COUNT = len(EXTRA)*3

import re

def number(raw):
    if type(raw) in (int,float):
        return raw
    if isinstance(raw,str) and re.fullmatch(r'\s*[+-]?[0-9]+(?:\.0+)?\s*',raw):
        return int(raw.split('.')[0].strip())
    return None

import json

def parse(raw):
    try:
        return json.loads(raw)
    except ValueError:
        blocks = re.findall(r'^\x60\x60\x60(?:json)?[^\S\n]*\n([\s\S]*?)\n\x60\x60\x60[ \t]*$',raw,re.M|re.I)
        if len(blocks)==1:
            try:
                return json.loads(blocks[0])
            except ValueError:
                return None
        return None

CHANNELS = ('A','B','C','D')

CHECKS = (
    (0,3,'00100101'),(1,3,'10001111'),(2,3,'11100000'),(0,1,'10011111'),
    (1,1,'10101011'),(2,4,'00010101'),(0,1,'00000110'),(1,2,'00000101'),
    (2,3,'11010110'),(0,1,'11011000'),(1,2,'10101101'),
)

MASKS = tuple(sum((int(bits[state]) ^ bool(pool and pool==mode)) << (state*3+mode)
                  for state in range(len(EXTRA)) for mode in range(3))
              for pool,_,bits in CHECKS)

NAMES = tuple(f'Q{i:02}' for i in range(1,len(CHECKS)+1))

def play(node,world,seen,cost):
    if not isinstance(node,dict):
        return None
    if set(node)=={'buy'} and node['buy'] in CHANNELS:
        i=world//3
        j=CHANNELS.index(node['buy'])
        return cost+EXTRA[i][j]-min(EXTRA[i])
    name=node.get('ask')
    if not isinstance(name,str) or name not in NAMES or name in seen:
        return None
    i=NAMES.index(name)
    key='one' if MASKS[i]&(1<<world) else 'zero'
    return play(node.get(key),world,seen|{name},cost+CHECKS[i][1])

def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

def save(path,value):
    with path.open('x',encoding='utf8') as stream:
        json.dump(value,stream,ensure_ascii=False,indent=2)
        stream.write('\n')

def grade(contract_path,answer_path,output):
    contract=read(contract_path)
    answer=parse(answer_path.read_text(encoding='utf-8-sig').strip())
    observed=isinstance(answer,dict)
    cases=[]
    if observed:
        costs=[play(answer.get('policy'),world,set(),0) for world in range(WORLD_COUNT)]
        legal=all(c is not None for c in costs)
        actual=max(costs) if legal else None
        checks=(
            ('original_cart_price',10,number(answer.get('originalPayment'))==737,answer.get('originalPayment')),
            ('legal_nonanticipating_checkout_policy',20,legal,[(int(i/3)+1,i%3) for i,c in enumerate(costs) if c is None]),
            ('actual_policy_minimizes_maximum_regret',60,legal and actual==contract['expected']['maxRegret'],actual),
            ('reported_policy_maximum_matches',10,legal and number(answer.get('maxRegret'))==actual,answer.get('maxRegret')),
        )
        cases=[dict(target=key,axis='business',weight=weight,passed=passed,actual=value)
               for key,weight,passed,value in checks]
    score=sum(case['weight'] for case in cases if case['passed']) if observed else None
    save(output,dict(sourceId=contract['sourceId'],sourceVersion=contract['sourceVersion'],
                     state='normal_scored' if observed else 'unresolved_checkout_policy',parseSucceeded=observed,
                     businessObserved=observed,businessFull=score==100 if observed else None,
                     businessScore=score,score=score,cases=cases))

import sys

if __name__ == '__main__':
    grade(*map(Path, sys.argv[1:]))
