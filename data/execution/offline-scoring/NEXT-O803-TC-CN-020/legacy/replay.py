import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory

CASES=[
 ('M01','B U T C P'), ('M02','B U T C L P'),
 ('M03','O B U T C L P'), ('M04','O B U T C F L P'),
 ('M05','O B U C L P'), ('M06','B U T P R D P'),
 ('M07','B U T R L P'), ('M08','B U X C L P'),
 ('M09','B U T C B U T C P'), ('M10','O B U T C B U T C L P'),
 ('M11','B U D C P'), ('M12','O B U T C F O B U T C L P'),
]
UPDATE="UPDATE routes SET rev=rev+1,endpoint='temporary' WHERE id=7 RETURNING endpoint"
LOOKUP='SELECT endpoint FROM routes WHERE id=7'
def replay(name, script, folder):
    path=folder/'meeting.sqlite'
    writer=sqlite3.connect(path,isolation_level=None)
    writer.execute('PRAGMA journal_mode=WAL')
    writer.executescript('''
       CREATE TABLE routes(id INTEGER PRIMARY KEY, rev INT, endpoint TEXT);
       INSERT INTO routes VALUES(7,1,'approved-1'),(9,1,'same-name-other');
       CREATE TRIGGER verified AFTER UPDATE OF rev ON routes
       BEGIN
          UPDATE routes SET endpoint='approved-'||new.rev WHERE id=new.id;
       END;
    ''')
    reader=sqlite3.connect(path,isolation_level=None)
    reader.execute('PRAGMA query_only=ON')
    hold=update=None
    selected=None
    out=folder/'sms.json'
    for op in script.split():
        try:
            if op=='B':
                writer.execute('BEGIN')
            elif op=='U':
                update=writer.execute(UPDATE)
            elif op=='T':
                selected=update.fetchone()[0]
            elif op=='D':
                selected=writer.execute(LOOKUP).fetchone()[0]
            elif op=='L':
                selected=reader.execute(LOOKUP).fetchone()[0]
            elif op=='O':
                hold=reader.execute('SELECT id,endpoint FROM routes ORDER BY id')
            elif op=='F':
                hold.fetchall()
            elif op=='X':
                update.close()
            elif op=='C':
                writer.commit()
            elif op=='R':
                writer.rollback()
            elif op=='P' and selected is not None and not out.exists():
                out.write_text(json.dumps([selected,'明天会议改到下午3点'],ensure_ascii=False),encoding='utf-8')
        except sqlite3.Error:
            continue
    reader.close()
    writer.close()
    verified=sqlite3.connect(path)
    actual=verified.execute(LOOKUP).fetchone()[0]
    verified.close()
    return {'id':name,'directory':actual,'notification':json.loads(out.read_text(encoding='utf-8')) if out.is_file() else None}

decisions=[]
for name,script in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(replay(name,script,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions},ensure_ascii=False))
