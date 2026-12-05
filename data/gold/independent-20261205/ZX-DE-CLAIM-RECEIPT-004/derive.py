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

def checksum():
    r=random.Random(83913);n=15;claims=[(r.randrange(3),r.randrange(3),r.randrange(4,25)) for i in range(n)]
    plan=sorted(r.sample(range(n),7));weights=[r.randint(1,5) for i in range(n)];sample=[sorted(r.sample(range(n),r.randrange(4,9))) for k in range(6)];obs=[sum(i in s for i in plan)%3 for s in sample];obs[2]=(obs[2]+1)%3
    pool=[]
    for s in combinations(range(n),7):
        if sum(sum(i in z for i in s)%3!=v for z,v in zip(sample,obs))>2:continue
        val=[0]*3;paid=[set() for i in range(3)]
        for i in s:
            dept,cat,amt=claims[i];val[dept]+=amt+(cat+1 if cat not in paid[dept] else 0);paid[dept].add(cat)
        pool.append((s,tuple(val),math.prod(weights[i] for i in s)))
    ct=Counter()
    for s,v,k in pool:ct[v]+=k
    md=min(ct,key=lambda v:(-ct[v],v));wt=sum(ct.values());bp=[]
    for j in range(n):bp.append(sum(m for s,v,m in pool if j in s and v[claims[j][0]]==max(v)))
    hi=sorted(range(n),key=lambda j:(-bp[j],j))[:4];ranks=Counter()
    for s,v,k in pool:ranks[tuple(sorted(range(3),key=lambda i:(-v[i],i)))]+=k
    options=[]
    for i,j in combinations(range(n),2):
        bins=defaultdict(Counter)
        for s,v,k in pool:bins[i in s,j in s][tuple(sorted(range(3),key=lambda u:(-v[u],u)))]+=k
        options.append((sum(sum(c.values())-max(c.values()) for c in bins.values()),[i,j]))
    best=min(x for x,z in options)
    task('claim-receipt','DE','残损批次的费用归属表',f'十五张申请按0起编号，每张为(部门,费用类别,金额) {claims}。某批包含七张。六份抽核清单 {sample} 各自只记该清单入批张数 mod 3，实际留存读数 {obs}，其中至多两处有误。可行批次权重等于其中每张申请对应权 {weights} 的乘积。按单号顺序结算，部门累加各自金额；本批内某部门第一次出现类别c时，该部门另加 c+1。填 mode 为按总权最常见的三部门总额，share 为其概率；top 列四张申请，其“该申请入批且其部门结算总额并列或单独最高”的权重最大，按权降序同权按号升序，masses 列这四个事件各自总权。给两张申请做批次归属补查，再猜三部门结算总额的完整降序排名，同额部门号小的排先。填最少错误总权 errors 和全部最优两张申请 checks（各层升序）。分数用最简分数字符串。',[p('mode',list(md),15),p('share',str(F(ct[md],wt)),15),p('top',hi,15),p('masses',[bp[j] for j in hi],20),p('errors',best,20),p('checks',[s for v,s in options if v==best],15)])

if __name__=="__main__":
    checksum()
