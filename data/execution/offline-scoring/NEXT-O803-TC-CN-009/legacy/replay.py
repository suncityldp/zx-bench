from heapq import merge
from itertools import islice
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

QUOTE={
 'A1':(1,1710), 'A4':(4,2040), 'A5':(5,1650), 'A8':(8,1900), 'A10':(10,1850), 'A12':(12,1990),
 'B2':(2,1880), 'B3':(3,2070), 'B6':(6,1990), 'B11':(11,1890), 'B13':(13,1800),
 'C1':(1,1950), 'C7':(7,1800), 'C9':(9,1750),
}
TRACKS=[('A1','A4','A5','A8','A10','A12'),('B2','B3','B6','B11','B13'),('C1','C7','C9')]
CASES=[
 ('A01',[0,1],11,False), ('A02',[1,2],10,False),
 ('A03',[0,2],2,False),  ('A04',[0,1,2],5,False),
 ('A05',[1],9,False),    ('A06',[0,2],11,True),
 ('A07',[0,0,1],8,True),  ('A08',[2,1,2],7,True),
 ('A09',[1,0,2],3,True),  ('A10',[2,0],5,False),
 ('A11',[1,2,1],7,False), ('A12',[0,2,1],1,False),
]

def search(name, lanes, limit, share, root):
    feeds=[iter(group) for group in TRACKS]
    pinned={}
    offered=[]
    def tariff(flight):
        slot,amount=QUOTE[flight]
        pinned[flight]=amount
        return slot

    def candidates():
        for route in lanes:
            yield feeds[route] if share else iter(TRACKS[route])

    for flight in islice(merge(*candidates(),key=tariff),limit):
        if flight in pinned and pinned[flight]<=2000:
            offered.append([flight,pinned[flight]])
    out=root/'flights.json'
    record={'offers':offered,'quoted':list(pinned)}
    out.write_text(json.dumps(record),encoding='utf-8')
    return {'id':name,**json.loads(out.read_text(encoding='utf-8'))}

decisions=[]
for name,lanes,limit,share in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(search(name,lanes,limit,share,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
