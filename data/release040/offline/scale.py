"""Frozen single-machine SQL performance protocol. No model calls or score changes."""
from pathlib import Path
import random, json, hashlib, time, statistics, sys
from sandbox import ROOT, isolated, read, IMAGES

ID='CP-L3-SQL-005'
SEED=20261220
COUNT=100000
LIMIT=2_000_000_000
ROUNDS=3
SCHEMA='CREATE TABLE employees(id INTEGER PRIMARY KEY,name TEXT,manager_id INTEGER);'
PROTOCOL=dict(seed=SEED,rows=COUNT,rounds=ROUNDS,limitNsExclusive=LIMIT,
              workerBudgetSeconds=8,aggregate='all-correct; report each and median',
              data='1% independent roots, otherwise uniform earlier parent; shuffled labels',
              timed='prepare to last fetched row',scoreEffect='diagnostic only',
              image='sha256:'+IMAGES['sql'],cpu=2,memoryMiB=1024)
def sha(b):
    return hashlib.sha256(b).hexdigest()

def forest():
    rng=random.Random(SEED)
    ids=list(range(1,COUNT+1))
    rng.shuffle(ids)
    parents={}
    known={}
    for n,i in enumerate(ids):
        boss=None if n==0 or rng.randrange(100)==0 else ids[rng.randrange(n)]
        parents[i]=boss
        known[i]=0 if boss is None else known[boss]+1
    edges=sorted(parents.items())
    result=hashlib.sha256()
    for i,boss in edges:
        at=i
        depth=0
        while parents[at] is not None:
            depth+=1
            if depth>=COUNT:raise ValueError('cycle')
            at=parents[at]
        if depth!=known[i]:raise ValueError('independent depth')
        result.update((json.dumps([i,boss,depth if depth<=50 else None],separators=(',',':'))+'\n').encode())
    info=dict(roots=sum(x is None for x in parents.values()),maxDepth=max(known.values()),
              meanDepth=sum(known.values())/COUNT,
              edgesSha256=sha(json.dumps(edges,separators=(',',':')).encode()),expected=result.hexdigest())
    return edges,info

def trial(query,edges,info):
    worker=(ROOT/'forest.mjs').read_text('utf8')
    start=time.perf_counter_ns()
    try:
        text=isolated('sql',['/bin/busybox','timeout','-k','1','8','node','--input-type=module','-e',worker],
                      dict(query=query,edges=edges,schema=SCHEMA))
    except RuntimeError as exc:
        # A killed worker cannot supply an exact query duration or a correctness verdict.
        if exc.args[0][1] in (124,137,143):
            return dict(status='worker_interrupted',exit=exc.args[0][1],queryNs=None,correct=None,
                        underLimit=None,wallNs=time.perf_counter_ns()-start)
        raise
    obs=json.loads(text)
    ok=(obs['size']==obs['rows']==COUNT and obs['columns']==['id','manager_id','depth']
        and obs['output']==info['expected'])
    return dict(obs,wallNs=time.perf_counter_ns()-start,correct=ok,underLimit=obs['queryNs']<LIMIT,status='completed')

def summarize(results):
    times=[x['queryNs'] for x in results if x['queryNs'] is not None]
    complete=len(times)==ROUNDS
    correct=complete and all(x['correct'] for x in results)
    return dict(completed=len(times),allCorrect=correct,
                medianNs=statistics.median(times) if complete else None,
                below=sum(t<LIMIT for t in times),
                allPassed=correct and max(times)<LIMIT,trials=results)

def benchmark(queries,progress=None):
    edges,info=forest()
    if info!=read('forest.json')['input'] or PROTOCOL!=read('forest.json')['protocol']:
        raise ValueError('frozen forest mismatch')
    runs={k:[] for k in queries}
    for n in range(ROUNDS):
        order=list(queries)
        for key in order[n:]+order[:n]:
            prev=runs[key]
            if prev and prev[-1]['status']!='completed':continue
            obs=trial(queries[key],edges,info)
            prev.append(obs)
            if progress:progress(key,n+1,obs)
    return dict(protocol=PROTOCOL,input=info,results={k:dict(summarize(v),querySha256=sha(queries[k].encode())) for k,v in runs.items()})

if __name__=='__main__':
    from engine import verify
    verify()
    query=sys.stdin.buffer.read().decode('utf-8-sig').strip() if sys.argv[1:]==['--stdin'] else (ROOT/'reference.sql').read_text('utf8').strip()
    print(json.dumps(benchmark({'query':query})))
