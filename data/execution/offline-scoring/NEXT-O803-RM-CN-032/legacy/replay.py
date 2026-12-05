DOM=[[[1,-1],[2,-2],[4,5]],[[1,-1],[3,-3],[4,5]],[[2,-2],[3,-3],[4,5]],[[1,-1],[2,-2],[4]],[[2,-2],[3,-3],[4,5]],[[1,-1],[3,-3],[5]]]
EDGES=[[0,3],[0,15],[1,6],[1,10],[3,9],[4,7],[4,16],[6,12],[7,13],[9,15],[10,12],[13,16]]
CASES=[[4],[-4],[4,-5],[-4,5],[1,-3],[-2,-4],[2,-3,-5],[-1,-2,-4,-5]]
import itertools,json,sys
domains=sum(DOM,[])
edges={tuple(t) for t in EDGES}
pairs=[(i,j) for i in range(18) for j in range(i+1,18) if i//3!=j//3 and set(domains[i])&{-q for q in domains[j]}]
pool=[]
for a in itertools.product(*domains):
    if any((a[i]==-a[j])!=((i,j) in edges) for i,j in pairs):continue
    if sum(a[k]==4 for k in range(2,18,3)) not in {2,4}:continue
    if (a[2]==a[8])==(a[5]==a[14]):continue
    pool.append(a)
universe=list(itertools.product([False,True],repeat=5))
def holds(bits,l):
    return bits[abs(l)-1]==(l>0)
sat=[]
for a in pool:
    sat.append({bits for bits in universe if all(any(holds(bits,l) for l in a[k:k+3]) for k in range(0,18,3))})
rows=[]
for index,q in enumerate(CASES,1):
    permitted={bits for bits in universe if all(holds(bits,l) for l in q)}
    worlds=[s&permitted for s in sat]
    lo,hi=min(map(len,worlds)),max(map(len,worlds))
    shared=len(set.intersection(*worlds))
    rows.append(dict(id=str(index),feasibleRange=[lo,hi],safeCount=shared))
print(json.dumps(dict(python=sys.version.split()[0],decisions=rows,archiveCount=len(pool))))
