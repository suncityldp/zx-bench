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

def ring():
    n=8;co=[(2,1,3,5),(1,3,2,1),(4,1,1,4),(3,3,4,7),(1,6,3,2),(5,1,4,1),(0,4,2,6)]
    def solutions(t):
        out=[]
        for m in product(range(t),repeat=4):
            a,b,c,d=m
            if (a*d-b*c)%4!=1:continue
            pred=[(u*a+v*b+w*c+u*w*d)%t for u,v,w,z in co]
            err=[(v-z)%t for v,(u,k,w,z) in zip(pred,co)]
            dist=[min(e,t-e) for e in err];out.append((tuple(m),err,dist))
        return out
    sols=solutions(8);rank=lambda v:(sum(sorted(v,reverse=True)[:2]),sum(v))
    best=min(rank(v) for m,e,v in sols);win=[m for m,e,v in sols if rank(v)==best];chosen=min(win)
    bans=[min(rank(v) for m,e,v in sols if m[i]!=chosen[i]) for i in range(4)]
    omit=[]
    for i in range(7):omit.append(list(min(rank(v[:i]+v[i+1:]) for m,e,v in sols)))
    hist=Counter(sum(v) for m,e,v in sols if rank(v)[0]==best[0])
    task('modular-matrix-audit','RM','有噪环读数的整数矩阵',f'寻找四个模8余数 a,b,c,d（取0至7），要求 ad−bc ≡1 mod 4。七份记录 (u,v,w,z) 为 {co}，预测数为 ua+vb+wc+uw d mod 8，单份损失是它到观测z的最短环距离。整表先最小化七个损失中最大的两个之和，再最小化总损失。交付 best、全部最优参数四元组 plans（字典序），hist 为达到最小第一项的参数按总损失列 [总损失,参数数] 升序。按字典序第一组参数，逐坐标禁止其对应值，列出四次重新优化结果 bans；最后逐一删除七条记录中的一条，按原记录顺序列新的最优二元组 omitted。',[p('best',list(best),15),p('plans',[list(z) for z in win],20),p('hist',[[i,hist[i]] for i in sorted(hist)],25),p('bans',[list(x) for x in bans],15),p('omitted',omit,25)])

if __name__=="__main__":
    ring()
