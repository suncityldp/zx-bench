import hashlib
import io
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

ARCHIVE=b'V100V200V300V400V500V600'
CASES=[
 ('R01','V300','L4 B A'),
 ('R02','V200','L4 A B'),
 ('R03','V300','L4 B L@0 A'),
 ('R04','V500','L4 B A B T'),
 ('R05','V100','R4 A R@0 B'),
 ('R06','V300','L1 R1 R@8 B A'),
 ('R07','V200','R4 L@4 A B'),
 ('R08','V400','R1 L4 A R4 B'),
 ('R09','V500','R7 L2 A R@16 B'),
 ('R10','V400','L4 R4 L@12 A B'),
 ('R11','V200','L1 R@4 B L@4 A'),
 ('R12','V600','R8 L4 L@20 A B'),
]

def run(name, signed, steps, root):
    source=root/'bundle'
    source.write_bytes(ARCHIVE)
    fd=os.open(source,os.O_RDONLY)
    mirror_fd=os.dup(fd)
    accepted=[]
    digest=hashlib.sha256(signed.encode('ascii')).digest()
    with io.BufferedReader(io.FileIO(fd,closefd=True),buffer_size=8) as left,          io.BufferedReader(io.FileIO(mirror_fd,closefd=True),buffer_size=8) as right:
        for op in steps.split():
            if op in ('A','B'):
                view=left if op=='A' else right
                if hashlib.sha256(view.read(4)).digest()==digest:
                    accepted.append(op)
            elif op=='T':
                # This health probe reads the original package header.
                os.pread(fd,4,0)
            else:
                view=left if op[0]=='L' else right
                if op[1]=='@':
                    view.seek(int(op[2:]),os.SEEK_SET)
                else:
                    view.read(int(op[1:]))
    chosen='A' if 'A' in accepted else 'B' if 'B' in accepted else None
    deployed=signed if chosen else 'legacy'
    target=root/'recovery-receipt.json'
    target.write_text(json.dumps({'deployment':deployed,'replica':chosen,'signedChecks':accepted}),encoding='utf-8')
    return {'id':name,**json.loads(target.read_text(encoding='utf-8'))}

decisions=[]
for name,signed,steps in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(run(name,signed,steps,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
