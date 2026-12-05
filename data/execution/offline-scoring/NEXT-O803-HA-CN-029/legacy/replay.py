import io
import json
from pathlib import Path
import sys
import tarfile
from tempfile import TemporaryDirectory

CASES=[
 ('B01','V3','fixed','follow','V3'), ('B02','V2','@2','named','V2'),
 ('B03','V3','chain','tail','V3'),  ('B04','V2','early','future','V3'),
 ('B05','V1','fixed','alias-fixed','V3'), ('B06','V3','@0','data','V3'),
 ('B07','V2','@2','data','V2'), ('B08','V2','follow','@2','V3'),
 ('B09','V3','named','chain','V3'), ('B10','V2','extra','tail','V3'),
 ('B11','V2','future','follow','V2'), ('B12','V1','chain','alias-fixed','V1'),
]
def pack(last):
    data=io.BytesIO()
    with tarfile.open(fileobj=data,mode='w') as handle:
        def regular(name,label):
            entry=tarfile.TarInfo(name)
            raw=label.encode('ascii')
            entry.size=len(raw)
            handle.addfile(entry,io.BytesIO(raw))
        def link(name,target,hard):
            entry=tarfile.TarInfo(name)
            entry.type=tarfile.LNKTYPE if hard else tarfile.SYMTYPE
            entry.linkname=target
            handle.addfile(entry)
        regular('data','V1')
        link('fixed','data',True)
        link('follow','data',False)
        link('early','extra',True)
        regular('data','V2')
        link('chain','named',True)
        regular('extra','V2')
        link('alias-fixed','fixed',True)
        regular('data',last)
        link('tail','data',True)
        link('named','extra',False)
        link('future','extra',False)
    data.seek(0)
    return data

def replay(name, signed, primary, archive_copy, last, folder):
    with pack(last) as bundle, tarfile.open(fileobj=bundle,mode='r:') as handle:
        members=handle.getmembers()
        values=[]
        for key in (primary,archive_copy):
            chosen=members[int(key[1:])] if key.startswith('@') else key
            try:
                with handle.extractfile(chosen) as image:
                    values.append(image.read().decode('ascii'))
            except (KeyError,tarfile.TarError):
                values.append(None)
    retired=all(label==signed for label in values)
    receipt=folder/'restore.json'
    receipt.write_text(json.dumps({'versions':values,'retired':retired}),encoding='utf-8')
    return {'id':name,**json.loads(receipt.read_text(encoding='utf-8'))}

decisions=[]
for case in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(replay(*case,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
