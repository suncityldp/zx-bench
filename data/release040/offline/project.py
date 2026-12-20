"""Native project adapter. Input is a captured-project.json, never host paths."""
import json, re, base64
from sandbox import ROOT, isolated, outcome, read

GO=r"""
import json,subprocess,sys,base64,pathlib,os
data=json.load(sys.stdin)
os.mkdir('project')
os.chdir('project')
for path,body in data['files'].items():
    p=pathlib.Path(path)
    p.parent.mkdir(parents=True,exist_ok=True)
    p.write_bytes(base64.b64decode(body,validate=True))
s=data['suite']
h,=s['hiddenFiles']
f=pathlib.Path(h['path'])
f.write_text(h['content'])
checks=[]
for t in s['correctnessTests']:
    if f.read_text()!=h['content']:raise ValueError('test modified')
    args=t['script'].split()
    r=subprocess.run(['timeout','-k','2','90','go','test','-json']+args[2:],stdin=subprocess.DEVNULL,capture_output=True)
    actions=[e.get('Action') for row in r.stdout.splitlines() if row.startswith(b'{') for e in [json.loads(row)] if e.get('Test')==args[-2][1:-1]]
    if 'run' not in actions:
        logs=(r.stderr+r.stdout).decode(errors='replace')[:2500]
        print(json.dumps(dict(checks=checks,compile='build failed' in logs,collision='redeclared' in logs,exit=r.returncode)))
        sys.exit(0)
    checks.append('pass' in actions and r.returncode==0)
perf=None
if all(checks):
    p=subprocess.run(s['performanceBenchmark']['script'].split(),stdin=subprocess.DEVNULL,capture_output=True,timeout=90)
    for line in p.stdout.splitlines():
        if b'perf_points' in line and p.returncode==0:perf=json.loads(line[line.index(b'{'):])['perf_points']
print(json.dumps(dict(checks=checks,perf=perf)))
"""
def engineering(i,cap):
    if cap['task']!=i or not cap['snapshotComplete']:return outcome(None,None,reason='缺完整快照')
    files={p:v['base64'] for p,v in cap['files'].items() if v['type']=='file' and not p.endswith('.pyc')}
    if any(v['type'] not in ('file','directory') for v in cap['files'].values()) or any(
          not re.fullmatch(r'[a-zA-Z0-9_./ -]+',p) or p.startswith('/') or '..' in p.split('/') for p in files):
        return outcome(None,None,reason='快照路径或文件类型未核实')
    if not cap['protectedOk'] or any(files.get(k)!=v for k,v in read(i+'.protected.json').items()):
        return outcome(0,False,reason='保护文件变更')
    if i.endswith('001'):
        job=read('lsm.json')
        if any(h['path'] in files for h in job['hidden']['hiddenFiles']):return outcome(None,None,reason='隐藏文件重名')
        evidence=json.loads(isolated('lsm',['python3','-I','-B','-c',(ROOT/'storage.py').read_text('utf8')],dict(job,files=files),180))
        checks=[t['passed'] for t in evidence['tests']]
        recovery={k:x['passed'] for k,x in evidence['observations'].items()}
        checks[3]=checks[3] and all(recovery.values())
        perf=(evidence['metrics'] or {}).get('perf_points')
    else:
        suite=read(i+'.suite.json')
        if any(h['path'] in files for h in suite['hiddenFiles']):return outcome(None,None,reason='隐藏文件重名')
        obs=json.loads(isolated('go',['/usr/bin/python3','-I','-B','-c',GO],dict(files=files,suite=suite),320))
        checks=obs['checks']
        if len(checks)!=6:
            if obs['compile'] and not obs['collision']:return outcome(0,False,build=False,checks=checks)
            return outcome(None,None,reason='编译冲突或测试未执行',details=obs)
        recovery=None
        perf=obs['perf']
    if len(checks)!=6:raise ValueError('missing tests')
    if all(checks) and perf is None:return outcome(None,None,checks=checks,reason='未取得性能回执')
    score=round(sum(checks)*10+(min(40,max(0,perf)) if all(checks) else 0),2)
    return outcome(score,score>=99.99,checks=checks,recovery=recovery,performance=perf,eligible=all(checks))
