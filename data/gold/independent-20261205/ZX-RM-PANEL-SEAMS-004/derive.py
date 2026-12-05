from itertools import product, combinations, permutations
from collections import Counter, defaultdict
from pathlib import Path
from fractions import Fraction as F
from functools import cache
import random, runpy, math
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def tiling():
    # Count equally likely tilings (not orientations that produce the same occupied cells).
    R,C=5,6;holes={(0,0),(2,3),(4,5)};board={(i,j) for i in range(R) for j in range(C)}-holes
    pieces=set()
    for i,j in board:
        for shape in [((0,0),(0,1),(0,2)),((0,0),(1,0),(2,0)),((0,0),(1,0),(0,1)),((0,0),(1,0),(1,1)),((0,0),(0,1),(1,1)),((0,1),(1,0),(1,1))]:
            sq=frozenset((i+a,j+b) for a,b in shape)
            if sq<=board:pieces.add(sq)
    # Bottom-left of the bounding box may be a hole: enumerate all missing-corner orientations from every box.
    for i in range(R-1):
        for j in range(C-1):
            box={(i,j),(i+1,j),(i,j+1),(i+1,j+1)}
            for h in box:
                sq=frozenset(box-{h})
                if sq<=board:pieces.add(sq)
    cells=sorted(board);ix={c:i for i,c in enumerate(cells)};maps={sum(1<<ix[c] for c in piece):piece for piece in pieces}
    groups={i:[m for m in maps if m>>i&1] for i in range(len(cells))}
    def cover(s):
        if not s:yield ();return
        i=(s&-s).bit_length()-1
        for m in groups[i]:
            if m&s==m:
                for x in cover(s^m):yield (m,*x)
    cut=[((i,j),(i,j+1)) for i in range(R) for j in range(C-1) if (i,j) in board and (i,j+1) in board]+[((i,j),(i+1,j)) for i in range(R-1) for j in range(C) if (i,j) in board and (i+1,j) in board]
    inc={m:sum((1<<j) for j,(a,b) in enumerate(cut) if a in shape and b in shape) for m,shape in maps.items()}
    def straight(m):
        z=maps[m];return len({a for a,b in z})==1 or len({b for a,b in z})==1
    rows=[(sum(straight(m) for m in tiles),sum(inc[m] for m in tiles)) for tiles in cover((1<<len(cells))-1)]
    hist=Counter(s for s,mask in rows);measures=[]
    for i,j in combinations(range(len(cut)),2):
        bins=defaultdict(Counter)
        for k,mask in rows:bins[mask>>i&1,mask>>j&1][k]+=1
        measures.append(((sum(sum(c.values())-max(c.values()) for c in bins.values()),max(map(len,bins.values()))),[i,j]))
    best=min(v for v,o in measures);win=[ij for v,ij in measures if v==best]
    task('panel-seams','RM','遮挡铺板的接缝辨识','5 行6列板坐标均从0起，缺格 (0,0),(2,3),(4,5)。每块盖板恰盖三个共边连通的方格，可为直条或L形，任意旋转，完全覆盖剩余格且不重叠。相同分块只计一次。目标是直条盖板数 K，所有分块等概率。可预先挑两条相邻格公共边，读出两侧是否属于同一盖板。边号依次从0起：先遍历所有左右相邻对，按左格行、列字典序；再遍历所有上下相邻对，按上格行、列字典序。两端均存在才编号。先最小化按两读数作最优猜 K 后猜错的分块总数，再最小化最坏读数下 K 的可能取值数。填 hist（按 K 升序列 [K,分块数]，只列非零）、objective、count（最优边对数）和全部最优 pairs（每对编号升序，清单升序）。',[p('hist',[[k,hist[k]] for k in sorted(hist)],25),p('objective',list(best),25),p('count',len(win),10,False),p('pairs',win,40)])

if __name__=="__main__":
    tiling()
