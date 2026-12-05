from fractions import Fraction
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory

CASES=[
 ('F01','E O U P S M L'), ('F02','E U P S M L C'),
 ('F03','O U P S M L'),   ('F04','O U X P S M L'),
 ('F05','O S U P M L'),   ('F06','O S U X P M L'),
 ('F07','E O S U C P M L'),('F08','E O S U C X P M L'),
 ('F09','P U S M L'), ('F10','O U P S X A M L'),
 ('F11','O U P S M X V P L'),('F12','P U A O V N N P S M L'),
]
NAMES={'S':'sales','M':'marketing','L':'labor'}

def replay(name, script, folder):
    path=folder/'ledger.sqlite'
    writer=sqlite3.connect(path,isolation_level=None)
    writer.execute('PRAGMA journal_mode=WAL')
    writer.execute('CREATE TABLE ledger(kind TEXT PRIMARY KEY, stamp INT, amount INT)')
    writer.executemany('INSERT INTO ledger VALUES(?,9,?)',[('sales',120),('marketing',30),('labor',20)])
    reader=sqlite3.connect(path,isolation_level=None)
    reader.execute('PRAGMA query_only=ON')
    view=reader
    clone=None
    cursor=None
    captured={}
    for op in script.split():
        if op=='E':
            reader.execute('BEGIN')
        elif op=='C':
            reader.execute('COMMIT')
        elif op=='O':
            cursor=reader.execute('SELECT kind,stamp FROM ledger ORDER BY kind')
        elif op=='X':
            cursor.close()
        elif op=='N':
            cursor.fetchone()
        elif op in ('U','V'):
            writer.execute('UPDATE ledger SET stamp=stamp+1, amount=amount+10')
        elif op=='P':
            if clone is not None:
                clone.close()
            clone=sqlite3.connect(':memory:')
            reader.backup(clone)
            view=clone
        elif op=='A':
            view=reader
        elif op in NAMES:
            kind=NAMES[op]
            captured[kind]=view.execute('SELECT stamp,amount FROM ledger WHERE kind=?',(kind,)).fetchone()
    allowed=all(stamp==9 for stamp,amount in captured.values())
    net=Fraction(captured['sales'][1]-captured['marketing'][1]-captured['labor'][1],captured['sales'][1])
    payload={'captured':captured,'report':str(net) if allowed else None}
    out=folder/'month.json'
    out.write_text(json.dumps(payload),encoding='utf-8')
    if cursor is not None:
        cursor.close()
    if clone is not None:
        clone.close()
    reader.close()
    writer.close()
    return {'id':name,**json.loads(out.read_text(encoding='utf-8'))}

decisions=[]
for name,script in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(replay(name,script,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
