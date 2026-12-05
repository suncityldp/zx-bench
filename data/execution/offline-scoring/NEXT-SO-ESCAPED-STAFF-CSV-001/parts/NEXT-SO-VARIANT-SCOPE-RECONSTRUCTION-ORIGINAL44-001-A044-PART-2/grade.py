from pathlib import Path
import json,subprocess,time,uuid,sys,shutil,hashlib
R=Path(__file__).resolve().parent
def ref(p):return {'path':p.as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
def save(p,x):
 p.parent.mkdir(parents=True,exist_ok=True)
 with p.open('x',encoding='utf-8') as f:json.dump(x,f,ensure_ascii=False,indent=2);f.write('\n')
answer=Path(sys.argv[1]);out=Path(sys.argv[2]);assert not (out/'normal-grade.json').exists(),'NO_NORMAL_REPLAY';out.mkdir(parents=True,exist_ok=True)
s=answer.read_text(encoding='utf-8').strip();mode='json';body=s;result=None;error=None;execution=None
if s.startswith('```'):
 lines=s.splitlines();tag=lines[0].strip().lower();mode='python' if tag in ['```python','```py'] else 'json'
 if len(lines)<2 or lines[-1].strip()!='```':error={'class':'AnswerContractError','message':'Incomplete outer code fence','phase':'final_delivery'}
 else:body='\n'.join(lines[1:-1])
elif not s.startswith('{'):mode='python'
if error is None and mode=='json':
 try:result=json.loads(body)
 except json.JSONDecodeError as e:error={'class':type(e).__name__,'message':str(e),'phase':'final_json_parse'}
elif error is None:
 workspace=out/'workspace';workspace.mkdir();(workspace/'solver.py').write_text(body,encoding='utf-8');shutil.copyfile(R/'public/task.execution-v2.json',workspace/'task.json');shutil.copyfile(R/'solver-entry.py',workspace/'solver-entry.py')
 name='zx-variant44-'+uuid.uuid4().hex;deadline=time.monotonic()+120;steps=[];created=False;runtime=None;cleanup=None
 def run(args):
  remaining=deadline-time.monotonic()
  if remaining<=0:raise subprocess.TimeoutExpired(args,120)
  p=subprocess.run(['docker',*args],capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=remaining,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
  steps.append({'stage':args[0],'status':p.returncode,'allowanceSeconds':remaining});return p
 try:
  p=run(['create','--name',name,'--pull=never','--network=none','--read-only','--user','65534:65534','--memory','512m','--cpus','1','--pids-limit','64','--tmpfs','/tmp:rw,noexec,nosuid,size=64m','--mount','type=bind,source='+workspace.resolve().as_posix()+',target=/workspace,readonly','--workdir','/workspace','--env','HOME=/tmp','python:3.12-alpine','python','-B','solver-entry.py']);created=p.returncode==0
  if not created:error={'class':'ContainerCreateError','message':p.stderr,'phase':'create'}
  else:
   p=run(['start','-a',name]);runtime={'status':p.returncode,'stdout':p.stdout,'stderr':p.stderr};q=run(['inspect','--format','{{.State.ExitCode}}|{{.Image}}',name]);runtime['inspectStatus']=q.returncode;runtime['containerExitAndImage']=q.stdout.strip()
   if p.returncode!=0 or q.returncode!=0 or not q.stdout.startswith('0|'):error={'class':'SolverExecutionError','message':p.stderr,'phase':'execute','returncode':p.returncode}
   else:
    try:result=json.loads(p.stdout)
    except json.JSONDecodeError as e:error={'class':type(e).__name__,'message':str(e),'phase':'program_return_json'}
 except subprocess.TimeoutExpired as e:error={'class':type(e).__name__,'message':'Declared shared120second program allowance exhausted','phase':'program_deadline'}
 finally:
  p=subprocess.run(['docker','rm','-f',name],capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
  cleanup={'status':p.returncode,'stdout':p.stdout,'stderr':p.stderr,'containerName':name};save(out/'container-cleanup.json',cleanup)
  assert p.returncode==0 or 'No such container' in p.stderr,'OWN_CONTAINER_CLEANUP_FAILED'
 execution={'containerName':name,'created':created,'steps':steps,'runtime':runtime,'cleanup':ref(out/'container-cleanup.json'),'declaredCalculationSeconds':120,'publicTask':ref(R/'public/task.execution-v2.json'),'noNetwork':True,'readOnly':True,'nonRoot':True,'goldMounted':False};save(out/'execution.json',execution)
if error is None and (not isinstance(result,dict) or set(result)!= {'outputs'} or not isinstance(result['outputs'],list)):
 error={'class':'AnswerContractError','message':'Return one object with an outputs list','phase':'returned_shape'}
expected=json.loads((R/'host/reference-expected.json').read_text(encoding='utf-8'))['outputs'];cases=[]
def equal(a,b):
 if isinstance(a,bool) or isinstance(b,bool):return type(a) is bool and type(b) is bool and a==b
 if isinstance(a,(int,float)) and isinstance(b,(int,float)):return a==b
 if type(a) is not type(b):return False
 if isinstance(a,dict):return a.keys()==b.keys() and all(equal(a[k],b[k]) for k in a)
 if isinstance(a,list):return len(a)==len(b) and all(equal(x,y) for x,y in zip(a,b))
 return a==b
if error is None:
 for i,gold in enumerate(expected):
  name=['records','pruning'][i]
  matches=[x for x in result['outputs'] if isinstance(x,dict) and name in x]
  got=matches[0] if len(matches)==1 else None
  cases.append({'testIndex':i,'deliverable':name,'full':equal(got,gold),'missing':len(matches)==0,'duplicateNamedDeliverable':len(matches)>1})
 if len(result['outputs'])>len(expected):error={'class':'AnswerContractError','message':'Extra outputs not requested; cannot silently choose a subset','phase':'returned_case_count'}
score=None if error else sum(50 for c in cases if c['full']);full=None if error else all(c['full'] for c in cases)
if result is not None:save(out/'observed-result.json',result)
n={'state':'delivery_or_execution_unknown' if error else 'normal_scored','score':score,'full':full,'mode':mode,'cases':cases,'error':error,'actualProgramExecutions':int(execution is not None and execution['runtime'] is not None),'programExecution':ref(out/'execution.json') if execution else None,'answer':ref(answer),'public':ref(R/'public/complete-input.execution-v2.txt'),'task':ref(R/'public/task.execution-v2.json'),'expected':ref(R/'host/reference-expected.json'),'contract':ref(R/'answer-contract.json'),'grader':ref(Path(__file__)),'noPerFieldOrProofPoints':True,'booleanNumericConflationRejected':True,'substantiveErrorFacts':[],'noInternalCauseInferredFromExactMismatch':True,'APIJudge':0,'newCandidateCalls':0}
save(out/'normal-grade.json',n);print(json.dumps({k:n[k] for k in ['state','score','full','mode','cases','error','actualProgramExecutions']},ensure_ascii=False))
