from itertools import permutations
import json,sys
CONTROLS=[[4,9,14,17],[3,8,12,18]]
CHANGE=[[15,12,21,13],[19,11,17,22]]
ALLOWED=[[[0,1,2],[1,2,3],[0,2,3],[0,1,3]],[[0,1,3],[0,1,2],[0,2,3],[1,2,3]]]
valid=[[p for p in permutations(range(4)) if all(x in allowed[i] for i,x in enumerate(p))] for allowed in ALLOWED]
def archive(independent):
    return [(p,q) for p in valid[0] for q in valid[1] if independent or
            (sum(x==y for x,y in zip(p,q))==2 and (p[0]==q[2])!=(p[1]==q[0]))]
def value(books,positive,negative):
    def effect(cell):
        a,b=cell
        return CHANGE[a][b]-CONTROLS[a][books[a][b]]
    return sum(map(effect,positive))-sum(map(effect,negative))

CASES=[[[[0,0],[0,1]],[[0,2],[1,0]],-30,5],[[[0,0],[0,1]],[[0,2],[1,1]],-5,7],[[[0,0],[0,1]],[[0,3],[1,0]],-9,-7],[[[0,1],[0,2]],[[1,0],[1,2]],0,10],[[[0,1],[0,3]],[[0,2],[1,0]],-5,5],[[[1,0],[1,3]],[[1,1],[1,2]],0,20],[[[0,3],[1,3]],[[1,1],[1,2]],-15,10],[[[0,3],[1,2]],[[1,1],[1,3]],-10,12]]
worlds=archive(False)
rows=[]
for i,(positive,negative,lo,hi) in enumerate(CASES,1):
    effect={value(m,positive,negative) for m in worlds}
    fits={x for x in effect if lo<=x<=hi}
    decision='publish' if fits==effect else ('hold' if fits else 'reject')
    rows.append(dict(id=str(i),effectRange=[min(effect),max(effect)],decision=decision))
print(json.dumps(dict(python=sys.version.split()[0],decisions=rows,archiveCount=len(worlds))))