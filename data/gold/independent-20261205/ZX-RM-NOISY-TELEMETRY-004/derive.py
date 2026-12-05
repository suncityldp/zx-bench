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

def droplets():
    # A Bayesian deconvolution model with correlated labels and asymmetric dropout.
    days=9;records='10?01?100';initial=[(0,0,0,F(1,2)),(1,1,0,F(1,2))]
    weights={(0,0):(3,1,2),(0,1):(1,2,1),(1,0):(2,3,1),(1,1):(1,1,3)}
    # path choice 0 stay, 1 flip first state, 2 flip second; observation is post-state.
    worlds=[]
    for u,v,h,prior in initial:
        def walk(x,y,k,flips,hit,wt,mask):
            if k==len(records):
                worlds.append((flips,hit,wt,mask));return
            row=weights[x,y]
            for m,z in enumerate(row):
                a,b=x^(m==1),y^(m==2);bit=a^((k+1)%2 and b)
                prob=F(z,sum(row))
                if records[k]!='?':prob*=F(4,5) if int(records[k])==bit else F(1,5)
                walk(a,b,k+1,flips+(m==1),hit or (k+1 if a==1 and b==0 else 0),wt*prob,mask|(a<<k))
        walk(u,v,0,0,0,prior,0)
    norm=sum(w for f,t,w,m in worlds);dist=Counter();MH=Counter()
    for f,t,w,m in worlds:dist[f]+=w;MH[t]+=w
    bestf=[k for k,v in dist.items() if v==max(dist.values())];bestt=[k for k,v in MH.items() if v==max(MH.values())]
    # collapse weights by (target,signal mask) when scoring prospective observations
    mass=Counter()
    for f,h,w,m in worlds:mass[f%3,m]+=w
    choices=[]
    for i,j in combinations(range(9),2):
        g=defaultdict(Counter)
        for (f,m),w in mass.items():g[m>>i&1,m>>j&1][f]+=w
        choices.append((sum(max(c.values()) for c in g.values()),[i+1,j+1]))
    top=max(x for x,v in choices)
    task('noisy-telemetry','RM','带错报码的两状态轨迹',f'初态 (x,y) 等概率为 (0,0) 或 (1,1)。每步从 [不变,仅翻转x,仅翻转y] 中选一个，按该步开始时状态的三项权重归一，权重表 {weights}。共 9 步。奇数步应上报步后 x XOR y，偶数步应报步后 x；各已到报码独立以1/5概率报反，缺报与状态无关。观测为 {records}，问号缺失。F 是实际仅翻转 x 的步数，H 是首次步后状态为 (1,0) 的步号（从未则0）。给 fore（后验最可能 F 及 H，按 [F,H]，各自并列取较小者），probability（F≥4 的后验概率）。还可固定两步查询步后真实 x，再猜 F mod 3，成绩按后验正确率。填 best 概率与 choices（全部最优步对，按一基升序）。概率均用最简分数字符串。',[p('fore',[min(bestf),min(bestt)],20),p('probability',str(sum(v for f,v in dist.items() if f>=4)/norm),25),p('best',str(top/norm),30),p('choices',[v for x,v in choices if x==top],25)])

if __name__=="__main__":
    droplets()
