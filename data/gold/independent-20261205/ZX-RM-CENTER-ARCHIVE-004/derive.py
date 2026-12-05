from pathlib import Path
from itertools import combinations, product
from collections import Counter, defaultdict
from functools import cache
from fractions import Fraction as F
import runpy, random, math
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def trees():
    n=7;r=random.Random(52812);edges=list(combinations(range(n),2));r.shuffle(edges);edges=sorted(edges[:15]);wt=[r.randrange(1,9) for _ in edges];rows=[]
    for ix in combinations(range(len(edges)),n-1):
        adj=[[] for _ in range(n)]
        for k in ix:
            i,j=edges[k];adj[i].append(j);adj[j].append(i)
        def distances(t):
            d={t:0};q=[t]
            for i in q:
                for j in adj[i]:
                    if j not in d:d[j]=d[i]+1;q.append(j)
            return d
        ds=distances(0)
        if len(ds)!=n or ds[5]%2!=0:continue
        ecc=[max(distances(i).values()) for i in range(n)];lab=tuple(i for i in range(n) if ecc[i]==min(ecc));rows.append((set(ix),math.prod(wt[i] for i in ix),lab))
    C=Counter()
    for s,m,l in rows:C[l]+=m
    mass=sum(C.values());ranges=[sum(m for l,m in C.items() if i in l) for i in range(n)]
    options=[]
    for a,b in combinations(range(len(edges)),2):
        bins=defaultdict(Counter)
        for s,m,l in rows:bins[(a in s,b in s)][l]+=m
        options.append((sum(sum(c.values())-max(c.values()) for c in bins.values()),[a,b]))
    best=min(v for v,_ in options);mode=min(C,key=lambda l:(-C[l],l))
    task('center-archive','RM','部分可见的树心',f'七点无向图的边（按列出顺序从0编号）{edges}，边权依次 {wt}。每棵生成树出现的相对权是其边权乘积，树上距离均按边数。只保留点0到点5距离为偶数的树。树心是离所有点的最大距离最小的点所组成的集合。填 mass 为保留总权；marginals 按点号填其属于树心的概率最简分数字符串；mode 为权重最高的树心集合（并列按排序后点号序列的字典序）；预先选两条边获知是否入树，再猜整个树心集合，填最少错判总权 loss 及全部最优边号对 pairs（各层升序）。',[p('mass',mass,15),p('marginals',[str(F(v,mass)) for v in ranges],30),p('mode',list(mode),10),p('loss',best,25),p('pairs',[pair for v,pair in options if v==best],20)])

if __name__=="__main__":
    trees()
