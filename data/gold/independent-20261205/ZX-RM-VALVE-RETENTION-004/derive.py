from itertools import product, permutations, combinations
from collections import Counter, defaultdict
from fractions import Fraction as F
from functools import cache
from pathlib import Path
import runpy, random
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def locks():
    # Enumerate shortest successful open-loop control sequences on a beliefs automaton with one retained command.
    r=random.Random(9751);n=8
    for trial in range(300):
        tr=[[r.randrange(n) for i in range(n-1)]+[7] for _ in range(3)]
        start=frozenset((u,0,-1) for u in [0,1,3,5,6])
        @cache
        def step(state,a):
            s=set()
            for u,used,last in state:
                s.add((tr[a][u],used,a))
                if not used and last>=0 and a!=last:s.add((tr[last][u],1,a))
            return frozenset(s)
        states={start:(1,'')};hist=[]
        for depth in range(1,14):
            nxt={};success=0;lex=None
            for S,(count,word) in states.items():
                for a in range(3):
                    t=step(S,a);wd=word+str(a)
                    if all(u==7 for u,k,l in t):
                        success+=count
                        if lex is None or wd<lex:lex=wd
                    pr=pairs=nxt.get(t,(0,wd));nxt[t]=(pr[0]+count,min(pr[1],wd))
            hist.append(success);states=nxt
            if success and depth>=9 and success<=150:break
            if success or len(nxt)>16000:break
        if success and 9<=depth<=13 and success<=150:break
    else:raise ValueError('no control')
    avoid=[]
    for ban in range(3):
        ns={start};found=None
        for k in range(1,depth+4):
            ns={step(s,a) for s in ns for a in range(3) if a!=ban}
            if any(all(u==7 for u,_,_ in s) for s in ns):found=k;break
        avoid.append(found)
    task('valve-retention','RM','执行器误重放后的同步控制',f'八态阀编号 0–7，7 吸收。三条命令 0、1、2 对旧状态 0–7 的转移数组为 {tr}；启动时可能为 0、1、3、5、6。控制器只发送事先固定的命令串，完全没有读回。一次完整执行中，可以有至多一次故障：若当前下发命令与上一条下发命令不同，可以执行上一条命令代替当前命令。首条绝不出错。要求所有初态、所有故障位置、全程正常都停在 7。给最短长度 length、该长度的全部有效命令串数 count、字典序最小有效串 word（保留前导零）。再依次禁用命令 0、1、2 后，给各自最短成功长度 without；若在 length+3 步内仍无解则填 null。',[p('length',depth,20),p('count',success,20),p('word',lex,30),p('without',avoid,30)])

if __name__=="__main__":
    locks()
