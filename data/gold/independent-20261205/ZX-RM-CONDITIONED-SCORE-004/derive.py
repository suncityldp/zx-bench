from itertools import permutations, combinations, product
from collections import defaultdict, Counter
from fractions import Fraction as F
from functools import cache
from pathlib import Path
import math, runpy, random
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def clockwork():
    n=17;r=random.Random(1176);values=[r.randrange(-4,8) for i in range(n)];fees=[2,5,3,4];f=lambda i,b:(2*i+3+b*(i%5+1))%n
    @cache
    def law(i,step,old,s):
        if step==9:return Counter({(i,s):1})
        c=Counter()
        for b in range(2):
            j=f(i,b);new=s+(values[j] if b!=old else -values[j]);w=fees[(i+b+step)%4]
            for k,m in law(j,step+1,b,new).items():c[k]+=w*m
        return c
    pool=[]
    for bits in product(range(2),repeat=9):
        i=3;s=0;old=2;path=[];m=1
        for k,b in enumerate(bits):
            m*=fees[(i+b+k)%4];i=f(i,b);s+=values[i] if b!=old else -values[i];path.append(i);old=b
        if i in (1,4,7,10,12,16):pool.append((path,s,m))
    ct=Counter()
    for path,s,m in pool:ct[s]+=m
    total=sum(ct.values());assert total==sum(m for (i,s),m in law(3,0,2,0).items() if i in (1,4,7,10,12,16))
    mm=min(ct,key=lambda s:(-ct[s],s));choices=[]
    for i,j in combinations(range(9),2):
        bins=defaultdict(Counter)
        for z,s,m in pool:bins[z[i],z[j]][s]+=m
        choices.append((sum(sum(c.values())-max(c.values()) for c in bins.values()),[i+1,j+1]))
    lo=min(x for x,z in choices)
    task('conditioned-score','RM','终态筛选后的切换收益',f'状态 i 初始3。第 k=0…8 步选 b=0或1，转到 j=(2i+3+b((i mod 5)+1)) mod 17。位置权表 {values}，若 b 与上步选项不同就加 j 的位置权，否则减它，第一步总是加。每步分支权取 {fees} 中下标 (i+b+k) mod 4 的值（i用转移前状态），整条路径权为乘积。只保留最终状态在 {{1,4,7,10,12,16}} 的路径。填 mass 为保留总权，mean 为总收益条件均值最简分数字符串，mode 为最高总权的收益值（并列取最小），modeMass 为它的权。事先定两步，只见那两步各自转移后状态，然后猜整条路径收益，填最优错判总权 loss 和全部最优步号对 probes（步号按1至9，内外升序）。',[p('mass',total,10),p('mean',str(F(sum(m*s for s,m in ct.items()),total)),20),p('mode',mm,10),p('modeMass',ct[mm],15),p('loss',lo,25),p('probes',[z for v,z in choices if v==lo],20)])

if __name__=="__main__":
    clockwork()
