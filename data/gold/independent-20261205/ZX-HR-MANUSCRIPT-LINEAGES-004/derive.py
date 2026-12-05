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

def scribes():
    n=7;allmask=(1<<n)-1;r=random.Random(5721)
    chars=['011?010','100?111','110010?','?011001','111?100','00?1101']
    weights=[(2,1),(1,3),(2,2),(3,1),(1,2),(2,1)]
    @cache
    def trees(mask):
        if mask.bit_count()==1:return [((),tuple(tuple(0 if s[mask.bit_length()-1] in ('?',str(b)) else 10**3 for b in (0,1)) for s in chars))]
        out=[];lo=mask&-mask;a=(mask-1)&mask
        while a:
            b=mask^a
            if a&lo:
                for (cl,u),(cr,v) in product(trees(a),trees(b)):
                    val=tuple(tuple(min(h[x]+(gain if k==0 else loss)*(k!=x) for x in range(2))+min(j[x]+(gain if k==0 else loss)*(k!=x) for x in range(2)) for k in range(2)) for h,j,(gain,loss) in zip(u,v,weights))
                    out.append((cl+cr+(mask,),val))
            a=(a-1)&mask
        return out
    rows=[(sum(cost[0] for cost in c),frozenset(cl)-{allmask}) for cl,c in trees(allmask)]
    low=min(k for k,g in rows);win=[g for k,g in rows if k==low];assert win
    catalog=Counter(k for k,g in rows);nextcost=sorted(catalog)[1]
    votes=Counter(x for g in win for x in g)
    probes=sorted(votes,key=lambda m:(abs(2*votes[m]-len(win)),m))
    split=min(abs(2*c-len(win)) for c in votes.values())
    def nm(m):return ''.join(chr(65+i) for i in range(n) if m>>i&1)
    predictions=['ABC','BE','CDG','AF','AEF','BDG']
    modal=[('must' if votes[m]==len(win) else 'may' if votes[m] else 'impossible') for name in predictions for m in [sum(1<<(ord(c)-65) for c in name)]]
    task('manuscript-lineages','HR','残缺手稿的谱系主张',f'七本抄本 A…G 是一棵有根严格二叉树的叶，左右交换视作同一棵。六个校勘标记的叶状态（字符顺序 A…G）为 {chars}，问号可独立取 0 或 1。每个标记在根固定为 0。沿父到子边从 0 变 1 和 1 变 0 的代价分别按标记取 {weights}，不变免费。一个树形的得分是允许各内点与问号最优赋值后的总代价。只相信最低得分的树形。关于“某个结点的全部后代叶恰为这些抄本”的主张 {predictions}，按顺序判 must/may/impossible，填 verdicts。给出最优分数及其树形数、严格次优分数及其树形数，填 strata=[最优分,树数,次优分,树数]。只能追问一次某个含 2–6 本抄本的集合是否确是一支；想让两种答复后仍可行的最优树形数的最大值最小。填 worst 和所有达到最优的集合 queries（每个集合内字母升序，清单字典序）。',[p('verdicts',modal,30),p('strata',[low,len(win),nextcost,catalog[nextcost]],30),p('worst',(len(win)+split)//2,15),p('queries',sorted(nm(m) for m in votes if abs(2*votes[m]-len(win))==split),25)])

if __name__=="__main__":
    scribes()
