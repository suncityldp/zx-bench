from itertools import product, combinations
from collections import Counter, defaultdict
from pathlib import Path
from fractions import Fraction as F
import math, runpy, random
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def storage():
    r=random.Random(91563);n=13;dates=[r.randrange(10) for i in range(n)];amount=[r.randrange(2,18) for i in range(n)];kind=[r.randrange(4) for i in range(n)];w=[r.randrange(1,7) for i in range(n)]
    cand=[sorted(r.sample(range(3),r.choice([2,3]))) for i in range(n)];target=[4,4,5]
    pool=[]
    for z in product(*cand):
        if any(z.count(k)!=target[k] for k in range(3)):continue
        signatures=[sum((dates[i]+1)*(kind[i]+1) for i in range(n) if z[i]==k)%5 for k in (0,1)]
        if signatures not in ([2,1],[2,3],[4,1]):continue
        tot=[0]*3
        for k in range(3):
            rec=sorted((dates[i],i) for i in range(n) if z[i]==k);prev=None
            for t,i in rec:
                tot[k]+=amount[i]+(3 if prev is not None and prev!=kind[i] else 0);prev=kind[i]
        mass=math.prod(w[i] if z[i]==0 else (1+kind[i] if z[i]==2 else 1) for i in range(n));pool.append((z,tot,mass))
    assert len(pool)>100
    total=sum(m for z,v,m in pool);out=[]
    for k in range(3):
        c=Counter()
        for z,v,m in pool:c[v[k]]+=m
        out.append([min(c),min(x for x in c if sum(n for v,n in c.items() if v<=x)*2>=total),max(c)])
    rows=[]
    for ij in combinations(range(n),2):
        bins=defaultdict(Counter)
        for z,v,m in pool:bins[z[ij[0]],z[ij[1]]][min(range(3),key=lambda k:(-v[k],k))]+=m
        rows.append((sum(sum(c.values())-max(c.values()) for c in bins.values()),ij))
    lo=min(v for v,z in rows);mode=Counter()
    for z,v,m in pool:mode[tuple(v)]+=m
    top=min(mode,key=lambda v:(-mode[v],v))
    task('archive-room-cost','DE','三个库室的调卷费用',f'13条调卷行，从0编号，所属日 {dates}、基础费 {amount}、卷类 {kind}、可选库室号 {cand}。三个库室分别处理4、4、5行。0号和1号各自计算所归行 Σ(日+1)(卷类+1) mod 5，两数对是 (2,1)、(2,3)、(4,1) 之一。每库按日升序、同日按行号升序处理，费用为基础费之和，每次与同库上一行卷类不同加3，首行免加。行归0号给权 {w} 对应项，归2号给权 卷类+1，归1号给权1，整表权为乘积。填 quantiles 按库列 [最低费,加权下中位费,最高费]（累计权重首次至少一半）；modal 为权重最高的三库费用向量（并列字典序最小）；share 为它的概率最简分数字符串。明确复查两条记录所属的库后，猜谁总费用最高，同额取库号小者。填最优方案的误猜总权 errors、全部最优行号对 pairs（内外升序）。',[p('quantiles',out,25),p('modal',list(top),20),p('share',str(F(mode[top],total)),15),p('errors',lo,25),p('pairs',[list(z) for v,z in rows if v==lo],15)])

if __name__=="__main__":
    storage()
