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

def queue():
    jobs=[(1,4,1),(0,2,3),(3,3,1),(2,1,2),(1,5,1),(4,2,2),(0,3,1),(1,1,3)]
    due=[11,13,17,15,21,19,24,22];weight=[3,5,2,4,2,6,3,4]
    deps={(0,4),(2,6),(1,7)};families=[1,0,2,1,2,0,1,2];setup=[[0,2,1],[3,0,2],[1,4,0]]
    def finish(seq,ban=None):
        previous=-1;x=y=z=0;late=0
        for j in seq:
            a,b,c=jobs[j];x+=a
            y=max(x,y)+(setup[previous][families[j]] if previous!=-1 else 0)+b
            z=max(y,z)+c;late+=weight[j]*max(0,z-due[j]);previous=families[j]
        return late,z
    rows=[(finish(seq),seq) for seq in permutations(range(8)) if all(seq.index(a)<seq.index(b) for a,b in deps)]
    best=min(v for v,s in rows);wins=[s for v,s in rows if v==best];canon=min(wins)
    pareto=[]
    for late,span in sorted(set(v for v,s in rows)):
        if not pareto or span<pareto[-1][1]:pareto.append([late,span])
    forb=[list(min(v for v,s in rows if not any((a,b)==(c,d) for c,d in zip(s,s[1:])))) for a,b in zip(canon,canon[1:])]
    task('transfer-sequence','RM','三工序交付排程',f'八件作业编号 0–7，全部经过工位 X,Y,Z，三个工位必须采用同一个排列。时间从 0 起，所有作业立即可用，各工位一次处理一件，缓冲无限。三工位加工时长分别为 {jobs}。Y 额外需要换型，作业族别依次 {families}，从前一件族到下一件族的换型时长表为 {setup}。首件免换型，换型须等本件离开 X 且前件离开 Y 后才开始。每件尽早处理。排列须 0 在 4 前，2 在 6 前，1 在 7 前。到期时刻 {due}，逾期单位权重 {weight}。L 为按 Z 完工时刻算的加权逾期和，T 为最后完工时刻，二者均越小越好。列出所有互不支配的 [L,T] 并按 L 递增填 frontier。按字典序最小化 (L,T)，给最优排列数 count、字典序最小最优排列 plan。按 plan 顺序分别禁用它的每一对有向相邻作业（仍可不相邻地先后出现），逐项给重新优化的 [L,T]，填 bans。',[p('frontier',pareto,30),p('count',len(wins),10,False),p('plan',list(canon),30),p('bans',forb,30)])

if __name__=="__main__":
    queue()
