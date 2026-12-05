from itertools import combinations, product, permutations
from collections import Counter, defaultdict
from fractions import Fraction as F
from functools import cache
from pathlib import Path
import runpy, random, math
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def cycles():
    r=random.Random(440871);n=10
    edges=[sorted({(i+1)%n,*r.sample([j for j in range(n) if j!=i],4)}) for i in range(n)]
    weights=[[r.randrange(2,11) for _ in row] for row in edges]
    a=[dict(zip(row,z)) for row,z in zip(edges,weights)]
    @cache
    def complete(i,used):
        if i==n:return [()] 
        return [(j,)+q for j in a[i] if not used>>j&1 for q in complete(i+1,used|1<<j)]
    data=[]
    for z in complete(0,0):
        used=set();lengths=[];lab=0
        for i in range(n):
            if i in used:continue
            cur=i;cycle=[]
            while cur not in used:used.add(cur);cycle.append(cur);cur=z[cur]
            lengths.append(len(cycle))
            if 0 in cycle:lab=len(cycle)
        if len(lengths)!=3:continue
        mass=math.prod(a[i][j] for i,j in enumerate(z));data.append((z,lab,mass))
    mass=Counter()
    for z,k,m in data:mass[k]+=m
    rows=[]
    for i,j in combinations(range(n),2):
        bins=defaultdict(Counter)
        for z,k,m in data:bins[z[i],z[j]][k]+=m
        rows.append((sum(sum(c.values())-max(c.values()) for c in bins.values()),[i,j]))
    best=min(v for v,o in rows)
    task('cycle-posteriors','RM','条件置换中一个环的长度',f'十个点0至9。i 的像只能取表 {edges} 第i行中的一项，对应的正权分别为 {weights}。取一整个置换，权重为十个选中权的乘积。已知置换恰有三个环（不动点若存在也算）。K是含0的环长。填 total 为条件内置换总权，law 按K递增列 [K,总权]，只列可能值。预先选两个不同出发点读出它们各自的像，再在每个读数下猜最可能的K。填 loss 为最优两点方案下猜错的总权（未归一化），pairs 为全部最优点对，点号及点对清单均升序。',[p('total',sum(mass.values()),15),p('law',[[k,mass[k]] for k in sorted(mass)],30),p('loss',best,30),p('pairs',[ij for v,ij in rows if v==best],25)])

if __name__=="__main__":
    cycles()
