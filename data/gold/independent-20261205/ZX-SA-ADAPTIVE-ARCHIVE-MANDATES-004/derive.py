import itertools
from collections import Counter
from fractions import Fraction
import json
from pathlib import Path
import json
def p(key,value,weight,core=True):
    return (key,[value],weight,core)
def task(name,tag,title,prompt,terms):
    print(json.dumps([dict(key=k,options=v,weight=w,core=c) for k,v,w,c in terms],ensure_ascii=False))

def adaptive_room():
    # Fixed independent business records, prior to either model's answer.
    roster=[[0,1,3,5,7],[0,2,3,4,6,7],[0,1,2,4,5],[1,2,3,4,6,7],[0,1,4,5,6,7],[0,2,3,5,6],[1,2,3,4,5,6],[0,2,4,5,6,7]]
    groups=['AB','BD','AC','CD','AD','BC','ABC','ABD']
    mandates=[
        (0,1,2,'A','B',4), (2,3,4,'B','C',6), (4,6,0,'C','D',8),
        (1,5,7,'A','D',5), (3,7,0,'D','A',7), (5,2,4,'B','A',3),
        (0,6,3,'C','B',9), (4,1,5,'A','C',4), (6,7,2,'D','B',6),
        (3,5,1,'B','D',8), (7,0,6,'A','B',7), (2,4,7,'D','C',5)]
    # A proxy may authorize an absent signer for exactly the listed role and desk.
    delegates={(0,'A'):6,(1,'C'):2,(2,'B'):3,(2,'C'):3,(3,'D'):7,(4,'D'):1,(5,'C'):0,(5,'B'):1,(6,'A'):5,(7,'B'):4}
    suspended={2,5};conflicts={(0,4),(1,7),(3,6)}
    def effective(person,role):
        if person not in suspended:return person if role in groups[person] else None
        proxy=delegates.get((person,role))
        return proxy if role in groups[person] and proxy is not None and proxy not in suspended and role in groups[proxy] else None
    results=[]
    for actors in itertools.permutations(range(8)):
        if any(a not in roster[i] for i,a in enumerate(actors)):continue
        if (actors[1]+actors[3]+actors[5])%3!=2 or (actors[0]+actors[4]+actors[6])%2!=1:continue
        yes=[]
        for a,b,owner,x,y,_ in mandates:
            left=effective(actors[a],x);right=effective(actors[b],y)
            yes.append(left is not None and right is not None and left!=right and actors[owner] not in (left,right) and tuple(sorted((left,right))) not in conflicts)
        results.append((actors,tuple(yes)))
    N=len(results);counts=[sum(row[i] for _,row in results) for i in range(len(mandates))]
    def gain(rows):
        return len(rows)*sum(req[-1] for k,req in enumerate(mandates) if all(bits[k] for _,bits in rows))
    def split(rows,seat):
        buckets={}
        for row in rows:buckets.setdefault(row[0][seat],[]).append(row)
        return buckets
    values=[];policies=[]
    for first in range(8):
        policy={};value=0
        for actor,branch in split(results,first).items():
            options={second:sum(gain(leaf) for leaf in split(branch,second).values()) for second in range(8) if second!=first}
            maximum=max(options.values());policy[actor]=min(i for i,v in options.items() if v==maximum);value+=maximum
        values.append(value);policies.append(policy)
    first=values.index(max(values))
    doc='市档案馆要决定十二批馆藏数字底片能否交给受托修复室。交接单上只有八个签字席的席号，排班簿受潮，席号与实际人员的对应关系遗失。权限审计必须同时满足两份不同职能的签字，排除利益冲突，并保证档案责任人没有给自己放行。\n'
    doc+='席号与人号均为0至7，每人只占一个席。按席号顺序，各席可能到场的人号为 '+json.dumps(roster)+'。两笔独立点名校验：席1、3、5的人号相加除以3余2；席0、4、6的人号相加为奇数。以下每一套符合这三项记录的排班同样可能。\n'
    doc+='人0到7的在册资质依次为 '+json.dumps(groups)+'。人2和5因借调暂不能签字。其余人员如有被要求的资质，亲自签字。借调人员必须自己具备该资质，且有该资质的一次性代签登记、代签人在岗并同具该资质，方可由代签人出面；严禁二次转委托。登记 (原人,资质,代签人) 为 '+str([(a,x,b) for (a,x),b in delegates.items()])+'。\n'
    doc+='按批号0至11，记录为 (首签席,复核席,档案责任人所在席,首签所需资质,复核所需资质,交付价值) '+str(mandates)+'。一次放行须取得两名不同实际签字人，且均不得是责任人；利益冲突的无序人号对(0,4)、(1,7)、(3,6)也不得共同签署。责任人始终按原排班识别。\n'
    doc+='给出排班总数 rosters，各批可放行的排班数 grant0 至 grant11。档案员可以依次揭示两个不同席位的实际人号。第一席提前选定，第二席可根据第一席实际坐的人临场选择。两次揭示后，只发出在所有剩余可能排班中都获授权的批次，交付总价值取这些批次价值之和；不同批次可重复使用签字人。\n'
    doc+='请给审计员一份可以执行的方案。对每一个指定首席 i，给出后续采用最佳策略时的期望交付总价值乘以有效排班数，用字段 start0 至 start7。给出期望最高的首席 firstSeat。如果同值，一律选席号最小的。对最优首席上每个可能的人号 j，用字段 after0 至 after7 给出看到人 j 后该查的第二个席号；同值同样选席号最小的，不可能出现的人填 -1。'
    terms=[p('rosters',N,4,False)]+[p('grant'+str(i),n,2) for i,n in enumerate(counts)]
    terms += [p('start'+str(i),v,5) for i,v in enumerate(values)]+[p('firstSeat',first,8)]+[p('after'+str(a),policies[first].get(a,-1),3) for a in range(8)]
    task('adaptive-archive-mandates','SA','档案修复交接：两轮签批核查',doc,terms)

if __name__=="__main__":
    adaptive_room()
