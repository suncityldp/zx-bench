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

def freight():
    r=random.Random(25519);n=17
    mass=[r.randrange(2,12) for i in range(n)];fees=[r.randrange(4,20) for i in range(n)];aisle=[r.randrange(4) for i in range(n)];prior=[r.randrange(1,6) for i in range(n)]
    valid=[];T=49
    for z in combinations(range(n),8):
        if abs(sum(mass[i] for i in z)-T)>3 or sum(aisle[i]==2 for i in z)!=2:continue
        m=math.prod(prior[i] for i in z);v=sum(fees[i] for i in z);valid.append((set(z),m,v))
    assert len(valid)>200
    tot=sum(m for z,m,v in valid);f=[sum(m for z,m,v in valid if i in z) for i in range(n)]
    ranked=sorted(range(n),key=lambda i:(-f[i],i));ct=Counter()
    for z,m,v in valid:ct[v]+=m
    def quantile(num,den):
        t=0
        for v,k in sorted(ct.items()):
            t+=k
            if t*den>=tot*num:return v
    median=quantile(1,2);rows=[]
    for ij in combinations(range(n),3):
        bins=defaultdict(lambda:[0,0])
        for z,m,v in valid:bins[tuple(i in z for i in ij)][v>median]+=m
        rows.append((sum(min(a) for a in bins.values()),ij))
    lo=min(x for x,ij in rows)
    task('freight-dispute','DE','有争议的八份托运回单',f'17份回单按0起编号，整件重量 {mass}、运费 {fees}、货道号 {aisle}。争议车次恰装8件，车载磅秤仅能确认总重在46至52之间（含），另有签单确认货道2恰有2件。复核员按回单权数 {prior} 处理：一个可行归属表的权重是车上8件对应权数的乘积。按此规则交付：roads 给上车边际权重最大的4张回单号（按权重降序，平局号小优先），shares 为这四张各自上车概率的最简分数字符串；interval 为车上运费总额的25%、50%、75%加权分位（累计权重首次达到相应比例）。补查恰3张回单可各自获知是否在车上，再预测车上运费是否严格超过先前中位数，按每个读数分别选较可能结论。填 risk 为最优补查的误判概率最简分数字符串，checks 为全部最优三张方案，方案内外均升序。',[p('roads',ranked[:4],15),p('shares',[str(F(f[i],tot)) for i in ranked[:4]],20),p('interval',[quantile(1,4),median,quantile(3,4)],20),p('risk',str(F(lo,tot)),25),p('checks',[list(ij) for x,ij in rows if x==lo],20)])

if __name__=="__main__":
    freight()
