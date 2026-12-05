from itertools import combinations
import json,sys
DEMAND=[4,5,4,6,4]
# day in chart 0, day in chart 1, quantity, purchase price
OFFERS=[[1,1,4,7],[1,2,6,8],[2,1,5,9],[2,2,3,4],[3,3,5,7],
        [3,4,6,8],[4,3,7,10],[4,5,6,8],[5,4,6,9]]
sets=[[i for i in range(len(OFFERS)) if mask>>i&1] for mask in range(1<<len(OFFERS))]

def fee(chosen,chart,case):
    start,capacity,closing,dock0,dock1=case
    dock=[dock0,dock1][chart]
    n=start
    charge=sum(OFFERS[i][3] for i in chosen)
    for day,need in enumerate(DEMAND,1):
        got=[OFFERS[i][2] for i in chosen if OFFERS[i][chart]==day]
        if got:charge+=dock
        n+=sum(got)+(3 if day==3 else 0)
        if n>capacity or n<need:return None
        n-=need
    return charge if n>=closing else None

def opt(case,separate=False):
    coupled=[]
    independent=[[],[]]
    for arrangement in sets:
        x,y=(fee(arrangement,j,case) for j in range(2))
        if x is not None:independent[0].append(x)
        if y is not None:independent[1].append(y)
        if x is not None and y is not None:coupled.append(max(x,y))
    if separate:
        return None if not all(independent) else max(map(min,independent))
    return min(coupled,default=None)

CASES=[[6,9,4,0,1,30],[5,9,4,0,1,31],[5,11,6,1,1,33],[5,11,4,0,2,35],[7,9,4,0,2,30],[5,9,5,0,1,50]]
rows=[]
for n,(*case,budget) in enumerate(CASES,1):
    cost=opt(case)
    rows.append(dict(id=str(n),cost=cost,approve=cost is not None and cost<=budget))
print(json.dumps(dict(python=sys.version.split()[0],decisions=rows)))
