from pathlib import Path
import sys,json,hashlib,datetime,subprocess
S=Path(__file__).resolve().parent
HERE=Path(__file__).resolve().parent
def ref(p):return {'path':p.as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
def save(p,x):
 p.parent.mkdir(parents=True,exist_ok=True)
 with p.open('x',encoding='utf-8') as f:json.dump(x,f,ensure_ascii=False,indent=2,allow_nan=False);f.write('\n')
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
answer=Path(sys.argv[1]);out=Path(sys.argv[2]);out.mkdir(parents=True,exist_ok=False)
initial={p.as_posix():ref(p) for p in (S/'public').rglob('*') if p.is_file()}
error=None;artifact=None;execution=None;parsed=False;result=None;mode='not_delivered'
try:body=answer.read_text(encoding='utf-8-sig').strip()
except (OSError,UnicodeError) as exc:error={'class':type(exc).__name__,'message':str(exc)}
if error is None:
 label=None
 if body.startswith('```'):
  lines=body.splitlines();label=lines[0].strip().casefold()
  if label not in ['```json','```python','```py','```'] or len(lines)<2 or lines[-1].strip()!='```':error={'class':'ArtifactDeliveryError','message':'Expected one complete JSON or Python fence; no content repair.'}
  else:body='\n'.join(lines[1:-1]).strip()
 if error is None:
  mode='python' if label in ['```python','```py'] else 'json' if label=='```json' or body.startswith(('{','[')) else 'python'
  artifact=out/('submission.py' if mode=='python' else 'submission.json');artifact.write_text(body+'\n',encoding='utf-8')
  if mode=='json':
   try:
    def invalid_constant(value):raise ValueError('Non-JSON numeric constant: '+value)
    result=json.loads(body,parse_constant=invalid_constant);parsed=True
   except (ValueError,UnicodeError) as exc:error={'class':type(exc).__name__,'message':str(exc)}
  else:
   p=subprocess.run([sys.executable,'-E','-B','-X','utf8',str(S/'execute-program-once.py'),str(artifact),str(out/'program')],capture_output=True,text=True,encoding='utf-8',creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
   save(out/'executor-process.json',{'status':p.returncode,'stdout':p.stdout,'stderr':p.stderr})
   if p.returncode:raise RuntimeError('PROGRAM_WRAPPER_FAILURE_NO_REPLAY: '+p.stderr)
   execution=read(out/'program/execution.json');records=[]
   if execution['observations']:
    for line in Path(execution['observations']['path']).read_bytes().splitlines(keepends=True):
     if not line.endswith((b'\n',b'\r')):continue
     try:item=json.loads(line)
     except (ValueError,UnicodeError):continue
     if isinstance(item,dict) and item.get('id')=='R100':records.append(item)
   if execution['inputProtected'] is not True:error={'class':'InputProtectionError','message':'Mounted public input changed.'}
   elif len(records)!=1:error={'class':'ProgramCaptureUnknown','message':'Expected exactly one complete internal result record.','executionError':execution['error']}
   elif records[0].get('executionError'):error={'class':'ProgramExecutionUnknown','actual':records[0]['executionError']}
   else:result=records[0].get('returned');parsed=True
protected=all(ref(Path(p))==v for p,v in initial.items())
if not protected:error={'class':'InputProtectionError','message':'Frozen public input changed.'};parsed=False
if parsed:save(out/'actual-return.json',result)
save(out/'capture.json',{'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'mode':mode,'protectedInput':protected,'sourceArtifact':ref(artifact) if artifact else None,'result':ref(out/'actual-return.json') if parsed else None,'parseSucceeded':parsed,'error':error,'program':ref(out/'program/execution.json') if execution else None,'actualProgramExecutions':execution['actualProgramExecutions'] if execution else 0,'scoringNotYetInvoked':True})
subprocess.run(['node',str(S/'grade-once.mjs'),str(out),str(out/'normal.json')],check=True)
