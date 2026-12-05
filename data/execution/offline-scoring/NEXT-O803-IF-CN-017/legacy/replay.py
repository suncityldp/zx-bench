import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

# (regular/fallback, priority, ingredient)
MEALS={
 'R1':('regular',1,'rice'), 'R2':('regular',2,'oats'), 'R3':('regular',3,'corn'),
 'F1':('fallback',3,'beans'), 'F2':('fallback',5,'tofu'), 'F3':('fallback',0,'lentils')
}
CASES=[
 ('T01','R1 R2 F1 F2','live','-','-',False),
 ('T02','R1 R2 F1 F2','copy','-','-',False),
 ('T03','R1 R2 F1 F2','live','R2','-',False),
 ('T04','R1 R2 F1 F2','live','R2','-',True),
 ('T05','R1 R2 F1 F2','copy','R2','-',False),
 ('T06','R2 F2 R3 F1','live','F2','beans',False),
 ('T07','R2 F2 R3 F1','copy','F2','beans',True),
 ('T08','R1 R3 F1 F2','copy','-','rice',False),
 ('T09','R1 R2 F1','live','F1','lentils',False),
 ('T10','R1 R3 F2','live','R2','tofu',True),
 ('T11','R2 R1 F2 F1 F3','copy','-','lentils',True),
 ('T12','R3 R2 F1 F2','copy','F1','beans',False),
]

def plan(name, records, mode, arrival, soldout, undo, folder):
    options=records.split()
    report=folder/'menu.json'
    report.write_text(json.dumps({'regular':'previous-r','fallback':'previous-f'}),encoding='utf-8')
    def rank(k):
        if k==arrival:
            options.append('F3')
            if undo:
                options.pop()
        _,base,_=MEALS[k]
        return base-4 if k=='F2' and 'R1' in options else base
    state='released'
    try:
        if mode=='live':
            options.sort(key=rank)
            ordered=options
        else:
            ordered=sorted(options,key=rank)
        winners={}
        for k in ordered:
            purpose,_,ingredient=MEALS[k]
            if ingredient!=soldout:
                winners.setdefault(purpose,k)
        if len(winners)==2:
            report.write_text(json.dumps(winners),encoding='utf-8')
        else:
            state='held'
    except ValueError:
        state='held'
    return {'id':name,'menus':json.loads(report.read_text(encoding='utf-8')),'release':state}

decisions=[]
for case in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(plan(*case,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
