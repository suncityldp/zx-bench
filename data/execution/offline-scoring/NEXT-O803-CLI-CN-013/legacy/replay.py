import csv
from itertools import groupby, islice, tee
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

ROWS = [
 ('T','S1','paid','audio',90), ('T','S2','paid','books',40),
 ('T','S1','void','audio',0), ('T','S3','paid','audio',80),
 ('U','S4','paid','kits',45), ('U','S2','void','books',0),
 ('U','S1','paid','books',60), ('U','S5','paid','kits',35),
 ('T','S4','void','kits',0), ('T','S6','paid','audio',75),
 ('T','S2','paid','kits',25),
 ('V','S6','void','audio',0), ('V','S7','paid','audio',40),
 ('V','S1','void','books',0), ('V','S3','paid','books',85),
 ('W','S8','paid','books',80), ('W','S9','paid','kits',65),
 ('W','S4','paid','kits',30),
]

# L/R 推进相应外层游标，把读到的组句柄存为 l/r。
# P n 预览 l 的前 n 行，不入账；B n 取 r 的前 n 行立刻入账。
# B * 取尽当前 r。每个用例重新打开记录。
CASES = [
 ('C01','L P1 R B* R B* R B*'),
 ('C02','L L R B* P1 R B1 R B*'),
 ('C03','R B1 L P2 R B* L P1 R B* R B*'),
 ('C04','L P2 L P1 R B* R B2 L P1 R B* R B*'),
 ('C05','R B1 L L P1 B* R B* R B2 R B*'),
 ('C06','L L L R B* R B* R B* R B* R B*'),
 ('C07','R B2 R B1 L P1 L P1 B* R B* R B2'),
 ('C08','L P3 R B1 L P2 R B1 L P1 R B* R B* R B*'),
 ('C09','R B1 L P1 R B1 L P1 L P2 R B* R B1'),
 ('C10','L L R B1 R B1 R B1 L P1 L P1 R B* R B*'),
 ('C11','L P1 R B1 R B1 R B* R B1 L L L P2 R B*'),
 ('C12','L L P2 R B* R B1 L P2 R B1 L P1 R B2 R B*'),
]

def ledger(rows, schedule):
    left, right = tee(groupby(rows, key=lambda row:row[0]))
    active = {}
    l = r = iter(())
    for op in schedule.split():
        if op == 'L':
            _, l = next(left)
        elif op == 'R':
            _, r = next(right)
        elif op[0] == 'P':
            list(islice(l, int(op[1:])))
        else:
            batch = r if op == 'B*' else islice(r, int(op[1:]))
            for _, key, status, category, cents in batch:
                if status == 'void':
                    active.pop(key, None)
                else:
                    active[key] = (category, cents)
    return active

def publish(name, schedule, root):
    active = ledger(iter(ROWS), schedule)
    totals = {}
    for category, cents in active.values():
        totals[category] = totals.get(category, 0) + cents
    target = root/'totals.csv'
    with target.open('w',newline='',encoding='utf-8') as f:
        writer=csv.writer(f,lineterminator=chr(10))
        writer.writerow(['category','total_usd'])
        for k,v in sorted(totals.items(),key=lambda pair:(-pair[1],pair[0])):
            writer.writerow([k,f'{v//100}.{v%100:02d}'])
    with target.open(newline='',encoding='utf-8') as f:
        content=list(csv.reader(f))[1:]
    return {'id':name,'entries':sorted(active),'totals':content}

reports=[]
for name, schedule in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        reports.append(publish(name, schedule, Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':reports}))
