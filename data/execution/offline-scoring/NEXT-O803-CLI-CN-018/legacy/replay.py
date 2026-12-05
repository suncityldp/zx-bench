import io
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

DATA=bytes.fromhex('610A620D630A640A6566670A68690D0A6A6B6C0A6D6E6F0A70717273740A')
CASES=[
 ('C01','p w l q s'),     ('C02','p w r@8 b4 q s'),
 ('C03','l w p a3 q s'),  ('C04','w p r@0 l q s'),
 ('C05','p p a1 w o@4 q s'),('C06','w l a2 r@12 b3 q s'),
 ('C07','a1 b1 l q w s'), ('C08','a1 b4 r@8 b4 a2 s'),
 ('C09','p o@9 b2 l s'),  ('C10','l p b1 r@16 a6 q s'),
 ('C11','w w p b2 a1 o@8 l q s'),('C12','p b1 r@8 a6 l q s'),
]
# p/w look ahead. l/q consume and count a line. aN/bN consume and count N bytes.
# r@N is the other buffered reader seeking; o@N moves the raw descriptor.
# s drains the first buffered reader.
def scan(name, script, folder):
    src=folder/'src'
    src.mkdir()
    file=src/'a.py'
    file.write_bytes(DATA)
    (src/'b.py').write_bytes(b'q\nr\ns\n')
    (src/'zero.py').write_bytes(b'NoLF')
    fd=os.open(file,os.O_RDONLY)
    companion=os.dup(fd)
    count=0
    with io.BufferedReader(io.FileIO(fd,closefd=True),buffer_size=8) as left, io.BufferedReader(io.FileIO(companion,closefd=True),buffer_size=8) as right:
        for op in script.split():
            if op=='p':
                left.peek(1)
            elif op=='w':
                right.peek(1)
            elif op=='l':
                count+=left.readline().count(b'\n')
            elif op=='q':
                count+=right.readline().count(b'\n')
            elif op.startswith('a'):
                count+=left.read(int(op[1:])).count(b'\n')
            elif op.startswith('b'):
                count+=right.read(int(op[1:])).count(b'\n')
            elif op.startswith('r@'):
                right.seek(int(op[2:]),os.SEEK_SET)
            elif op.startswith('o@'):
                os.lseek(fd,int(op[2:]),os.SEEK_SET)
            else:
                count+=left.read().count(b'\n')
    result=[(count,'src/a.py'),((src/'b.py').read_bytes().count(b'\n'),'src/b.py'),(0,'src/zero.py')]
    target=folder/'counts.txt'
    target.write_text(''.join(f'{n} {p}\n' for n,p in sorted(result,key=lambda x:(-x[0],x[1]))),encoding='ascii')
    return {'id':name,'counts':target.read_text(encoding='ascii').splitlines()}

decisions=[]
for name,script in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(scan(name,script,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
