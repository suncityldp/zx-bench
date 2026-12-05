import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import warnings
from zipfile import BadZipFile, ZipFile

CASES=[
 ('Z01','U O P W'), ('Z02','U C O P W'),
 ('Z03','S U C O H W'), ('Z04','U C S O H W'),
 ('Z05','U C O S J C O H W'), ('Z06','U C O J C P W'),
 ('Z07','U C O J C O P W'), ('Z08','U C O P E W'),
 ('Z09','U C O W E S P'), ('Z10','U C O S E H W'),
 ('Z11','U J O P W C'), ('Z12','U C O J O P W C'),
]

def replay(name, script, folder):
    target=folder/'images.zip'
    with ZipFile(target,'w') as base:
        base.writestr('api','hub/api-a')
        base.writestr('worker','hub/worker-a')
    writer=ZipFile(target,'a')
    older=ZipFile(target)
    readers=[older]
    index=older
    pinned=None
    seen={}
    for op in script.split():
        if op in ('U','J'):
            if writer.fp is None:
                writer=ZipFile(target,'a')
            with warnings.catch_warnings():
                warnings.simplefilter('ignore',UserWarning)
                if op=='U':
                    writer.writestr('api','ghcr/api-b')
                    writer.writestr('worker','ghcr/worker-b')
                else:
                    writer.writestr('api','ghcr/api-c')
            writer.fp.flush()
        elif op=='C':
            writer.close()
        elif op=='E':
            index=older
        elif op=='S':
            pinned=index.getinfo('api') if index is not None else None
        elif op=='O':
            try:
                index=ZipFile(target)
            except BadZipFile:
                index=None
            if index is not None:
                readers.append(index)
        else:
            key='worker' if op=='W' else 'api'
            try:
                pick=pinned if op=='H' else key
                seen[key]=index.read(pick).decode('ascii') if index is not None and pick is not None else None
            except BadZipFile:
                seen[key]=None
    writer.close()
    for view in readers:
        view.close()
    accepted=seen=={'api':'ghcr/api-b','worker':'ghcr/worker-b'}
    receipt=folder/'mirror-receipt.json'
    receipt.write_text(json.dumps({'readback':seen,'release':accepted}),encoding='utf-8')
    return {'id':name,**json.loads(receipt.read_text(encoding='utf-8'))}

decisions=[]
for name,script in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(replay(name,script,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
