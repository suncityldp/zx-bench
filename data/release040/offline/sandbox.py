"""Run candidate data only in pinned, unprivileged, disposable local containers."""
import json, subprocess, uuid, os
from pathlib import Path
ROOT=Path(__file__).resolve().parent
def read(f):
    return json.loads((ROOT/('../benchmark.json' if f=='benchmark.json' else f)).read_text('utf-8-sig'))
IMAGES=dict(go='bbe499b0985c0481a47548381d03e2a46ded78e13411b8e5865b0efbdb391e03',
            lsm='d09d15e60962ca365d1cd544a48773bac9d33f2fb1b00f2aa0deec78ade7dc31',
            sql='c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32',
            java='638937c54b6d63f0973a20501973e7c433a36b1f22262bd2b25afa7be5ff8c4a')
def isolated(kind, cmd, data, timeout=45):
    name='zxc25-'+uuid.uuid4().hex
    go=kind=='go'
    args=['docker','run','--rm','-i','--name',name,'--network','none','--pull=never','--read-only',
          '--user=65534:65534','--cap-drop=ALL','--security-opt=no-new-privileges','--cpus=2',
          '--memory='+('2g' if go else '1g'),'--pids-limit=192','--workdir=/tmp',
          '--tmpfs=/tmp:rw,nosuid,nodev,mode=1777,'+('exec,size=1500m' if go else 'noexec,size=256m'),
          '-e','HOME=/tmp','-e','GOCACHE=/tmp/cache','-e','GOMAXPROCS=2','-e','GOPROXY=off',
          '-e','GOSUMDB=off','-e','GOTOOLCHAIN=local','--entrypoint',cmd[0],
          'sha256:'+IMAGES[kind],*cmd[1:]]
    if kind=='bash6':
        args[args.index('--workdir=/tmp')]='--workdir=/workspace'
        args[args.index('--entrypoint'):args.index('--entrypoint')]=['--tmpfs=/workspace:rw,nosuid,nodev,noexec,size=64m,mode=1777']
    try:
        p=subprocess.run(args,input=data if isinstance(data,bytes) else json.dumps(data).encode(),
                         capture_output=True,timeout=timeout)
    except subprocess.TimeoutExpired:
        subprocess.run(['docker','stop','--time','1',name],timeout=15,capture_output=True)
        raise
    if p.returncode:
        raise RuntimeError((kind,p.returncode,p.stderr.decode(errors='replace')[-380:]))
    return p.stdout.decode('utf-8')
def outcome(score, full, **details):
    return dict(score=score,full=full,**details)

SQL=r"""
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
const {query,cases}=JSON.parse(readFileSync(0,'utf8'))
let out=[]
for(const {schema,seed} of cases){
 const db=new DatabaseSync(':memory:')
 db.exec(schema);db.exec(seed);db.exec('PRAGMA query_only=ON')
 try {
   const s=db.prepare(query)
   if(query.slice(s.sourceSQL.length).trim() || !/^\s*(?:--[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*(?:select|with)\b/i.test(query)) throw Error('single query required')
   if(s.columns().map(c=>c.name).join(',')!=='id,manager_id,depth') throw Error('columns')
   const rows=[]
   for(const r of s.iterate()){
    if(rows.length>60 || JSON.stringify(r).length>500)throw Error('excess rows')
    rows.push(r)
   }
   out.push(rows)
 } catch(e){out.push({error:e.message.slice(0,160)})}
 db.close()
}
process.stdout.write(JSON.stringify(out))
"""
def sql(q,query):
    cases=q['requirements']['isolatedSqlJson']['cases']
    checks=json.loads(isolated('sql',['/bin/busybox','timeout','-k','1','8','node','--input-type=module','-e',SQL],
                       dict(query=query,cases=[dict(schema=c['schema'],seed=c['seed']) for c in cases])))
    ok=[v==c['expected']['equals'] for c,v in zip(cases,checks,strict=True)]
    built=any(type(v) is list for v in checks)
    return outcome(10+20*built+70*sum(ok)/len(ok),all(ok),cases=ok)

def java(code):
    import base64
    probe=(ROOT/'CacheProbe.java').read_bytes()
    shell="""set -eu
read -r source
read -r probe
echo "$source" | base64 -d >SchemaCache.java
echo "$probe" | base64 -d >CacheProbe.java
if ! timeout 12 javac -proc:none SchemaCache.java 2>compile.log; then echo COMPILE;exit;fi
javac -proc:none CacheProbe.java
timeout 18 java -Xmx256m --add-opens java.base/java.util=ALL-UNNAMED --add-opens java.base/java.lang=ALL-UNNAMED CacheProbe
"""
    raw=isolated('java',['/bin/sh','-c',shell],base64.b64encode(code.encode())+b'\n'+base64.b64encode(probe)+b'\n').strip()
    if raw=='COMPILE':return outcome(10,False,build=False)
    obs=json.loads(raw)
    tests=[obs['hit'] and obs['weak'] and obs['weakValue'] and obs['reloaded'],obs['clear'],obs['concurrent'],obs['removed']]
    if None in tests:return outcome(None,None,observed=obs,reason='未识别到可验证的缓存或绑定')
    return outcome(30+17.5*sum(tests),all(tests),observed=obs)
