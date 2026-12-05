A=[[13,5,11],[15,4,7],[6,14,3]]
B=[[4,16,3],[7,10,12],[9,2,14]]
import json,sys

tables=[]
for xa in range(5):
  for xb in range(5-xa):
    xc=4-xa-xb
    for ya in range(5-xa):
      for yb in range(min(4-ya,4-xb)+1):
        yc=4-ya-yb
        za,zb,zc=4-xa-ya,4-xb-yb,4-xc-yc
        if zc<0:continue
        m=(xa,xb,xc,ya,yb,yc,za,zb,zc)
        diag=xa+yb+zc
        cycle=xb+yc+za
        if not (3<=diag<=6 and 3<=cycle<=6):continue
        if xa+yc+zb not in {1,4,9}:continue
        if 2*xb+ya+zc not in {1,4,5}:continue
        tables.append(m)

rows=[]
for q in range(5):
    weights=[q*A[i][j]+(4-q)*B[i][j] for i in range(3) for j in range(3)]
    entries=[]
    for m in tables:
        charges=sorted((v for v,n in zip(weights,m) for _ in range(n)),reverse=True)
        core=sum(charges)
        premium=3*(charges[0]+charges[1])
        entries.append((core,premium))
    high=max(core+premium for core,premium in entries)
    extrema=sorted({premium//3 for core,premium in entries if core+premium==high})
    rows.append(dict(id=f'R{q}',charge=high,tail=extrema))
best=min(rows,key=lambda x:(x['charge'],x['id']))
rows.append(dict(id='release',charge=best['charge'],tail=[int(best['id'][1:])]))
print(json.dumps(dict(python=sys.version.split()[0],decisions=rows,manifestCount=len(tables))))
