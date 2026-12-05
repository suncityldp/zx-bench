ROWS=[9,10,8,9]
COLS=[9,8,10,9]
COMMON=[('00 11 22 33',12),('00 01 10 11',11),('03 12 21 30',6)]
STRIPS=['00 12 23 31','02 13 21 30']
REGIMES=[(9,6),(5,10)]
QUERIES=[
 ('C01','00 12 23 31','eq',7),
 ('C02','00 12 23 31','le',9),
 ('C03','02 13 21 30','ge',9),
 ('C04','00 12 23 31 02 13 21 30','eq',15),
 ('C05','00 12 23 31 02 13 21 30','ge',16),
 ('C06','00 02 11 33','le',12),
 ('C07','10 21 32','ge',7),
 ('C08','03 12 21 30 22','eq',9),
 ('C09','02 10 23 31','le',10),
 ('C10','01 03 12 22','ge',9),
 ('C11','11 22 23 31 33','eq',13),
 ('C12','00 03 30 33','le',8),
]
from itertools import product
from operator import eq, le, ge
import json
import sys

def cells(spec):
    return tuple((int(s[0]),int(s[1])) for s in spec.split())
def total(table,spec):
    return sum(table[r][c] for r,c in cells(spec))
patterns={n:tuple(row for row in product(range(6),repeat=4) if sum(row)==n) for n in set(ROWS)}
def all_tables(previous,remaining):
    r=len(previous)
    if r==3:
        if sum(remaining)==ROWS[3] and all(0<=x<=5 for x in remaining):
            yield (*previous,remaining)
        return
    for row in patterns[ROWS[r]]:
        balances=tuple(x-y for x,y in zip(remaining,row))
        if all(0<=v<=5*(3-r) for v in balances):
            yield from all_tables((*previous,row),balances)
matches=[]
for table in all_tables((),tuple(COLS)):
    if not all(total(table,zone)==measure for zone,measure in COMMON):
        continue
    readings=tuple(total(table,zone) for zone in STRIPS)
    if readings in REGIMES:
        matches.append(table)
assert len(matches)>10
predicates={'eq':eq,'le':le,'ge':ge}
decisions=[]
for name,zone,op,n in QUERIES:
    values=sorted({total(table,zone) for table in matches})
    tests=[predicates[op](v,n) for v in values]
    status='publish' if all(tests) else 'reject' if not any(tests) else 'hold'
    decisions.append({'id':name,'bounds':[values[0],values[-1]],'decision':status})
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
