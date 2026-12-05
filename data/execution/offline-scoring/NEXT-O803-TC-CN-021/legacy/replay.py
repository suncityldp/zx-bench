import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory

CASES=[
 ('R01','B U C N'), ('R02','B U F C N X C N'),
 ('R03','B U F X C H'), ('R04','B U A C N N'),
 ('R05','B U F D X N H'), ('R06','B U F F C X C N'),
 ('R07','B U X C B U A C N H'), ('R08','B U F C F C F C N'),
 ('R09','B U X C N'), ('R10','B U F C N X N'),
 ('R11','B U F C N H'), ('R12','B U F F D X B U F X C N'),
]
UPDATE='UPDATE contracts SET due=due+365,rev=rev+1 WHERE due BETWEEN 0 AND 30 RETURNING id,rev'

def replay(name, script, folder):
    path=folder/'contracts.sqlite'
    output=folder/'notifications.json'
    outbox=[]
    write=sqlite3.connect(path,isolation_level=None)
    write.execute('PRAGMA journal_mode=WAL')
    write.execute('CREATE TABLE contracts(id INTEGER PRIMARY KEY,due INT,rev INT)')
    write.executemany('INSERT INTO contracts VALUES(?,?,1)',[(1,0),(2,18),(3,30),(4,31),(5,-1)])
    audit=sqlite3.connect(path,isolation_level=None)
    cursor=None
    seen=set()
    for op in script.split():
        try:
            if op=='B':
                write.execute('BEGIN')
            elif op=='U':
                cursor=write.execute(UPDATE)
            elif op=='F':
                row=cursor.fetchone()
                if row is not None:
                    seen.add(row)
            elif op=='A':
                seen.update(cursor.fetchall())
            elif op=='X':
                cursor.close()
            elif op=='D':
                write.rollback()
                seen.clear()
            elif op=='C':
                write.commit()
            elif op in ('N','H'):
                committed=set(audit.execute('SELECT id,rev FROM contracts WHERE rev=2'))
                ready=committed if op=='H' else committed&seen
                outbox.extend(sorted(k for k,rev in ready if k not in outbox))
                output.write_text(json.dumps(outbox),encoding='utf-8')
        except sqlite3.Error:
            pass
    write.close()
    final=audit.execute('SELECT id,due,rev FROM contracts WHERE rev=2 ORDER BY id').fetchall()
    audit.close()
    messages=json.loads(output.read_text(encoding='utf-8')) if output.exists() else []
    return {'id':name,'renewed':final,'notified':messages}

decisions=[]
for name,script in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(replay(name,script,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
