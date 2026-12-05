import json,os,sys
from pathlib import Path
from tempfile import TemporaryDirectory

OPS=[["CCWWC","RRRRR"],["BBBCB","IIIII"],["SBSBS","RIRIR"],["CSBNC","IIIRR"],["SSSSS","IIIII"],["NBNBN","RIRIR"],["BBBBB","IRIRI"],["NNNNN","IRIRI"]]
OLD=[(0,0,1),(1,1,0),(3,2,1),(4,3,0),(2,4,0)]
NEW=[(1,2,1),(0,3,0),(2,4,0),(4,0,0),(3,1,1)]
def card(i,v):
    slot,guide,screen=(NEW if v else OLD)[i]
    return f'TITLE\n{v},{slot},{guide},{screen}\n'.encode()
def write_in_place(p,data):
    with p.open('r+b',buffering=0) as live:
        live.write(data)
def replay(root,modes,edits):
    paths=[root/f'{i}.card' for i in range(5)]
    opened=[]
    for i,p in enumerate(paths):
        p.write_bytes(card(i,0))
        m=modes[i]
        h=None if m=='N' else p.open('rb',buffering=32)
        if m in 'BCS' and h is not None:
            h.readline()
        if m=='C':
            h.close()
        opened.append(h)
    for i,(p,e) in enumerate(zip(paths,edits)):
        if e=='I':
            write_in_place(p,card(i,1))
        else:
            tmp=p.with_suffix('.new')
            tmp.write_bytes(card(i,1))
            os.replace(tmp,p)
    rows=[]
    for p,h,m in zip(paths,opened,modes):
        if h is None or h.closed:
            raw=p.read_bytes().splitlines()[-1]
        elif m=='S':
            h.seek(0,os.SEEK_END)
            h.seek(0)
            h.readline()
            raw=h.readline()
        elif m=='B':
            raw=h.readline()
        else:
            raw=h.read().splitlines()[-1]
        rows.append(tuple(int(x) for x in raw.split(b',')))
        if h is not None:
            h.close()
    v,slot,guide,screen=zip(*rows)
    valid=len(set(slot))==5 and len(set(guide))==5
    valid=valid and slot[3]>=slot[0]+2 and slot[1]<slot[2] and slot[4]<slot[3]
    valid=valid and all(abs(slot[i]-slot[j])>=2 for i in range(5) for j in range(i) if screen[i] and screen[j])
    return list(v),('publish' if valid else 'hold')
rows=[]
for i,(modes,edits) in enumerate(OPS,1):
    with TemporaryDirectory(dir='/dev/shm') as scratch:
        v,decision=replay(Path(scratch),modes,edits)
    rows.append(dict(id=f'G{i}',printed=v,decision=decision))
print(json.dumps(dict(python=sys.version.split()[0],decisions=rows)))
