from itertools import product, permutations, combinations
from fractions import Fraction as F
from collections import Counter, defaultdict
from functools import cache
import runpy, random, math
from pathlib import Path
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def stretch():
    # Count exact-volume convex lattice slices with congruences; price a released inequality.
    @cache
    def score(t,released=False):
        hist=Counter()
        for a in range(3*t+1):
            for b in range(2*t+1):
                for c in range(min(4*t-a,3*t-b)+1):
                    if (a+2*b-c)%4 or ((a+b+c)%3)==1:continue
                    lo=max(0,a-b,c-t);hi=min(4*t-a-c,3*t-b) if not released else 3*t-b
                    if hi<lo:continue
                    for d in range(lo,hi+1):
                        if (b+d)%3==2:continue
                        hist[2*a-b+c-2*d]+=1
        return hist
    h=score(8);expanded=score(8,True);counts=[sum(score(t).values()) for t in range(1,9)]
    # Conditional value of 2a-b+c-2d including multiplicity; standard lower quantiles, not interpolated.
    def quant(h):
        n=sum(h.values());out=[]
        for x,y in ((1,5),(1,2),(4,5)):
            c=0
            for value,amt in sorted(h.items()):
                c+=amt
                if c*y>=n*x:out.append(value);break
        return out
    diff=expanded-h;mode=max(diff.values());modes=sorted(k for k,v in diff.items() if v==mode)
    task('lattice-change','RM','格点配额规则的修订影响','四种配额 (a,b,c,d) 都是非负整数。规模为 t 时，a≤3t、b≤2t、a+c≤4t、b+c≤3t；d≥a−b、d≥c−t、d≤4t−a−c、d≤3t−b。此外 a+2b−c 必须被 4 整除，a+b+c mod 3 不能为 1，b+d mod 3 不能为 2。每个可行四元组权重相同，收益 U=2a−b+c−2d。填 totals（t 从 1 到 8 的可行四元组数）。在 t=8 时拟删去且仅删去 d≤4t−a−c，给原规则和新规则下 U 的 [20%,50%,80%] 分位数组 before 和 after；分位数定义为累计比例第一次达到目标的最小整数。只看新增的可行四元组，填 added（其总数）、modes（U 的全部众数升序）、frequency（其中一个众数的出现次数）。',[p('totals',counts,20),p('before',quant(h),15),p('after',quant(expanded),15),p('added',sum(diff.values()),10),p('modes',modes,20),p('frequency',mode,20)])

if __name__=="__main__":
    stretch()
