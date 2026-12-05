from pathlib import Path
import datetime,hashlib,json,os,shutil,subprocess,sys,time,uuid
R=Path(__file__).resolve().parent
def ref(p):return {'path':p.as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
def save(p,x):
    p.parent.mkdir(parents=True,exist_ok=True)
    with p.open('x',encoding='utf-8') as f:json.dump(x,f,ensure_ascii=False,indent=2);f.write('\n')
program_seconds=float(sys.argv[3]);assert 0<program_seconds<=120;source=Path(sys.argv[1]);out=Path(sys.argv[2]);assert not out.exists(),'NO_PROGRAM_REPLAY';out.mkdir(parents=True)
workspace=out/'workspace';workspace.mkdir()
index=json.loads((R/'host/development-cases.v2.json').read_text(encoding='utf-8'))
shutil.copyfile(source,workspace/'submission.py');shutil.copyfile(R/'program-entry.py',workspace/'program-entry.py')
save(workspace/'input-cases.json',index)
name='zx-signedpdf11-'+uuid.uuid4().hex;deadline=time.monotonic()+program_seconds;steps=[];created=False;runtime=None;failure=None
def run(args):
    remaining=deadline-time.monotonic()
    if remaining<=0:raise subprocess.TimeoutExpired(args,program_seconds)
    p=subprocess.run(['docker',*args],capture_output=True,encoding='utf-8',errors='replace',timeout=remaining,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    steps.append({'stage':args[0],'status':p.returncode,'remainingSecondsAtStart':remaining});return p
save(out/'attempt.json',{'source':ref(source),'inputIndex':ref(R/'host/development-cases.v2.json'),'container':name,
    'totalSeconds':program_seconds,'expectedOutputsMounted':False,'CPUs':1,'memoryMiB':2048,'network':False,'readOnly':True,'nonRoot':True,
    'image':'python:3.12-alpine','uniqueInputFiles':len(index['cases']),'sharedInputAliasesNotReexecuted':True})
try:
    p=run(['create','--log-driver=none','--name',name,'--pull=never','--network=none','--read-only','--user','65534:65534',
        '--memory','2048m','--cpus','1','--pids-limit','64','--tmpfs','/tmp:rw,noexec,nosuid,size=64m',
        '--mount','type=bind,source='+workspace.resolve().as_posix()+',target=/workspace,readonly',
        '--workdir','/workspace','--env','HOME=/tmp','python:3.12-alpine','python','-B','program-entry.py'])
    created=p.returncode==0;save(out/'create.json',{'status':p.returncode,'stdout':p.stdout,'stderr':p.stderr})
    if not created:failure={'class':'ContainerCreateError','phase':'create','message':p.stderr}
    else:
        remaining=deadline-time.monotonic()
        if remaining<=0:raise subprocess.TimeoutExpired(['docker','start'],program_seconds)
        with (out/'observations.jsonl').open('xb') as stdout,(out/'stderr.txt').open('xb') as stderr:
            child=subprocess.Popen(['docker','start','-a',name],stdout=stdout,stderr=stderr,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            try:status=child.wait(timeout=remaining)
            except subprocess.TimeoutExpired:
                child.kill();child.wait();runtime={'status':None}
                raise
            runtime={'status':status};steps.append({'stage':'start','status':status,'remainingSecondsAtStart':remaining})
            if status!=0:failure={'class':'ProgramProcessError','phase':'execute','message':'Program/world exited with status'+str(status)+'; actual stderr retained.'}
except subprocess.TimeoutExpired:
    failure={'class':'TimeoutExpired','phase':'whole_program','message':'Declared remaining shared program allowance exhausted; unfinished observations remain unknown.'}
finally:
    p=subprocess.run(['docker','rm','-f',name],capture_output=True,encoding='utf-8',errors='replace',timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    save(out/'closed.json',{'container':name,'status':p.returncode,'stdout':p.stdout,'stderr':p.stderr})
    assert p.returncode==0 or 'No such container' in p.stderr,'OWN_CONTAINER_CLEANUP_FAILED'
save(out/'execution.json',{'container':name,'created':created,'actuallyStarted':runtime is not None,'steps':steps,
    'processStatus':runtime['status'] if runtime else None,'error':failure,
    'observations':ref(out/'observations.jsonl') if (out/'observations.jsonl').exists() else None,
    'stderr':ref(out/'stderr.txt') if (out/'stderr.txt').exists() else None,'cleanup':ref(out/'closed.json'),
    'expectedOutputsMounted':False,'uniqueFileCount':len(index['cases']),'actualProgramExecutions':int(runtime is not None)})
print(json.dumps({'execution':ref(out/'execution.json'),'error':failure,'programExecutions':int(runtime is not None)}))
