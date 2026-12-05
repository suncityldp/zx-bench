import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory

CASES=[
 ('K01','O W A L P'),   ('K02','O W A F L P'),
 ('K03','O W A N L P'), ('K04','O W N N A L P'),
 ('K05','B W A L C P'), ('K06','B O W A C L P'),
 ('K07','B O W C F A L P'),('K08','O A W X L P'),
 ('K09','B O A W X L C P'),('K10','B O A W C W L P'),
 ('K11','O W N A W F L P'),('K12','O W X A O W A L P'),
]

def replay(name, script, folder):
    path=folder/'own-ledger.sqlite'
    writer=sqlite3.connect(path,isolation_level=None)
    writer.execute('PRAGMA journal_mode=WAL')
    writer.execute('CREATE TABLE ledger(seq INTEGER PRIMARY KEY,cents INTEGER)')
    writer.executemany('INSERT INTO ledger VALUES(?,?)',[(101,120),(102,-30)])
    reader=sqlite3.connect(path,isolation_level=None)
    reader.execute('PRAGMA query_only=ON')
    cursor=None
    balance=details=None
    index=0
    receipt=folder/'statement.json'
    for op in script.split():
        if op=='B':
            reader.execute('BEGIN')
        elif op=='C':
            reader.execute('COMMIT')
        elif op=='O':
            cursor=reader.execute('SELECT seq,cents FROM ledger ORDER BY seq')
        elif op=='N':
            cursor.fetchone()
        elif op=='F':
            cursor.fetchall()
        elif op=='X':
            cursor.close()
        elif op=='W':
            writer.execute('INSERT INTO ledger VALUES(?,?)', (103+index,(40,-10,25)[index]))
            index+=1
        elif op=='A':
            balance=reader.execute('SELECT MAX(seq),SUM(cents) FROM ledger').fetchone()
        elif op=='L':
            details=reader.execute('SELECT seq,cents FROM ledger ORDER BY seq').fetchall()
        elif op=='P':
            good=balance==(details[-1][0],sum(c for _,c in details))
            statement={'balance':balance,'details':details,'release':'ready' if good else 'hold'}
            receipt.write_text(json.dumps(statement),encoding='utf-8')
    reader.close()
    writer.close()
    return {'id':name,**json.loads(receipt.read_text(encoding='utf-8'))}

decisions=[]
for name,script in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(replay(name,script,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
