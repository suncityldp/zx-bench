from pathlib import Path
from fractions import Fraction
from decimal import Decimal, InvalidOperation
import json,math,sys,xml.etree.ElementTree as ET
from collections import Counter
def grade(task,gold,source):
    p=task['instance'];panels=p['panels'];kind=p['kind'];re=ET.fromstring(source);svg='{http://www.w3.org/2000/svg}';els=list(re);palette=['#356cb5','#cd684b','#1c836e']
    if re.tag!=svg+'svg' or set(re.attrib)-{'viewBox','width','height','version'} or any(e.tag!=svg+'rect' or list(e) or set(e.attrib)-{'id','x','y','width','height','fill'} for e in els):raise ValueError('SVG profile')
    def nums(e,attrs):return [float(e.attrib[k]) for k in attrs.split()]
    W,H=nums(re,'width height');canvas=[float(x) for x in re.attrib['viewBox'].replace(',',' ').split()]
    if not all(math.isfinite(v) and v.is_integer() and v>0 for v in [W,H]) or canvas!=[0,0,W,H]:raise ValueError('canvas')
    import re as regex
    def color(value):
        s=value.strip().lower()
        if s=='white':return '#ffffff'
        if regex.fullmatch(r'#[0-9a-f]{3}',s):return '#'+''.join(c*2 for c in s[1:])
        m=regex.fullmatch(r'rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)',s)
        return '#'+''.join(format(int(i),'02x') for i in m.groups()) if m else s
    keys=[e.get('id') for e in els];ix={k:i for i,k in enumerate(keys)};by={e.get('id'):e for e in els}
    expected={n for s in panels for n in [s['id'],*(s['id']+'-'+str(i) for i in range(3))]}
    counts=Counter(keys)
    ok=set(keys)<=expected and all(counts[s['id']]==1 for s in panels)
    rects=[];fidelity=0
    for s in panels:
        key=s['id'];box=by.get(key)
        if counts[key]!=1:ok=False;continue
        x,y,w,h=nums(box,'x y width height');rects.append((x,y,w,h));inside=x>=0 and y>=0 and w>0 and h>0 and x+w<=W and y+h<=H and all(z.is_integer() for z in (x,y,w,h))
        if kind=='mosaic':legal=(W==p['stripWidth'] and sorted((w,h))==sorted(s['sides']))
        else:legal=(W==p['side']*p['cellWidth'] and H==p['side']*p['cellHeight'] and w==p['cellWidth'] and h==p['cellHeight'] and x%w==y%h==0)
        ok=ok and inside and legal
        correct=inside and color(box.get('fill',''))=='#ffffff'
        for k,v in enumerate(s['values']):
            bar=key+'-'+str(k);node=by.get(bar)
            if counts[bar]!=1:correct=False;continue
            if not correct:continue
            try:
                geometry=[Decimal(node.attrib[name]) for name in ('x','y','width','height')]
            except (KeyError,InvalidOperation):
                correct=False
                continue
            # The inclusive tolerance applies to the submitted decimal, before binary rounding.
            left,top,width,height=map(Decimal,(x,y,w,h))
            target=[left+width/10,top+(2*k+1)*height/8,width*v*2/25,height/10]
            tol=Decimal('0.0001')
            correct=ix[bar]>ix[key] and color(node.get('fill',''))==palette[k] and all(
                value.is_finite() and expected-tol<=value<=expected+tol
                for value,expected in zip(geometry,target))
        fidelity+=int(correct)
    for i,(x,y,w,h) in enumerate(rects):
        if any(max(x,a)<min(x+w,a+c) and max(y,b)<min(y+h,b+d) for a,b,c,d in rects[:i]):ok=False
    measured=None;score=Fraction()
    if ok:
        if kind=='hall-ledger':
            slots=[int(y//h)*p['side']+int(x//w) for x,y,w,h in rects]
            installed={s['id']:slot for s,slot in zip(panels,slots)}
            ok=all(installed[k]==v for k,v in p['anchors'].items())
            tables={k:[[0]*4 for _ in v] for k,v in p['totals'].items()}
            for s,slot in zip(panels,slots):
                i,j=divmod(slot,p['side'])
                for key,idx in (('row',i),('column',j),('zone',p['zoneMap'][slot])):
                    for k,v in enumerate(s['loads']):tables[key][idx][k]+=v
            columns=[[actual[k]==expected[k] for key,v in p['totals'].items() for actual,expected in zip(tables[key],v)] for k in range(4)]
            complete=sum(all(v) for v in columns);equal=sum(sum(v) for v in columns);total=sum(len(v) for v in columns)
            measured={'reconciledColumns':complete,'correctCells':equal,'totalCells':total,'anchorsCorrect':ok}
            if ok:score=(20*Fraction(equal,total)+10*complete+20*(complete==4))/80
        elif kind=='mosaic':measured=int(H);score=Fraction(gold['height'],measured)
        else:
            pos=[(int(x//w),int(y//h)) for x,y,w,h in rects]
            measured=max(sum(f*(abs(pos[i][0]-pos[j][0])+abs(pos[i][1]-pos[j][1])) for i,j,f in rows) for rows in p['routes'])
            score=max(Fraction(),min(Fraction(1),Fraction(p['baselineWorst']-measured,p['baselineWorst']-gold['referenceWorst'])))
    points=float(80*score+Fraction(20*fidelity,len(panels)))
    return dict(state='normal_scored',score=points,businessScore=points,layoutMeasured=measured,layoutFeasible=ok,correctPanels=fidelity,panels=len(panels),core_solved=ok and score==1)
if __name__=='__main__':
    public,gold,answer,out=map(Path,sys.argv[1:])
    try:v=grade(json.loads(public.read_bytes()),json.loads(gold.read_bytes()),answer.read_bytes())
    except (ET.ParseError,KeyError,TypeError,ValueError,OverflowError):
        v=dict(state='normal_scored',score=0,businessScore=0,core_solved=False,layoutFeasible=False,error='invalid_svg')
    with out.open('x',encoding='utf8') as f:json.dump(v,f,ensure_ascii=False)

