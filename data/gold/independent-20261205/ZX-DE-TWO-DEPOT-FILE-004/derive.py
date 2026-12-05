from pathlib import Path
from itertools import combinations, product, permutations
from functools import cache
from collections import Counter, defaultdict
from fractions import Fraction as F
import random, math, runpy
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def shuttle():
    # Two indistinguishable vehicle logs were interleaved; match journeys and claims in one shared history.
    rng=random.Random(99127);N=16;dep=[0,2,3,4,6,6,7,8,10,12,12,13,15,15,17,19]
    src=[rng.randrange(4) for _ in dep];dst=[(a+rng.randrange(1,4))%4 for a in src];fees=[rng.randrange(1,12) for _ in dep]
    # GPS partially recorded deadheading expense, but not each assignment. Trucks start and finish in physically different depots.
    dist=[[0,2,4,1],[3,0,1,2],[2,3,0,3],[1,3,2,0]];moves=[0,1,3,5,8,13]
    rows=[]
    for mask in range(1<<N):
        if mask.bit_count()!=8:continue
        a=[i for i in range(N) if mask>>i&1];bb=[i for i in range(N) if not mask>>i&1]
        def drive(st,en,ids):
            return dist[st][src[ids[0]]]+sum(dist[dst[j]][src[k]] for j,k in zip(ids,ids[1:]))+dist[dst[ids[-1]]][en]
        h=drive(0,2,a);k=drive(1,3,bb);ds=(h+k,abs(h-k),sum(fees[i] for i in a)%7)
        rows.append((mask,h,k,ds))
    pick=rows[len(rows)*3//7];S,D,Z=pick[3];live=[row for row in rows if abs(row[3][0]-S)<=3 and abs(row[3][1]-D)<=3 and row[3][2]==Z]
    def target(row):m,h,k,ds=row;return h+sum(fees[i] for i in range(N) if m>>i&1),k+sum(fees[i] for i in range(N) if not m>>i&1)
    bounds=[[min(target(row)[k] for row in live),max(target(row)[k] for row in live)] for k in (0,1)]
    profile=[sum(1 for m,*_ in live if m>>i&1) for i in range(N)]
    exp=lambda row: (target(row)[0]>target(row)[1])-(target(row)[0]<target(row)[1])
    risk=[]
    for ij in combinations(range(N),3):
        g=defaultdict(Counter)
        for row in live:g[tuple(row[0]>>i&1 for i in ij)][exp(row)]+=1
        risk.append((sum(sum(v.values())-max(v.values()) for v in g.values()),list(ij)))
    best=min(v for v,t in risk);opts=[t for v,t in risk if v==best]
    task('two-depot-file','DE','双车单据归属和复核',f'两车 A、B 的16张趟单按时间顺序记录。各单起点站 {src}、终点站 {dst}、装货行程费用 {fees}。站号 0–3，空驶费（起点行、终点列）为 {dist}。A 从 0 站出发回 2 站，B 从 1 站出发回 3 站，各领恰好八单。各车必须按单序走，除自身首单前、相邻所领单之间及末单后为接驳而空驶外，无其他路段。存档报表确认：两车空驶费总和在 {S}±3，二者空驶费之差绝对值在 {D}±3；A 的装货行程费用和 mod 7 为 {Z}。每个可行归属等可能。填 fields（按单号列出该单归 A 的可行归属数）、bounds（A、B 各自包含装货行程和空驶的总费用可实现区间）。审核员可补查固定三单分别属于谁，再猜 A 的总费用比 B 大、相等或小。填 errors（最优补查与最优猜测下仍猜错的可行归属数）和 checks（全部最优的 0 起三单号组合，内外均升序）。',[p('fields',profile,25),p('bounds',bounds,20),p('errors',best,25),p('checks',opts,30)])

if __name__=="__main__":
    shuttle()
