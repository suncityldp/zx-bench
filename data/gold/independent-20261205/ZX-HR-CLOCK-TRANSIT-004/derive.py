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

def clocks():
    labels='ABCD';dom=list(product(range(-6,7),range(-3,4)))
    def t(par,l):b,d=par;return l+b+l*d//60
    truth=[(0,0),(1,2),(-3,1),(4,-2)];obs=[]
    for i,j,l,k,margin in [(0,1,24,28,2),(0,2,54,59,3),(0,3,120,123,4),(1,2,85,92,2),(2,3,79,86,2),(3,1,53,62,3),(1,3,130,140,3),(2,0,136,143,2)]:
        dx=t(truth[j],k)-t(truth[i],l);obs.append((i,j,l,k,dx-margin,dx+margin))
    events=[(0,79),(1,76),(2,81),(3,77),(1,78),(2,83),(3,80)]
    pool=[(0,1,9,14),(0,2,13,18),(0,3,17,22),(1,2,53,57),(1,3,108,114),(2,3,47,53),(3,1,103,111),(2,0,152,158)]
    def diff(w,rec):i,j,l,k,*_=rec;return t(w[j],k)-t(w[i],l)
    def matches(w,records):return all(a<=diff(w,e)<=b for e in records for a,b in [e[-2:]])
    worlds=[]
    for u in dom:
        if not matches([truth[0],u],obs[:1]):continue
        for v in dom:
            if not matches([truth[0],u,v],[obs[1],obs[3],obs[7]]):continue
            for z in dom:
                w=[truth[0],u,v,z]
                if matches(w,[obs[2],obs[4],obs[5],obs[6]]):worlds.append(w)
    groups=defaultdict(list)
    for w in worlds:
        ts=[t(w[i],l) for i,l in events];order=''.join(chr(97+i) for i in sorted(range(len(ts)),key=lambda i:(ts[i],i)))
        groups[order].append(w)
    claims=[('b','c'),('d','a'),('e','g'),('f','g'),('a','b')]
    verdict=[('always' if all(s.index(a)<s.index(b) for s in groups) else 'never' if all(s.index(b)<s.index(a) for s in groups) else 'unsettled') for a,b in claims]
    signatures=[(s,[diff(w,e) for e in pool]) for s,g in groups.items() for w in g];costs=[]
    for i,j in combinations(range(len(pool)),2):
        bins=defaultdict(set)
        for s,sig in signatures:bins[sig[i],sig[j]].add(s)
        costs.append(((max(map(len,bins.values())),sum(len(b)*(len(b)-1)//2 for b in bins.values())),[i,j]))
    opt=min(v for v,ij in costs);best=[ij for v,ij in costs if v==opt]
    task('clock-transit','HR','四台账的时间线取证',f'台账 0…3 将本地整数刻 l 映为真实刻 l+b+floor(l×d/60)。0 号 b=d=0，其他各台独立取 b∈[−6,6]、d∈[−3,3] 的整数，同一台全程固定。每张收据 [i,j,l,k,L,H] 表示 j 的 k 刻减 i 的 l 刻的真实差属于闭区间 [L,H]。收据为 {obs}。需排的七个事件 a…g 依次在 (台账,本地刻) {events}，真实刻相等按事件字母升序排。判断下列各对中左事件是否在右事件之前：{claims}，填 claims（always/never/unsettled）。给可能的不同完整顺序数 orders、实现最多标定参数组合的顺序 mode（若并列任选）。另外可以从 {pool} 中选两次补测（按 0 起编号，元素 [i,j,l,k]），可靠获知真实时间差。对读数分桶，令 d 为仍允许的不同完整顺序数。求最小化的 [max d,所有桶 d(d−1)/2 之和] 的 objective 及全部达到最优的 probes。',[p('claims',verdict,20),p('orders',len(groups),15,False),('mode',[s for s,g in groups.items() if len(g)==max(map(len,groups.values()))],20,True),p('objective',list(opt),20),p('probes',best,25)])

if __name__=="__main__":
    clocks()
