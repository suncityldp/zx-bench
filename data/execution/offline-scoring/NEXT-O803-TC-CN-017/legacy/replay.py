import json
import sqlite3
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

DDL = '''
CREATE TABLE orders(rev INTEGER, cents INTEGER, PRIMARY KEY(rev,cents));
CREATE TABLE approval(rev INTEGER, cents INTEGER, PRIMARY KEY(rev,cents),
    FOREIGN KEY(rev,cents) REFERENCES orders(rev,cents) DEFERRABLE INITIALLY DEFERRED);
CREATE TABLE notice(rev INTEGER, cents INTEGER, PRIMARY KEY(rev,cents),
    FOREIGN KEY(rev,cents) REFERENCES approval(rev,cents) DEFERRABLE INITIALLY DEFERRED);
INSERT INTO orders VALUES(1,180000);
INSERT INTO approval VALUES(1,180000);
'''
SQL = {
 'BG':'BEGIN', 'C':'COMMIT', 'D':'ROLLBACK',
 'Sa':'SAVEPOINT a', 'Sb':'SAVEPOINT b',
 'Xa':'RELEASE a', 'Xb':'RELEASE b',
 'Ta':'ROLLBACK TO a', 'Tb':'ROLLBACK TO b',
 'V2':'INSERT INTO orders VALUES(2,179000)',
 'V3':'INSERT INTO orders VALUES(3,181000)',
 'A2':'INSERT INTO approval VALUES(2,179000)',
 'A3':'INSERT INTO approval VALUES(3,181000)',
 'M2':'INSERT INTO approval VALUES(2,180000)',
 'N1':'INSERT INTO notice VALUES(1,180000)',
 'N2':'INSERT INTO notice VALUES(2,179000)',
 'N3':'INSERT INTO notice VALUES(3,181000)',
}
CASES=[
 ('P01','Sa Sb A2 N2 Xb V2 Xa'),
 ('P02','Sa Sb A2 N2 Xb Xa V2 Xa'),
 ('P03','Sa Sb A2 N2 Xb Xa Ta V3 A3 N3 Xa'),
 ('P04','BG Sb A2 N2 Xb C V2'),
 ('P05','BG Sb A2 N2 Xb C V2 C'),
 ('P06','Sa Sa V2 A2 N2 Xa Ta V3 A3 N3 Xa'),
 ('P07','BG V2 Sb A3 N3 Tb Xb A2 N2 C'),
 ('P08','BG Sa V2 A2 N2 C Ta V3 A3 N3 C'),
 ('P09','Sa Sb V2 M2 N2 Xb Xa Tb A2 Xa'),
 ('P10','BG V2 Sb M2 N2 C Tb A2 N2 Xb C'),
 ('P11','Sa Sb V2 A2 N2 Xb D N1'),
 ('P12','N2 A2 V2 N3 A2 N2'),
]
def replay(name, operations, root):
    file=root/'procure.sqlite'
    db=sqlite3.connect(file,isolation_level=None)
    db.execute('PRAGMA foreign_keys=ON')
    db.executescript(DDL)
    for op in operations.split():
        try:
            db.execute(SQL[op])
        except sqlite3.Error:
            continue
    db.close()
    reader=sqlite3.connect(file)
    order=reader.execute('SELECT rev,cents FROM orders ORDER BY rev DESC LIMIT 1').fetchone()
    approvals=reader.execute('SELECT rev,cents FROM approval WHERE rev=? ORDER BY cents',(order[0],)).fetchall()
    sent=reader.execute('SELECT rev,cents FROM notice ORDER BY rev,cents').fetchall()
    reader.close()
    return {'id':name,'current':order,'approvals':approvals,'notices':sent}

decisions=[]
for name,steps in CASES:
    with TemporaryDirectory(dir='/dev/shm') as folder:
        decisions.append(replay(name,steps,Path(folder)))
print(json.dumps({'python':sys.version.split()[0],'decisions':decisions}))
