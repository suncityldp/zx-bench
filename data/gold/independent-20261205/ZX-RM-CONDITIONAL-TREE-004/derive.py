from pathlib import Path
from itertools import combinations, permutations, product
from collections import Counter, defaultdict
from functools import cache
from fractions import Fraction as F
import runpy, random, math
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def circuit():
    n=10;E=[(0,1),(0,3),(0,7),(1,2),(1,4),(1,8),(2,3),(2,5),(2,9),(3,4),(3,6),(4,5),(4,7),(5,6),(5,8),(6,7),(6,9),(7,8),(8,9)]
    rates=[2,3,1,4,2,3,1,2,3,2,1,4,2,3,2,1,3,2,4]
    # Exact weighted spanning trees with an event involving a path in the sampled tree, no independence assumption.
    total=0;accepted=0;cond=[0]*len(E);weighted=Counter()
    for es in combinations(range(len(E)),n-1):
        roots=list(range(n));adj=[[] for _ in range(n)];weight=1
        def root(i):
            while roots[i]!=i:i=roots[i]
            return i
        for e in es:
            i,j=E[e];a,b=root(i),root(j)
            if a==b:break
            roots[a]=b;adj[i].append((j,e));adj[j].append((i,e));weight*=rates[e]
        else:
            total+=weight;stack=[(0,-1,())]
            while stack:
                v,prev,path=stack.pop()
                if v==9:break
                for z,e in adj[v]:
                    if z!=prev:stack.append((z,v,path+(e,)))
            if len(path)%2==0 or 4 in path or 15 not in es:continue
            accepted+=weight;weighted[len(path)]+=weight
            for ix in es:cond[ix]+=weight
    opts=[]
    for ix in range(len(E)):
        # binary forecast for path length =3, calibrated by conditional count with one more inspected edge.
        if 0<cond[ix]<accepted:opts.append((abs(accepted-2*cond[ix]),ix))
    mx=min(n for n,i in opts);best=[i for n,i in opts if n==mx]
    task('conditional-tree','RM','观测之后的随机布线',f'10 个端点用一棵生成树接通。边编号 0 起，端点依次 {E}，边权 {rates}。任一树的抽样权重为所选边权乘积；全体按权重归一。仪器确认：边 15 在树内，0 至 9 的唯一路径经过奇数条边，且路径上没有边 4（边 4 可在树的别处）。三项均为真。填写 event（该联合观测的准确概率）、lengths（条件下每个有正概率的路径长度和概率，列成按长度递增的 [长度,分数字符串]）、marginals（按边号列出观测条件下每条边被选的概率）。最后从仍不确定的边里选一条询问是否存在，使两种答复中较大概率尽量小，列出所有最优 probe。概率一律写为最简分数字符串。',[p('event',str(F(accepted,total)),20),p('lengths',[[k,str(F(v,accepted))] for k,v in sorted(weighted.items())],25),p('marginals',[str(F(v,accepted)) for v in cond],35),p('probe',best,20)])

if __name__=="__main__":
    circuit()
