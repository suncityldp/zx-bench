import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

OLD={'p':('人口','澄城','851'),'a':('辖域','临川','6200'),
     'b':('建成区','松城','530')}
NEW={'p':('人口','临川','910'),'a':('辖域','澄城','6400'),
     'b':('建成区','临川','555')}
CASES=[
 ('V01',False,'n P F'), ('V02',False,'P n F'),
 ('V03',False,'n n A F'), ('V04',False,'n H F'),
 ('V05',False,'n Q F'), ('V06',False,'n D F'),
 ('V07',False,'n A n P F'), ('V08',True,'n B F'),
 ('V09',True,'n P n A F'), ('V10',True,'n Q F'),
 ('V11',False,'n D n E F'), ('V12',True,'n n n H F'),
]

def publish(name, backwards, script, folder):
    table=OLD.copy()
    view=table.items()
    it=reversed(view) if backwards else iter(view)
    out=folder/'panel.json'
    rows=[]
    result='open'
    def stage():
        nonlocal result
        try:
            entry,node=next(it)
        except StopIteration:
            result='released'
            return False
        except RuntimeError:
            result='held'
            return False
        rows.append([entry,*node])
        out.write_text(json.dumps(rows,ensure_ascii=False),encoding='utf-8')
        return True
    for op in script.split():
        if op=='n':
            stage()
        elif op in ('P','A','B'):
            key=op.lower()
            table.pop(key,None)
            table[key+'2']=NEW[key]
        elif op=='H':
            row=table.pop('p')
            table['p']=row
        elif op=='Q':
            table['a']=NEW['a']
        elif op=='D':
            table.pop('a',None)
        elif op=='E':
            table['a']=NEW['a']
        elif op=='F':
            while stage():
                pass
    saved=json.loads(out.read_text(encoding='utf-8')) if out.exists() else []
    return {'id':name,'printed':saved,'release':result}

decisions=[]
for name,reverse,script in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(publish(name,reverse,script,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions},ensure_ascii=False))
