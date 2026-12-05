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

def splice():
    strings=['ABBABA','BAAABB','ABBAAB','BABABA']
    toll=[[0,2,4,1],[3,0,1,3],[2,4,0,1],[4,1,3,0]]
    # Interleave sources. Local order fixed. Optimize switching plus pattern occurrence penalty.
    pats=['ABBA','BAB','AAB'];cost=[5,2,3]
    @cache
    def opt(ix,prev,last,mask):
        if sum(ix)==sum(map(len,strings)):return (0,1,'') if mask==7 else (10**8,0,'')
        score=10**8;num=0;word=None
        for j,s in enumerate(strings):
            if ix[j]==len(s):continue
            c=s[ix[j]];z=list(ix);z[j]+=1;tail=last+c
            hit=[k for k,t in enumerate(pats) if tail.endswith(t)]
            new=mask
            for k in hit:new|=1<<k
            v,count,rep=opt(tuple(z),j,tail[-3:],new);v+=sum(cost[k] for k in hit)+(0 if prev==4 else toll[prev][j])
            if not count:continue
            w=str(j)+rep
            if v<score:score=v;num=count;word=w
            elif v==score:num+=count;word=min(word,w)
        return score,num,word or ''
    val,num,word=opt((0,0,0,0),4,'',0)
    prof=[]
    for j in range(4):
        ix=[0]*4;ix[j]=1;prof.append(opt(tuple(ix),j,strings[j][0],0)[0])
    task('four-stream-splice','RM','四路档案的有序拼接',f'四路记录从 0 编号，字符序列依次 {strings}。每步任选一路读下一个字符，各路内部顺序固定，必须读完。若从 i 路切换到 j 路，付给定表的费用（行 i 列 j）{toll}，第一步免费。对输出字符流，每次出现连续子串 ABBA、BAB、AAB 分别另付 5、2、3，所有出现均计且可重叠。只有三种子串各出现至少一次的计划合法。填 minimum（最低总费用）、count（最低费计划数，路径按来源路号区分）、word（最优路号串的字典序最小者，固定 24 位）、first（按 0…3 依次固定第一步来源，其余步骤最优的四个费用）。',[p('minimum',val,20),p('count',num,20),p('word',word,35),p('first',prof,25)])

if __name__=="__main__":
    splice()
