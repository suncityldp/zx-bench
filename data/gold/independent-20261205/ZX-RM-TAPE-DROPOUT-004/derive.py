from itertools import combinations, permutations, product
import runpy, random, collections, math
from pathlib import Path
from functools import cache
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def encoder():
    # Count collisions after an unmarked dropout; design deterministic distinguishing probe.
    n=11;words=[tuple(x) for x in product(range(2),repeat=n) if sum(x)==5 and all(x[i:i+3]!=(1,1,1) for i in range(n-2))]
    def read(w,start):
        v=w[:start]+w[start+2:];return ''.join(map(str,v))
    dec=collections.defaultdict(set)
    for w in words:
        for k in range(n-1):dec[read(w,k)].add(w)
    def target(w):
        return (sum((i+1)*v for i,v in enumerate(w))%7, sum(x!=y for x,y in zip(w,w[1:]))%3)
    scans=[(a,b) for a,b in combinations(range(n+1),2) if 2<=b-a<=5]
    def bit(w,t):a,b=t;return sum(w[a:b])%2
    leaves=[list(v) for v in dec.values() if len(set(map(target,v)))>1]
    panels=[]
    for u,v in combinations(scans,2):
        if not(u[1]<=v[0] or v[1]<=u[0]):continue
        peak=0;total=0;unique=0
        for group in leaves:
            buckets=collections.defaultdict(set)
            for w in group:buckets[2*bit(w,u)+bit(w,v)].add(target(w))
            d=[len(t) for t in buckets.values()];peak=max(peak,max(d));total+=sum(k*(k-1)//2 for k in d);unique+=max(d)==1
        panels.append(((peak,total,-unique),[list(u),list(v)]))
    best=min(v for v,t in panels);opts=[t for v,t in panels if v==best]
    task('tape-dropout','RM','漏读片段的校验区间',f'一盘档案原有 {n} 位，恰有五个 1，没有连续三个 1。读出时必定删去连续两位，删去位置无记录。所需档案标志为 (原串中所有 1 的一基位置之和 mod 7,原串相邻位不同的次数 mod 3)。只研究单凭读出串不能确定标志的档案。可以在删除前预存两个互不相交的半开区间 [a,b) 的奇偶校验（区间下标从 0 开始，长度 2 至 5）。区间全批固定。按三项依次优化：所有 (读出串,两校验位) 桶中不同标志个数 d 的最大值最小、所有非空桶 d(d−1)/2 之和最小、得到两个校验后无论如何都能识别标志的原歧义读出串数最大。填 ambiguous（原歧义读出串数）、objective（前两项及第三项的正值）、count（最优区间对数）、panel（任一最优区间对，按起点排列）。',[p('ambiguous',len(leaves),15,False),p('objective',[best[0],best[1],-best[2]],35),p('count',len(opts),15,False),('panel',opts,35,True)])

if __name__=="__main__":
    encoder()
