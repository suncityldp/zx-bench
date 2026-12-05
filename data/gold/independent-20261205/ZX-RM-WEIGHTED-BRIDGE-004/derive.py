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

def bridge():
    moves=[(1,1,2),(2,0,1),(-1,2,3),(0,-1,2)]
    # Count weighted paths without first-passage sampling bias. Select robust ambiguity split via edge pings.
    n=10;M=7;rare=Counter();tab=defaultdict(Counter)
    # states x,y,last-action,parity of visits to x=y, first contact with x+y=3 mod 7; two intermediate probes
    def run(probes):
        data={(0,0,-1,0,0,()):1}
        for k in range(1,n+1):
            nxt=defaultdict(int)
            for (x,y,prev,par,hit,tag),w in data.items():
                for a,(dx,dy,wt) in enumerate(moves):
                    if a==prev:continue
                    xx=(x+dx)%M;yy=(y+dy)%M
                    seen=hit or (k if (xx+yy)%M==3 else 0)
                    obs=tag+( ((xx+2*yy)%3,) if k in probes else () )
                    nxt[xx,yy,a,par^(xx==yy),seen,obs]+=w*wt
            data=nxt
        bags=defaultdict(Counter)
        for (x,y,pr,par,h,s),w in data.items():
            if (x,y)==(3,1) and par:bags[s][h]+=w
        return bags
    d=run(());freq=d[()];total=sum(freq.values())
    groups=[]
    for pair in combinations(range(1,10),2):
        bins=run(pair)
        groups.append((sum(max(v.values()) for v in bins.values()),list(pair)))
    best=max(v for v,o in groups);wins=[x for v,x in groups if v==best]
    task('weighted-bridge','RM','带终点收据的路径回溯',f'在模 7 的二维网格从 (0,0) 出发，走恰好 10 步。可选动作的 (横向增量,纵向增量,权重) 为 {moves}。不能连续两步选择同一动作。对整条合法路径用沿途动作权重之积加权，最后统一归一。只保留终点是 (3,1) 且第 1 至 10 步后满足 x=y 的次数为奇数的路径。H 为首次在某步后满足 (x+y) mod 7=3 的步号，全程没有则 H=0。现在可预定两个不同步号 1…9，额外获知每个步后 (x+2y) mod 3，从而猜 H（先把 x,y 规约为 0…6）。填 mass（保留路径总权重）、law（各正权重的 [H,未归一权重]，按 H 排）、best（最优猜对概率的最简分数字符串）、probes（所有最优探测步号对，升序）。',[p('mass',total,15,False),p('law',[[k,v] for k,v in sorted(freq.items())],30),p('best',str(F(best,total)),30),p('probes',wins,25)])

if __name__=="__main__":
    bridge()
