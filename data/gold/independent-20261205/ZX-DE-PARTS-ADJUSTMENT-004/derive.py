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

def parts():
    r=random.Random(32427);n=10;cost=[r.randrange(3,17) for i in range(n)];qty=[r.randrange(1,6) for i in range(n)]
    true=list(range(n));r.shuffle(true);groups=[i%3 for i in range(n)]
    audit=[[true[i],*r.sample([j for j in range(n) if j!=true[i]],4)] for i in range(n)];audit=[sorted(x) for x in audit]
    revisions={1:5,3:-2,6:4,8:-3};weights=[[r.randrange(1,6) for j in row] for row in audit]
    seq=[]
    def run(i,order,used,m):
        if i==n:
            if sum((i+1)*(j+1) for i,j in enumerate(order))%5!=sig:return
            old=[0]*3;new=[0]*3
            for i,j in enumerate(order):
                old[groups[i]]+=qty[i]*cost[j];new[groups[i]]+=qty[i]*(cost[j]+(revisions.get(j,0) if i>=3 else 0))
            seq.append((order,tuple(n-o for n,o in zip(new,old)),m));return
        for j,v in zip(audit[i],weights[i]):
            if j not in used:run(i+1,order+(j,),used|{j},m*v)
    sig=sum((i+1)*(j+1) for i,j in enumerate(true))%5;run(0,(),set(),1)
    ct=Counter();total=0
    for a,v,m in seq:ct[v]+=m;total+=m
    best=min(ct,key=lambda v:(-ct[v],v));corr=[sorted({a[i] for a,v,m in seq if v==best}) for i in range(n)]
    probs=[str(F(sum(m for a,v,m in seq if v[i]>0),total)) for i in range(3)]
    lo=[[min(v[i] for v in ct),max(v[i] for v in ct)] for i in range(3)]
    task('parts-adjustment','DE','版本切换后的零件差价追溯',f'十条领用行按0起编号，每个零件号0至9各被用一行；各行数量 {qty}，归属部门 {groups}。行上可能零件号 {audit}，候选顺序对应证据权数 {weights}。整表权重为选中项权数乘积。封条校验 Σ(行号+1)(零件号+1) mod 5 = {sig}。各号原单价 {cost}。第3行（含，行号从0起）以后零件1、3、6、8的单价分别加5、减2、加4、减3；其他不变。对每个可行归属表，核对逐部门（新总额减原总额）的差价。填 ranges 按部门给可实现最小最大；positive 为逐部门差价为正的概率最简分数字符串；mode 为总权最高的联合差价向量（并列字典序最小），share 为该联合向量的概率；ambiguous 按十行给此向量下仍可能的零件号数组（各升序）。',[p('ranges',lo,20),p('positive',probs,25),p('mode',list(best),15),p('share',str(F(ct[best],total)),20),p('ambiguous',corr,20)])

if __name__=="__main__":
    parts()
