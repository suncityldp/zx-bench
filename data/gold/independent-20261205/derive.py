"""Derive the independent questions and their grading keys from the public data."""
from collections import Counter, defaultdict
from itertools import combinations, permutations, product
import json

cases = []

def case(slot, name, prompt, expected):
    cases.append(dict(slot=slot, name=name, prompt=prompt, expected=expected))

# Clock records. Each admissible pair is one complete clock configuration.
worlds = [(a,b) for a,b in product(range(-7,8),repeat=2)
          if 0 <= (35+b)-(32+a) <= 2 and 1 <= (82+a)-(80+b) <= 6]
delta = [50+b-(48+a) for a,b in worlds]
case('NEXT-HR-HLE-GUARANTEE-CONDITIONS-WHOLE113-001','CLOCK-TRANSFER',
     '港区两个读卡器 A、B 显示整数分钟。真实时间等于显示值加该机固定整数偏移，两个偏移分别在 −7 到 7 之间，端点可取。第一次转交在 A 显示 32 时发出、B 显示 35 时接收，真实耗时 0 至 2 分钟。第二次在 B 显示 80 时发出、A 显示 82 时接收，真实耗时 1 至 6 分钟。另两条记录 X、Y 分别在 A 显示 48 和 B 显示 50 时产生。报告所有可能的 Y 减 X 真实时间差，按升序列出（differences），可行偏移数对个数（worlds），以及 X 是否必定严格早于 Y（necessarily_before）。',
     dict(differences=sorted(set(delta)),worlds=len(worlds),necessarily_before=min(delta)>0))

# Shared trays preserve associations that row-wise uncertainty would lose.
weights = [(x,y,z) for x,y,z in product(range(3,15),repeat=3)
           if 22<=2*x+y<=24 and 24<=y+2*z<=26 and x+y+z==23]
case('NEXT-HR-QUANTUM-INVERSE-IDENTIFIABILITY-WHOLE114-001','SHARED-TRAYS',
     '仓库收到三类相同规格的替换砝码 X、Y、Z。同类砝码真实质量相同，均为 3 到 14 克的整数。托盘 T 装两个 X 和一个 Y，质量在 22 到 24 克之间。托盘 U 装一个 Y 和两个 Z，质量在 24 到 26 克之间。人工复秤确认一个 X、一个 Y 和一个 Z 共 23 克。区间均含端点。给出可行三元组数（worlds）、Z−X 的全部可能值升序去重（gaps）、在所有可行方案下 Y 是否比 X 重（always_heavier），以及能否唯一确定 Y 的质量（unique_y）。',
     dict(worlds=len(weights),gaps=sorted({z-x for x,y,z in weights}),always_heavier=all(y>x for x,y,z in weights),unique_y=len({y for x,y,z in weights})==1))

letters = 'ABCDE'
choices=['AC','ABDE','BDE','CE','ABCD']
matches=[s for s in permutations(letters) if all(v in choices[i] for i,v in enumerate(s)) and s.index('B')<s.index('E')]
case('NEXT-HR-HISTORICAL-KNOWLEDGE-MATERIAL120-001','ARCHIVE-SEALS',
     '一册装订簿缺了标题页。五封信按装订顺序排成 1 至 5，印记 A、B、C、D、E 各出现一次。逐页候选印记分别为 AC、ABDE、BDE、CE、ABCD。另有可靠交接单证明 B 页在 E 页之前。某编目员断定第 4 页是 E，并说 C 在 D 之前。请据全部符合记录的装订方案，给出方案数（worlds）、第 4 页可能的印记按字母排序拼成一个字符串（page4）、C 在 D 前和 D 在 C 前各有多少方案（c_before_d、d_before_c）。',
     dict(worlds=len(matches),page4=''.join(sorted({s[3] for s in matches})),c_before_d=sum(s.index('C')<s.index('D') for s in matches),d_before_c=sum(s.index('D')<s.index('C') for s in matches)))

edges=[(0,1,5),(0,2,7),(1,3,4),(1,4,6),(2,3,5),(2,4,2),(3,5,5),(4,5,7)]
def capacity(edges):
    cuts=[{0,*s} for n in range(5) for s in combinations([1,2,3,4],n)]
    return min(sum(v for a,b,v in edges if a in cut and b not in cut) for cut in cuts)
def robust(pair):
    e=[(a,b,v+2*(i in pair)) for i,(a,b,v) in enumerate(edges)]
    return [capacity([x for i,x in enumerate(e) if i!=j]) for j in range(len(e))]
results={p:robust(p) for p in combinations(range(8),2)}
value=max(min(v) for v in results.values())
winners=[p for p,v in results.items() if min(v)==value]
sum_best=max(sum(results[p]) for p in winners)
p=min(p for p in winners if sum(results[p])==sum_best)
case('NEXT-RM-CONTROLLED-WALK-TRANSIENCE-WHOLE76-001','CANAL-OUTAGE',
     '编号 0 到 5 的水池由有向管段相连。按编号 0 到 7 顺序，(起点,终点,容量) 为 '+str(edges)+'。先选两个不同管段各扩容 2，然后恰有一个管段完全停用。每一种停用情形都可重新安排从 0 到 5 的稳态流量，中间池流入等于流出。选择扩容方案时先最大化八种停用中最差的最大流，再最大化八种最大流之和，最后取升序管段编号对中字典序最小者。给出所选编号对（upgrades）、按停用编号顺序的八个最大流（outcomes）和只按第一条标准并列最优的方案个数（primary_ties）。',
     dict(upgrades=list(p),outcomes=results[p],primary_ties=len(winners)))

tariffs=[8,3,7,6,2,9,4,1,5,10,3,6]
patterns=[]
for bits in product((0,1),repeat=12):
    if sum(bits)!=5 or any(all(bits[(i+j)%12] for j in range(3)) for i in range(12)): continue
    if sum(b and not bits[i-1] for i,b in enumerate(bits))!=3: continue
    bills=[sum(b*tariffs[(i+s)%12] for i,b in enumerate(bits)) for s in [-1,0,1]]
    patterns.append((max(bills),sum(bills),''.join(map(str,bits)),bills))
best=min(patterns)
case('NEXT-RM-BRAID-INDEX-BOUND-WHOLE78-001','KILN-TARIFF',
     '陶窑按 12 个时段循环，时段 0 至 11 电价为 '+str(tariffs)+'。选择一个 12 位开停串，恰有 5 位为 1；按环形计恰有 3 段连续的 1，每段最多 2 位。计费表整体偏移 s，可能值为 −1、0、1，时段 i 开机收取价格表第 (i+s) mod 12 项。选使三种账单的最大值最小的串；并列时依次选账单之和较小者、从时段 0 开始字典序较小者，0 排在 1 前。输出开停串（schedule）、按 s 顺序的三种账单（bills）和仅按第一准则并列的开停串数（primary_ties）。',
     dict(schedule=best[2],bills=best[3],primary_ties=sum(r[0]==best[0] for r in patterns)))

batches=[(-7,8),(-4,6),(-9,13),(-2,4),(-8,7),(-5,9)]
def funding(order):
    balance=low=0
    for step,i in enumerate(order):
        balance+=batches[i][0];low=min(low,balance)
        if step:balance+=batches[order[step-1]][1]
    return -low
orders={p:funding(p) for p in permutations(range(6)) if p.index(0)<p.index(3) and p.index(4)<p.index(2)}
fund=min(orders.values());available=sorted(p for p,v in orders.items() if v==fund)
case('NEXT-RM-MAXIMIN-CLONE-GUARANTEE-WHOLE83-001','DELAYED-REBATES',
     '展台按某顺序安装六批部件，编号从 0 起。各批的（开工支出负数，完工返款正数）为 '+str(batches)+'。0 要在 3 前，4 要在 2 前。每一步先支付当前批开工款，再收到前一批返款；最后一批的返款在所有支出结束后到账。任何时刻余额必须非负。输出可行排序所需的最少初始资金（fund）、达到此值的排序数（count）、其中字典序最小的编号数组（order）。',
     dict(fund=fund,count=len(available),order=list(available[0])))

masks=['101101','011010','110111','001111','101010','010011','111000','001001']
def word(bits):
    return ''.join(str(sum(int(a)*b for a,b in zip(mask,bits))%2) for mask in masks)
obs='1?01?100'
ranking=defaultdict(list)
for b in product((0,1),repeat=6):
    c=word(b);ranking[sum(x!='?' and x!=y for x,y in zip(obs,c))].append(''.join(map(str,b)))
near=ranking[min(ranking)]
case('NEXT-RM-BRAID-INVARIANT-WHOLE88-001','ERASED-RECEIPT',
     '打孔机把 6 位信息编码为 8 位校验条。下面每个掩码依次对应一位输出：'+', '.join(masks)+'。取信息中掩码为 1 的位置做异或，最左位对应最左位。残片读作 '+obs+'，问号无记录。按已读位与编码不符的个数衡量代价。输出最小代价（distance）、达到此代价的信息串个数（count）、其中字典序最小的信息串（first），以及逐位置共识（consensus，一致填该位，不一致填问号）。',
     dict(distance=min(ranking),count=len(near),first=min(near),consensus=''.join(col[0] if len(set(col))==1 else '?' for col in zip(*near))))

if __name__ == '__main__':
    from additional import build
    build(case)
    print(json.dumps(cases,ensure_ascii=False,indent=2))

