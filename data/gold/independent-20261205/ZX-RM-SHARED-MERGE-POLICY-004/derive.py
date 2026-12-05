from itertools import combinations, product, permutations
from collections import Counter, defaultdict
from fractions import Fraction as F
from functools import cache
from pathlib import Path
import runpy, random, math
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def caches():
    strings=['121032012132','213212030122','302131021023','013023102131'];cost=[[0,3,2,5],[4,0,3,2],[2,5,0,3],[4,2,6,0]]
    @cache
    def solve(a,b,last,z):
        if a+b==len(strings[z])+len(strings[(z+1)%4]):return (0,1,'')
        pool=[]
        if a<len(strings[z]):
            x=int(strings[z][a]);c,n,s=solve(a+1,b,x,z);pool.append((c+(0 if last==4 else cost[last][x]),n,'A'+s))
        if b<len(strings[(z+1)%4]):
            x=int(strings[(z+1)%4][b]);c,n,s=solve(a,b+1,x,z);pool.append((c+(0 if last==4 else cost[last][x]),n,'B'+s))
        v=min(x[0] for x in pool);return v,sum(n for w,n,s in pool if w==v),min(s for w,n,s in pool if w==v)
    # Same source-selection word must be used in four environments; enumerate all trajectories then Pareto prune by state.
    L=len(strings[0])
    states={(0,0,''): {(0,0,0,0):(1,'')}}
    for _ in range(2*L):
        nxt={}
        for (i,j,last),vals in states.items():
            old=([int(strings[z][i-1]) for z in range(4)] if last=='A' else [int(strings[(z+1)%4][j-1]) for z in range(4)]) if last else []
            for act in 'AB':
                if (i if act=='A' else j)>=L:continue
                idx=(i+(act=='A'),j+(act=='B'),act)
                cur=[int(strings[z][i]) if act=='A' else int(strings[(z+1)%4][j]) for z in range(4)]
                inc=[cost[a][b] for a,b in zip(old,cur)] if old else [0]*4;dst=nxt.setdefault(idx,{})
                for v,(n,s) in vals.items():
                    k=tuple(a+b for a,b in zip(v,inc));m,t=dst.get(k,(0,s+act));dst[k]=(m+n,min(t,s+act))
        # bounded exact states: discard only componentwise dominated cost profiles
        states={}
        for k,d in nxt.items():
            front={}
            for v in sorted(d):
                if not any(all(a<=b for a,b in zip(u,v)) for u in front):front[v]=d[v]
            states[k]=front
    base=[solve(0,0,4,z)[0] for z in range(4)];rows=[]
    for d in states.values():
        for v,(n,s) in d.items():
            regret=[x-y for x,y in zip(v,base)];rows.append(((max(regret),sum(regret)),v,n,s))
    best=min(r[0] for r in rows);win=[r for r in rows if r[0]==best];_,profile,_,s=min(win,key=lambda r:r[-1])
    task('shared-merge-policy','RM','四个班次共用的合流表',f'四条工序串顺序为 {strings}，每串的符号都是0至3。情景z=0,1,2,3分别将第z串放在A轨、第(z+1) mod 4串放在B轨。每步取A或B轨头一个符号，保持轨内顺序，直到二者全空。由上个符号i转到下个符号j的代价矩阵 {cost}，首个符号免费。先分别算四情景允许独立选择AB串时的最小成本 base。随后只能提前锁定同一条由12个A和12个B组成的选择串。各情景后悔值为其实际成本减各自的base。先最小化最大后悔，再最小化后悔之和。给 objective、最优选择串数 count、字典序最小串 word（A<B），以及该串的四项实际成本 profile。',[p('base',base,15),p('objective',list(best),25),p('count',sum(r[2] for r in win),15),p('word',s,25),p('profile',list(profile),20)])

if __name__=="__main__":
    caches()
