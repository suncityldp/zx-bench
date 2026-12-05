from hashlib import sha256
from pathlib import Path
import json,sqlite3,sys

HOME=Path(__file__).resolve().parent
OUT=HOME/'A065-typed-transaction-replay'
def read(file):return json.loads(Path(file).read_text(encoding='utf-8-sig'))
def ref(file):
 p=Path(file);return {'path':p.as_posix(),'sha256':sha256(p.read_bytes()).hexdigest()}
def save(p,value):p.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
def compact(x):return json.dumps(x,sort_keys=True,ensure_ascii=False,separators=(',',':'))

tables={'streams':'stream TEXT PRIMARY KEY, initial TEXT NOT NULL',
 'events':'stream TEXT, seq INTEGER, op TEXT, tx TEXT, guards TEXT, edits TEXT, document TEXT, PRIMARY KEY(stream,seq)'}
def expected(group):
 result={}
 for stream,initial in group['streams']:
    doc=json.loads(initial);open_= {}; epoch=0
    rows=sorted((row[1:] for row in group['events'] if row[0]==stream),key=lambda q:q[0])
    for seq,op,tx,guards,edits,restored in rows:
        if op=='open':
            open_[tx]=epoch
            status='opened'
        elif op=='restore':
            doc=json.loads(restored);epoch+=1;status='restored'
        else:
            gen=open_.pop(tx,None)
            if gen is None:status='invalid'
            elif gen!=epoch:status='stale'
            elif not all((g['key'] in doc and compact(doc[g['key']])==compact(g['value']))
                    if g['present'] else g['key'] not in doc for g in json.loads(guards)):
                status='guard'
            else:
                for patch in json.loads(edits):
                    k=patch['key']
                    if patch['op']=='set':doc[k]=patch['value']
                    else:doc.pop(k,None)
                epoch+=1;status='applied'
        result[stream,seq]=[epoch,status,compact(doc)]
 return [[stream,seq,*out] for (stream,seq),out in result.items()]

def run(sql,group):
 db=sqlite3.connect(':memory:')
 try:
    for key,cols in tables.items():
        args=group['table'][key]
        db.execute(f'CREATE TABLE {key} ({cols})')
        db.executemany(f'INSERT INTO {key} VALUES({",".join("?" for _ in args[0])})',args)
    db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH,262144)
    db.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH,100000)
    allowed={sqlite3.SQLITE_SELECT,sqlite3.SQLITE_READ,sqlite3.SQLITE_FUNCTION,sqlite3.SQLITE_RECURSIVE}
    def auth(a,_,b,__,___):
        return sqlite3.SQLITE_OK if a in allowed and b not in ('load_extension','readfile','writefile') else sqlite3.SQLITE_DENY
    db.set_authorizer(auth)
    steps=0
    def stop():
        nonlocal steps
        steps+=1
        return steps>1500
    db.set_progress_handler(stop,1000)
    c=db.execute(sql)
    if not c.description or len(c.description)!=5:
        return False,[]
    raw=c.fetchmany(len(group['expected'])+1)
    actual={}
    for stream,seq,ep,st,doc in raw:
        if not isinstance(stream,str) or type(seq) is not int or type(ep) is not int or not isinstance(st,str) or not isinstance(doc,str):
            continue
        try:object_=json.loads(doc)
        except ValueError:continue
        if isinstance(object_,dict):
            actual[stream,seq]=[ep,st,compact(object_)]
    truth={(a,b):[c,d,e] for a,b,c,d,e in group['expected']}
    mismatch=[{'stream':a,'seq':b,'actual':actual[a,b],'correct':v} for (a,b),v in truth.items()
             if (a,b) in actual and actual[a,b]!=v]
    return len(actual)==len(raw)==len(truth) and actual==truth,mismatch
 except sqlite3.Error:
    return False,[]
 finally:
    db.close()

def grade(contract,sql):
 issues={};checks={}
 for obj in contract['groups']:
    matched,mismatch=run(sql,obj)
    checks[obj['id']]=matched
    if mismatch:
        issues[obj['id']]={'reason':'实际执行的查询错误地认定提交状态或改写了带类型的库存快照',
                           'example':mismatch[0],'wrongRows':len(mismatch)}
 score=sum(g['weight'] for g in contract['groups'] if checks[g['id']])
 return {'state':'normal_scored','score':score,'full':score==100,'parseSucceeded':bool(score or issues),
         'facts':checks,'coreFailures':issues,'perAnswerSemanticCertificateRequired':False}
if len(sys.argv)==4:
 c,a,o=map(Path,sys.argv[1:]);answer=a.read_text(encoding='utf-8-sig').strip()
 fence=chr(96)*3
 if answer.startswith(fence) and answer.endswith(fence):answer=answer[answer.find('\n')+1:-3].strip()
 o.parent.mkdir(parents=True,exist_ok=True)
 with o.open('x',encoding='utf-8') as dest:
    json.dump(grade(read(c),answer),dest,ensure_ascii=False,indent=2)
 sys.exit()

