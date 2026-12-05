from itertools import permutations, combinations, product
from collections import defaultdict, Counter
from fractions import Fraction as F
from functools import cache
from pathlib import Path
import math, runpy, random
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def heap():
    n=13;r=random.Random(337830);seq=list(range(n));r.shuffle(seq);edges=[(a,b) for i,a in enumerate(seq) for b in seq[i+1:] if r.random()<.17];weights=[r.randrange(-5,9) for _ in range(n)];tags=[r.randrange(3) for _ in range(n)];pre=[sum(1<<a for a,b in edges if b==i) for i in range(n)]
    @cache
    def dp(mask,last,acc):
        if mask==(1<<n)-1:return Counter({acc:1})
        c=Counter()
        for i in range(n):
            if not mask>>i&1 and not pre[i]&~mask:
                x=(acc+(1 if last==3 or tags[i]!=last else -1)*weights[i])%19
                c.update(dp(mask|1<<i,tags[i],x))
        return c
    c=dp(0,3,0);total=sum(c.values());last=sorted(c,key=lambda k:(-c[k],k))[0]
    counts=[]
    for i in range(n):
        if pre[i]:counts.append(0)
        else:counts.append(dp(1<<i,tags[i],weights[i]%19)[last])
    quant=[];prefix=[];mask=0;acc=0;tag=3;rank=(c[last]-1)//2
    for _ in range(n):
        for i in range(n):
            if mask>>i&1 or pre[i]&~mask:continue
            x=(acc+(1 if tag==3 or tag!=tags[i] else -1)*weights[i])%19
            qty=dp(mask|1<<i,tags[i],x)[last]
            if rank<qty:mask|=1<<i;tag=tags[i];acc=x;prefix.append(i);break
            rank-=qty
    task('topological-median','RM','偏序履行记录的条件中位序列',f'13个操作从0编号，前置关系 (a,b) 表示a先于b，全部关系 {edges}。各操作的类号 {tags} 和权 {weights}。线性扩张的签名从0开始，首项及类号与上一项不同的操作加自身权，与上一项同类则减自身权，每步取模19。所有线性扩张等权。交付 total 为完整扩张数；hist 为按签名0至18的计数数组；mode 为最常见签名（同数取小）；leading 为在签名等于 mode 的扩张中每个操作作首项的计数；median 为这些扩张按操作号序列字典序排列后的下中位整条序列（从0数第 floor((N−1)/2) 条）。',[p('total',total,10),p('hist',[c[k] for k in range(19)],30),p('mode',last,10),p('leading',counts,20),p('median',prefix,30)])

if __name__=="__main__":
    heap()
