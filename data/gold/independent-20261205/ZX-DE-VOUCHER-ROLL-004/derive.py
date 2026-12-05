from pathlib import Path
from itertools import combinations, product, permutations
from collections import defaultdict, Counter
from fractions import Fraction as F
from functools import cache
import runpy, random, math
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def stamps():
    r=random.Random(29176);n=15;series=[r.randrange(4) for i in range(n)];units=[r.randrange(2,9) for i in range(n)];rate=[r.randrange(2,7) for i in range(n)]
    bits=[0,1,0,1,1,0,0,1,0,0,1,1,0,1,0];groups=[sorted(r.sample(range(n),6)) for i in range(5)];read=[sum(bits[i]*units[i] for i in s)%7 for s in groups];read[2]=(read[2]+3)%7
    world=[]
    for z in combinations(range(n),7):
        cnt=sum(sum(units[i] for i in s if i in z)%7!=v for s,v in zip(groups,read))
        if cnt>2:continue
        last={};val=[0]*4
        for i in z:
            g=series[i];val[g]+=units[i]*rate[i]+(min(6,i-last[g]) if g in last else 0);last[g]=i
        weights=(3**(2-cnt))*math.prod(1+rate[i]%3 for i in z);world.append((set(z),tuple(val),weights))
    assert len(world)>30;W=sum(m for z,v,m in world);c=Counter()
    for z,v,m in world:c[v]+=m
    mode=min(c,key=lambda v:(-c[v],v));picks=[str(F(sum(m for s,v,m in world if i in s),W)) for i in range(n)]
    def tag(v):
        return tuple(i for i,x in enumerate(v) if x==max(v))
    checks=[]
    for q in combinations(range(n),3):
        bins=defaultdict(Counter)
        for s,v,m in world:bins[tuple(i in s for i in q)][tag(v)]+=m
        checks.append((sum(sum(b.values())-max(b.values()) for b in bins.values()),q))
    lo=min(x for x,q in checks)
    task('voucher-roll','DE','签章校验残缺的费用底册',f'15条凭据从0起编号，类别 {series}、单位数 {units}、费率 {rate}。某批选恰七条；五组登记号 {groups} 的校验是各自组内入批单位数之和 mod 7。收据给 {read}，至多两组读错。若某归属错了e组，该归属证据权为 3^(2−e) 乘上七条各自 (1+费率 mod 3) 的乘积。每类别按号计费，行价为单位数×费率；若之前有同类入批行，从第二条起另加与上一条同类入批行的号差（上限6）。交付每行入批概率 inclusion（最简分数字符串）；联合类别金额向量 mode（总权最高，并列取字典序最小），share 为它的概率。补查三个单号各自是否入批，再猜金额最高的全部类别作为集合（并列者均须猜中）。填最小错猜总权 errors 和所有最优三单 checks，内外升序。',[p('inclusion',picks,25),p('mode',list(mode),20),p('share',str(F(c[mode],W)),15),p('errors',lo,25),p('checks',[list(q) for x,q in checks if x==lo],15)])

if __name__=="__main__":
    stamps()
