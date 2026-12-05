from pathlib import Path
from itertools import permutations, product, combinations
from collections import Counter, defaultdict
from functools import cache
from fractions import Fraction as F
import runpy, math, random
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def parsing():
    # Aggregate derivation weights per yield before selecting winner.
    n=9
    rules=[[(0,1,2),(1,0,1),(2,2,3)],[(0,2,2),(2,1,1),(1,1,1)],[(0,0,1),(1,2,2),(2,0,1)]]
    @cache
    def val(w):
        if len(w)==1:return (int(w=='a'),1,int(w=='b'))
        ways=[0]*3
        for cut in range(1,len(w)):
            a=val(w[:cut]);b=val(w[cut:])
            for i,row in enumerate(rules):ways[i]+=sum(mult*a[l]*b[r] for l,r,mult in row)
        return tuple(ways)
    obs='a?b???a??';strings=[''.join(w) for w in product('ab',repeat=n) if all(y=='?' or x==y for x,y in zip(w,obs)) and w.count('b') in (4,5)]
    wt={w:val(w)[0] for w in strings};total=sum(wt.values());peak=max(wt.values());peaks=sorted(w for w,v in wt.items() if v==peak)
    def hidden(w):return sum(w[i:i+3]=='aba' for i in range(n-2))%3
    # Bayesian optimal extra probes; the prediction is the label (not the full string).
    opts=[i for i,c in enumerate(obs) if c=='?']
    def good(inds):
        bins=defaultdict(Counter)
        for w,v in wt.items():bins[tuple(w[i] for i in inds)][hidden(w)]+=v
        return sum(max(c.values()) for c in bins.values())
    gains=[(good(ij),list(ij)) for ij in combinations(opts,2)];mx=max(i for i,xy in gains);pairs=[xy for i,xy in gains if i==mx]
    task('ambiguous-grammar','RM','有歧义的语法与最值预测',f'根型为 0，一棵有序满二叉树的每个结点有型 0,1,2。内结点可以选择左右子型对，每条规则还带正整数权重。按父型 0,1,2，规则 (左型,右型,权重) 依次为 {rules}。叶型 0 只出 a，型 2 只出 b，型 1 可出 a 或 b，叶权重均为 1。树的权重是所用规则权重的乘积。只保留九叶树，叶串匹配 {obs}（? 可任意）且 b 数量为 4 或 5。按树的权重归一后抽样。求总权重 total、出现概率最大的任一完整串 map、该串权重 weight。目标标签是子串 aba 的出现次数（可重叠）mod 3。可预先选两个未知位置可靠读出字符，再猜标签，追求最大正确概率。给出 probability（最简分数字符串）和所有最优 positions（0 起，位置对与清单均升序）。',[p('total',total,15,False),('map',peaks,20,True),p('weight',peak,15),p('probability',str(F(mx,total)),25),p('positions',pairs,25)])

if __name__=="__main__":
    parsing()
