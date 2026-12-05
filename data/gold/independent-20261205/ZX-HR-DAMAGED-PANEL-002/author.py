"""Compute sharp bounds over damaged aggregate shipment ledgers."""
from collections import defaultdict
from functools import lru_cache
from pathlib import Path
import json
root=Path(__file__).parent
rows=(4,5,3,4)
cols=(3,4,5,4)
@lru_cache(None)
def parts(total,limits):
    if len(limits)==1:return [(total,)] if 0<=total<=limits[0] else []
    return [(i,*tail) for i in range(min(total,limits[0])+1) for tail in parts(total-i,limits[1:])]
def tables(left=cols,idx=0):
    if idx==3:
        yield (left,)
        return
    for row in parts(rows[idx],left):
        for rest in tables(tuple(n-d for n,d in zip(left,row)),idx+1):yield (row,*rest)
def facts(t):
    u=t[0][2]+t[1][3]+t[2][0]+t[3][1]
    v=t[0][1]+t[1][2]+t[2][3]
    seal=sum(t[k][k] for k in range(4))+t[0][3]+t[3][0]
    diff=sum(t[i][j]*((j>i)-(j<i)) for i in range(4) for j in range(4))
    return u,v,seal,diff
if __name__=='__main__':
    groups=defaultdict(list)
    for t in tables():
        u,v,seal,d=facts(t)
        groups[(u,v,seal)].append((d,t))
    for (u,v,seal),a in sorted(groups.items()):
        b=groups.get((v,u,seal))
        if not b or not (2<=u<v<=7 and 3<=seal<=8 and len(a)>5 and len(b)>5):continue
        low1,hi1=min(d for d,_ in a),max(d for d,_ in a)
        low2,hi2=min(d for d,_ in b),max(d for d,_ in b)
        if low1<0<hi2 and hi1<=0 and low2>=0 and min(len(a),len(b))<200:break
    else:
        for (u,v,seal),a in sorted(groups.items()):
            b=groups.get((v,u,seal))
            if not b or not (2<=u<v<=7 and 3<=seal<=8 and len(a)>5 and len(b)>5):continue
            low1,hi1=min(d for d,_ in a),max(d for d,_ in a)
            low2,hi2=min(d for d,_ in b),max(d for d,_ in b)
            if low1!=low2 and hi1!=hi2 and min(low1,low2)<0<max(hi1,hi2) and min(len(a),len(b))<150:break
        else:raise ValueError('no informative profile')
    both=a+b
    lo,hi=min(d for d,_ in both),max(d for d,_ in both)
    small=[t for d,t in both if d==lo];large=[t for d,t in both if d==hi]
    prompt=(f'某试运行把同一批 16 台设备在改造前后各评为 0、1、2、3 档，数字越大越好。单机对应关系已经丢失。改造前四档数量为 {list(rows)}，改造后为 {list(cols)}。令 T[i][j] 是从 i 档到 j 档的设备数，均为非负整数。\n'
            f'三份另外保存的汇总来自这同一批设备。铅封页记录：最终档位等于初始档位，或直接在 0 和 3 之间互换，这两类合计 {seal} 台。另两列本应分别记录 U（前后恰差两档的台数，不分方向）与 V（恰升一档的台数）。两列数字依次是 {u}、{v}，整页表头可能互换；除此之外没有错误。文员还留下“每台升级增加一票，每台降级减少一票，持平零票”这一投票规则。\n'
            '董事会想刊登“升级台数严格多于降级台数”。请给出这句话的证据结论 verdict（取 entailed、refuted、undetermined）。分别在表头正确、表头互换时给净票数的可实现最小值和最大值，按此顺序填 bounds，如 [[a,b],[c,d]]。给出两个四行四列见证表 lower 与 upper，分别实现两种表头解释合并后的全局最小、最大净票数，行是初始档位，列是最终档位。最后给出 endpoints：分别有多少个不同的整数表实现全局最小和最大净票数，只计表格，设备个体不贴标签。输出 JSON。')
    q={'id':'ZX-HR-DAMAGED-PANEL-002','prompt':prompt,'rows':rows,'cols':cols,'seal':seal,'observed':[u,v]}
    gold={'verdict':'undetermined','bounds':[[low1,hi1],[low2,hi2]],'range':[lo,hi],'endpoints':[len(small),len(large)],'examples':[small[0],large[0]]}
    for n,z in [('question',q),('gold',gold)]:(root/(n+'.json')).write_text(json.dumps(z,ensure_ascii=False,indent=2),encoding='utf8')
    print(q['observed'],seal,gold['bounds'],gold['endpoints'])

