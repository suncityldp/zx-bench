from pathlib import Path
import json,hashlib,subprocess,time,sys,uuid,os,shutil
R=Path(__file__).resolve().parent
def ref(p):return {'path':p.as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
def save(p,x):
 p.parent.mkdir(parents=True,exist_ok=True)
 with p.open('x',encoding='utf-8')as f:json.dump(x,f,ensure_ascii=False,indent=2);f.write('\n')
source=Path(sys.argv[1]);out=Path(sys.argv[2]);assert not out.exists(),'NO_PROGRAM_REPLAY';out.mkdir(parents=True)
workspace=out/'workspace';workspace.mkdir()
shutil.copyfile(R/'public/cases.v2.json',workspace/'cases.json')
shutil.copyfile(source,workspace/'candidate.py');shutil.copyfile(R/'program-entry.py',workspace/'program-entry.py')
initialPayload=ref(R/'public/cases.v2.json');initialMountedPayload=ref(workspace/'cases.json')
name='zx-so100-url-'+uuid.uuid4().hex;deadline=time.monotonic()+120;steps=[];runtime=None;created=False;failure=None
def run(args):
 remaining=deadline-time.monotonic()
 if remaining<=0:raise subprocess.TimeoutExpired(args,120)
 p=subprocess.run(['docker',*args],capture_output=True,encoding='utf-8',errors='replace',timeout=remaining,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
 steps.append({'stage':args[0],'status':p.returncode,'remainingSecondsAtStart':remaining});return p
save(out/'attempt.json',{'source':ref(source),'payload':initialPayload,'mountedPayload':initialMountedPayload,'container':name,'totalSeconds':120,'expectedOutputsMounted':False,'singlePublicPayloadCopied':True,'CPUs':1,'memoryMiB':512,'network':False,'readOnly':True,'nonRoot':True})
try:
 p=run(['create','--log-driver=none','--name',name,'--pull=never','--network=none','--read-only','--user','65534:65534','--memory','512m','--cpus','1','--pids-limit','64','--tmpfs','/tmp:rw,noexec,nosuid,size=64m','--mount','type=bind,source='+workspace.resolve().as_posix()+',target=/work,readonly','--workdir','/work','--env','HOME=/tmp','python:3.12-alpine','python','-B','program-entry.py']);created=p.returncode==0
 save(out/'create.json',{'status':p.returncode,'stdout':p.stdout,'stderr':p.stderr})
 if not created:failure={'class':'ContainerCreateError','phase':'create','message':p.stderr}
 else:
  p=run(['start','-a',name]);runtime={'status':p.returncode,'stdout':p.stdout,'stderr':p.stderr}
  if p.returncode!=0:failure={'class':'ProgramProcessError','phase':'execute','message':p.stderr}
except subprocess.TimeoutExpired as exc:
 runtime={'status':None,'stdout':(exc.stdout or b'').decode('utf-8',errors='replace')if isinstance(exc.stdout,bytes)else exc.stdout or'','stderr':(exc.stderr or b'').decode('utf-8',errors='replace')if isinstance(exc.stderr,bytes)else exc.stderr or''};failure={'class':'TimeoutExpired','phase':'whole_program','message':'Declared shared120second allowance exhausted; unfinished cases remain unknown.'}
finally:
 p=subprocess.run(['docker','rm','-f',name],capture_output=True,encoding='utf-8',errors='replace',timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
 save(out/'closed.json',{'container':name,'status':p.returncode,'stdout':p.stdout,'stderr':p.stderr});assert p.returncode==0 or'No such container'in p.stderr,'OWN_CONTAINER_CLEANUP_FAILED'
if runtime:
 with(out/'observations.jsonl').open('x',encoding='utf-8')as f:f.write(runtime['stdout'])
 with(out/'stderr.txt').open('x',encoding='utf-8')as f:f.write(runtime['stderr'])
save(out/'execution.json',{'container':name,'created':created,'actuallyStarted':runtime is not None,'steps':steps,'processStatus':runtime['status']if runtime else None,'error':failure,'observations':ref(out/'observations.jsonl')if runtime else None,'stderr':ref(out/'stderr.txt')if runtime else None,'cleanup':ref(out/'closed.json'),'expectedOutputsMounted':False,'inputProtected':ref(R/'public/cases.v2.json')==initialPayload and ref(workspace/'cases.json')==initialMountedPayload,'fullCaseCount':1,'actualProgramExecutions':int(runtime is not None)})
print(json.dumps({'execution':ref(out/'execution.json'),'error':failure,'programExecutions':int(runtime is not None)}))
