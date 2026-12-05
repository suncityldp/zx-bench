"""Independent replacement cases for additional source-text matches."""
from collections import Counter, defaultdict
from fractions import Fraction
from itertools import combinations, permutations, product
from math import comb

def build(case):
    # Maintenance logs. Assignment, routing and inspection are separate observations.
    clocks = [(v,w) for v,w in product(range(7),repeat=2) if 4<=v+w<=6 and 0<=v-w<=2]
    means=[Fraction(10+v,4+w) for v,w in clocks]
    case('NEXT-KS-CERAMIDE-MEASUREMENT-WHOLE116-001','UNPAIRED-READINGS',
         '冷柜诊断单给出整数读数补偿 v、w，各在 0 至 6 内。可靠的联合约束只有 4≤v+w≤6 和 0≤v−w≤2。校准指标为 (10+v)/(4+w)。工程师声称指标必定至少为 2。求一致的读数对数量（count）、指标最小及最大值（low、high，最简分数字符串，整数写成如 "2"），以及使这项声称不成立的读数对个数（exceptions）。',
         dict(count=len(clocks),low=str(min(means)),high=str(max(means)),exceptions=sum(r<2 for r in means)))

    lattice=[(x,y) for x,y in product(range(-9,10),repeat=2) if 3*x+2*y<=13 and 2*x-y>=-4 and x+2*y>=2 and (x-y)%3==1]
    distances=Counter((2*x-7)**2+(2*y-9)**2 for x,y in lattice)
    limit=min(distances)
    case('NEXT-RM-PROJECTION-FEASIBILITY-WHOLE33-001','SURVEY-GRID',
         '勘测方格的整数坐标 x、y 都在 −9 至 9 内。可放置中继标志的位置须满足 3x+2y≤13，2x−y≥−4，x+2y≥2，且 x−y 除以 3 的非负余数为 1。对观测点 (7/2,9/2)，给出可行点总数（count），最小平方距离的四倍（four_d2），全部最近可行点（nearest，按 x 再 y 升序的坐标数组），以及严格次小平方距离的四倍（next_four_d2）。',
         dict(count=len(lattice),four_d2=limit,nearest=[list(p) for p in lattice if (2*p[0]-7)**2+(2*p[1]-9)**2==limit],next_four_d2=sorted(distances)[1]))

    paths=[(1,3,4),(0,2,5),(0,1,4),(2,3,5),(0,4,5),(1,2,3),(2,4,5)]
    caps=[2,2,2,1,2,2];values=[8,7,8,10,6,9,8]
    def optimize(limit):
        sol=[]
        for flags in product((0,1),repeat=len(paths)):
            if all(sum(f for f,route in zip(flags,paths) if j in route)<=c for j,c in enumerate(limit)):
                sol.append((sum(f*v for f,v in zip(flags,values)),''.join(map(str,flags))))
        best=max(v for v,b in sol);opts=sorted(b for v,b in sol if v==best)
        return best,opts
    base,opt=optimize(caps);upgrades=[optimize([c+(k==i) for k,c in enumerate(caps)])[0] for i in range(6)]
    case('NEXT-RM-FLOW-P1-001','COURIER-RESERVATIONS',
         '七张不可拆分的预约单按 0 至 6 编号。每张单在列出的三个站台各占一个名额，站台组依次为 '+str(paths)+'，各单收益为 '+str(values)+'。站台 0 至 5 的容量为 '+str(caps)+'。求原容量的最高收益（value）、最优接单方案个数（count）、按单号的字典序最小最优 0/1 串（first），再分别只给一个站台增容 1，按站号给出六次最高收益（upgrade_values）。',
         dict(value=base,count=len(opt),first=opt[0],upgrade_values=upgrades))

    load=[4,1,6,2,5,3]
    def battery(seq):
        v=2;spilled=0;short=0
        for d in seq:
            raw=v+3-d;spilled+=max(0,raw-4);short+=max(0,-raw);v=max(0,min(4,raw))
        return short,spilled,v
    result=[battery(load[i:]+load[:i]) for i in range(len(load))]
    case('NEXT-MX-MARKOV-ALL-START-MOMENTS-001','BATTERY-ROTATIONS',
         '六班抽水的用电量循环为 '+str(load)+'。任取一班为起点，初始电池有 2 单位，上限 4。每班先把 3 单位发电和电池合并满足当班需求，剩余才存入电池，超出上限记为弃电，不足记为缺电。做满六班即停。按起点 0 至 5 依次给出总缺电（shortages）、总弃电（spills）、末电量（finals）。再给出三个数值（总缺电、总弃电、末电量）取值不同的三元组个数（distinct）。',
         dict(shortages=[x[0] for x in result],spills=[x[1] for x in result],finals=[x[2] for x in result],distinct=len(set(result))))

    # Perfectly shuffled deck without replacement. Stopping and final imbalance are correlated.
    ticket='AAABBBCC';rows=sorted(set(permutations(ticket)))
    def evaluate(row):
        freq=Counter()
        for i,c in enumerate(row,1):
            freq[c]+=1
            if len(freq)==3 and max(freq.values())>=2:
                return i,freq['A']-freq['B']
    hist=Counter(evaluate(s) for s in rows);mu=sum(t*n for (t,d),n in hist.items())
    end=[n for (t,d),n in hist.items() if t>=5]
    case('NEXT-MX-MARKOV-REDIRECT-INTERVENTION-001','TICKET-STOPPING',
         '把三张 A、三张 B、两张 C 均匀洗牌，从前向后翻。第一次三类均出现且有一类至少出现两张时停。记停时为 T，已翻 A 数减 B 数为 D。填入 T 的期望（mean）、条件概率 P(D=0 | T≥5)（conditional），两个数均写成最简分数字符串；再给出各种不同字母序列里 T=4、5、6、7、8 的序列数数组（histogram），相同字母不区分。',
         dict(mean=str(Fraction(mu,len(rows))),conditional=str(Fraction(sum(n for (t,d),n in hist.items() if t>=5 and d==0),sum(end))),histogram=[sum(n for (t,d),n in hist.items() if t==k) for k in range(4,9)]))

    bridges=[(0,1),(1,2),(2,3),(3,4),(4,0),(0,2),(1,3)]
    hist=Counter()
    for flags in product((0,1),repeat=len(bridges)):
        group=[{i} for i in range(5)]
        for on,(i,j) in zip(flags,bridges):
            if on:
                joined=group[i]|group[j]
                for v in joined:group[v]=joined
        if len(group[0])==5:hist[sum(flags)]+=1
    case('NEXT-RM-ORBITAL-CHROMATIC-ROOTS-WHOLE91-001','FLOOD-BRIDGES',
         '五个岛之间有七座无向桥，连接的岛号依次为 '+str(bridges)+'。每桥独立以 2/3 概率可通行。给出恰有 4、5、6、7 座桥通行且五岛连通的通行桥集合数（counts，按此顺序），以及已知五岛连通时恰有 5 座桥通行的条件概率（conditional，最简分数字符串）。',
         dict(counts=[hist[i] for i in range(4,8)],conditional=str(Fraction(hist[5]*2**5,sum(n*2**i for i,n in hist.items())))))

    a=[2,5,1,3,4,2,5,1]
    opt=[]
    for b in combinations(range(1,8),3):
        runs=[sum(a[i:j]) for i,j in zip((0,*b),(*b,8))]
        opt.append((max(runs),sum(t*t for t in runs),b,runs))
    top=min(opt)
    case('NEXT-MX-PERMUTATION-FORBIDDEN-AUDIT-001','BINDERY-SPLITS',
         '装订机按顺序处理八叠纸，厚度为 '+str(a)+'。在相邻纸叠间切三刀，得到四个非空连续分册，不能重排。先最小化最厚分册厚度，再最小化四册厚度的平方和，最后取切点字典序最小的解。切点表示已用掉的纸叠数。给出三个切点（cuts）、按原顺序的四册厚度（loads）、只按第一准则达到最优的切法数（primary_ties）。',
         dict(cuts=list(top[2]),loads=top[3],primary_ties=sum(x[0]==top[0] for x in opt)))

    # Discrete calibration with a single common uncertainty state.
    bets=[(3,-1,2),(-2,4,1),(1,2,-1),(-1,0,5)]
    portfolios=[]
    for v in product(range(7),repeat=4):
        if sum(v)!=6 or max(v)>3:continue
        totals=[sum(y*p[j] for y,p in zip(v,bets)) for j in range(3)]
        portfolios.append((min(totals),sum(totals),v,totals))
    gain=max(t[0] for t in portfolios);avg=max(t[1] for t in portfolios if t[0]==gain)
    best=min((t for t in portfolios if t[0]==gain and t[1]==avg),key=lambda x:x[2])
    case('NEXT-O803-RM-CN-018','RESERVE-MIX',
         '同一批六个标准托盘须分配到四种储藏方式，每种最多三个。全年三种天气之一对全部托盘同时生效。四种方式每个托盘对应三种天气的净节省为 '+str(bets)+'。先最大化最差天气的总节省，再最大化三种总节省之和，仍并列取四种分配数量的字典序最小者。输出分配（mix）、三种天气的总节省（values）、只按第一目标并列最优的分配数（primary_ties）。',
         dict(mix=list(best[2]),values=best[3],primary_ties=sum(t[0]==gain for t in portfolios)))

    # Noncommuting transformations, evaluated on the entire state space.
    def move(s,c):
        x,y=s
        return ((x+y)%5,y) if c=='A' else (x,(x+2*y)%5)
    def image(word):
        states=list(product(range(5),repeat=2))
        for c in word:states=[move(s,c) for s in states]
        return tuple(states)
    classes=Counter(image(w) for w in set(permutations('AAABBB')))
    target=image('ABABAB')
    case('NEXT-RM-SAGE-MODULE-SEMANTICS-WHOLE84-001','DIAL-PROGRAMS',
         '两个五档表盘的状态为 (x,y)，算术模 5。操作 A 同时更新到 (x+y,y)，B 同时更新到 (x,x+2y)。用三个 A、三个 B 拼成六步程序，从左向右执行。只有对全部 25 个初态作用相同才算等价。求等价类数量（classes）、最大等价类中不同操作串数量（largest），以及与 ABABAB 等价的所有操作串的字典序列表（target）。',
         dict(classes=len(classes),largest=max(classes.values()),target=sorted({''.join(w) for w in permutations('AAABBB') if image(w)==target})))

    rules=[(1,4),(2,8),(4|8,16),(16|1,32),(32,2),(8|32,1)]
    def close(mask):
        while True:
            n=mask
            for need,add in rules:
                if mask&need==need:n|=add
            if n==mask:return n
            mask=n
    minimal=[i for i in range(64) if close(i)==63 and all(close(i^(1<<j))!=63 for j in range(6) if i>>j&1)]
    case('NEXT-RM-NATURAL-LOGIC-PROJECTION-WHOLE86-001','STAMP-CLOSURE',
         '集章册有 ABCDEF 六种印章，规则会重复触发，印章一经获得永久保留。规则为 A 给 C，B 给 D，C 和 D 同时具备给 E，E 和 A 同时具备给 F，F 给 B，D 和 F 同时具备给 A。哪些初始印章集合能最终集齐，且去掉其中任意一枚初始章就无法集齐？输出所有这些极小集合（minimal，每个集合内部字母升序拼接，再按字符串字典序排列），并输出 64 种初始集合中最终集齐的数量（successful）和不同最终集合的数量（closures）。',
         dict(minimal=sorted(''.join(c for j,c in enumerate('ABCDEF') if i>>j&1) for i in minimal),successful=sum(close(i)==63 for i in range(64)),closures=len({close(i) for i in range(64)})))

    text='abacabbacaba';cost=[5,2,4,3,7,1,6,3,2,4,1,5]
    targets=['aca','bab','caba'];eligible=[]
    for i in range(1<<len(text)):
        rest=''.join(v for j,v in enumerate(text) if not i>>j&1)
        if any(x in rest for x in targets):continue
        deleted=[j for j in range(len(text)) if i>>j&1]
        eligible.append((sum(cost[j] for j in deleted),len(deleted),deleted,rest))
    best=min(eligible)
    case('NEXT-RM-SUBSTRING-QUERY-REGIMES-WHOLE89-001','RIBBON-CUTS',
         '印字纸带为 abacabbacaba。删除任意位置后左右拼接，最后不能含连续子串 aca、bab 或 caba。各位置 0 到 11 的删除代价为 '+str(cost)+'。先最小化总代价，再最小化删除位置个数，最后取升序删除位置数组中字典序最小者。给出代价（cost）、删除位置（deleted）、余串（remainder）、仅按总代价并列最优的删除集合数（primary_ties）。',
         dict(cost=best[0],deleted=best[2],remainder=best[3],primary_ties=sum(r[0]==best[0] for r in eligible)))

    transitions=[(1,2),(3,1),(1,4),(4,0),(2,3)]
    def word_end(start,w):
        for k in w:start=transitions[start][int(k)]
        return start
    def traverse():
        frontier={tuple(range(5)):['']}
        for depth in range(1,32):
            ne=defaultdict(list)
            for state,words in frontier.items():
                for k in '01':
                    new=tuple(sorted({transitions[j][int(k)] for j in state}))
                    ne[new].extend(w+k for w in words)
            found=sorted(w for state,words in ne.items() if len(state)==1 for w in words)
            if found:return found
            frontier=ne
    words=traverse()
    case('NEXT-RM-IA-FIXPOINT-ORDER-WHOLE90-001','ROTARY-RESET',
         '旋转标牌可能处于 0 至 4 任意一态。每按一次 0 或 1，当前态按表切换。按当前态从 0 至 4，(按0后，按1后) 分别为 '+str(transitions)+'。维修员看不到中途状态，须用固定按键串使所有初态结束在同一态。给出最短长度（length）、此长度的复位串数量（count）、字典序最小的复位串（first）和该串的结束态（final）。',
         dict(length=len(words[0]),count=len(words),first=words[0],final=word_end(0,words[0])))

