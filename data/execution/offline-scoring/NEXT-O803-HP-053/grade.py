from pathlib import Path

INSTITUTIONS={'12日G席机构':'北湾事务署','23日G席机构':'北湾议事会'}

SOURCE='HP-053'

SLUG='assembly-audit-policy'

VERSION=f'2.0.0-{SLUG}'

def decision(votes):
    yes,no=votes.count('Y'),votes.count('N')
    return yes,no,'生效' if yes+no>=4 and yes>no else '未生效'

LOOKUPS=dict(Q1=('G',8),Q2=('B',2),Q3=('C',9),Q4=('D',8),Q5=('E',3),Q6=('F',6),
             Q7=('GB',9),Q8=('GD',9),Q9=('BF',10))

SEATS='GBCDEF'

def receive(world,pattern):
    return ''.join(world[SEATS.index(seat)] for seat in pattern)

def execute(tree,world):
    cost=0
    while isinstance(tree,dict):
        name=tree.get('read')
        branches=tree.get('branches')
        if not isinstance(name,str) or name not in LOOKUPS or not isinstance(branches,dict):
            return None
        seats,fee=LOOKUPS[name]
        cost+=fee
        tree=branches.get(receive(world,seats))
    return cost if tree==decision(world)[2] else None

import json

def result_set(value):
    if not isinstance(value,list):
        return None
    if not all(isinstance(row,list) and len(row)==3 and type(row[0]) is int and
               type(row[1]) is int and row[2] in ('生效','未生效') for row in value):
        return None
    return sorted({tuple(row) for row in value})

def grade(text,contract):
    raw=text.strip()
    fence='\x60'*3
    if raw.startswith(fence) and raw.endswith(fence) and '\n' in raw:
        raw=raw.split('\n',1)[1][:-3]
    try:
        answer=json.loads(raw)
    except json.JSONDecodeError:
        answer=None
    base=dict(sourceId=SOURCE,sourceVersion=VERSION,formatWeight=0)
    keys=set(INSTITUTIONS)|{'L1','L2','L3','L1方案','L2方案'}
    if not isinstance(answer,dict) or not set(answer).intersection(keys):
        return dict(base,state='carrier_unknown',businessObserved=False,businessScore=None,businessFull=None)
    cases=[]
    def check(target,weight,passed,actual,expected):
        cases.append(dict(target=target,weight=weight,passed=passed,axis='business',
                          actual=actual,expected=expected,earned=weight if passed else 0))
    for key,val in INSTITUTIONS.items():
        check(key,10,answer.get(key)==val,answer.get(key),val)
    for version,w in contract['worlds'].items():
        expected=sorted({decision(world) for world in w})
        actual=result_set(answer.get(version))
        check(version,10,actual==expected,actual,expected)
    for version,budget in contract['optima'].items():
        bill={world:execute(answer.get(version+'方案'),world) for world in contract['worlds'][version]}
        valid=all(cost is not None for cost in bill.values())
        worst=max(bill.values()) if valid else None
        check(version+'_all_outcomes_decided',15,valid,bill,'No undecided or incorrect outcome')
        check(version+'_minimax_archive_fee',10,worst==budget,worst,budget)
    score=sum(case['earned'] for case in cases)
    return dict(base,state='normal_scored',businessObserved=True,businessScore=score,score=score,
                businessFull=score==100,cases=cases)

def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))

import sys

def write(path,value):
    with Path(path).open('x',encoding='utf-8',newline='\n') as output:
        output.write(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)+'\n')

if __name__ == '__main__':
    contract, answer, output = map(Path, sys.argv[1:])
    write(output, grade(answer.read_text(encoding='utf-8-sig'), read(contract)))
