from hashlib import sha256
from pathlib import Path
import json,subprocess,sys,time,uuid

def read(p):return json.loads(Path(p).read_text(encoding='utf-8-sig'))
def ref(p):
 p=Path(p);return {'path':p.as_posix(),'sha256':sha256(p.read_bytes()).hexdigest()}
def save(p,x):
 with Path(p).open('x',encoding='utf-8') as f:json.dump(x,f,ensure_ascii=False,indent=2)

RUNNER="""import json,solver
with open('inputs.json',encoding='utf-8') as f:
    incoming=json.load(f)
output=[]
for index,case in enumerate(incoming):
    try:
        output.append({'result':solver.solve(case)})
    except Exception as e:
        output.append({'error':type(e).__name__,'detail':str(e)[:300]})
    # Preserve the observation at return time rather than leaving live Python references in the runner.
    output[-1]=json.loads(json.dumps(output[-1],ensure_ascii=False,allow_nan=False))
print(json.dumps(output,ensure_ascii=False,allow_nan=False))
"""
IMAGE='sha256:d09d15e60962ca365d1cd544a48773bac9d33f2fb1b00f2aa0deec78ade7dc31'

def execute(body,cases,out):
    work=out/'input'
    work.mkdir()
    (work/'solver.py').write_text(body,encoding='utf-8',newline='\n')
    (work/'runner.py').write_text(RUNNER,encoding='utf-8',newline='\n')
    save(work/'inputs.json',cases)
    name='zx-a047-'+uuid.uuid4().hex
    opts={'capture_output':True,'encoding':'utf-8','errors':'replace','creationflags':getattr(subprocess,'CREATE_NO_WINDOW',0)}
    create=subprocess.run(['docker','create','--name',name,'--pull=never','--network=none','--read-only',
       '--cap-drop','ALL','--security-opt','no-new-privileges','--user','65534:65534','--memory','512m','--cpus','1',
       '--pids-limit','32','--log-driver','none','--mount',f'type=bind,source={work.resolve().as_posix()},target=/work,readonly',
       '--workdir','/work',IMAGE,'python','-B','runner.py'],timeout=20,**opts)
    if create.returncode:
        return None,{'state':'environment_unknown','stage':'create','error':create.stderr[:500]}
    stdout=out/'program.stdout'
    stderr=out/'program.stderr'
    deadline=time.monotonic()+120
    blocked=None
    try:
        with stdout.open('xb') as printout,stderr.open('xb') as log:
            with subprocess.Popen(['docker','start','-a',name],stdout=printout,stderr=log,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0)) as running:
                while running.poll() is None:
                    if time.monotonic()>=deadline or stdout.stat().st_size+stderr.stat().st_size>1048576:
                         blocked='program_time_or_output_limit'
                         running.kill();running.wait(timeout=4)
                         break
                    time.sleep(.15)
        state=subprocess.run(['docker','inspect','--format','{{.State.Status}}|{{.State.ExitCode}}|{{.State.OOMKilled}}|{{.Image}}',name],timeout=10,**opts)
    finally:
        cleanup=subprocess.run(['docker','rm','-f',name],timeout=12,**opts)
        if cleanup.returncode:raise RuntimeError('Own fixture container cleanup failed')
    if blocked:
        return None,{'state':'program_limit_unresolved','cause':blocked}
    record={'image':IMAGE,'process':state.stdout.strip(),'stdout':ref(stdout),'stderr':ref(stderr)}
    if state.returncode or not state.stdout.startswith('exited|'):
        return None,{'state':'environment_unknown',**record}
    if stdout.stat().st_size+stderr.stat().st_size>1048576:
        return None,{'state':'program_limit_unresolved',**record}
    if not state.stdout.startswith('exited|0|false|'):
        err=stderr.read_text(encoding='utf-8',errors='replace').splitlines()
        attributable=bool(err and any(t in err[-1] for t in ('SyntaxError:','IndentationError:','ImportError:','AttributeError:')))
        return None,{'state':'program_execution_error' if attributable else 'program_execution_unresolved','summary':err[-1][:300] if err else '',**record}
    try:
        data=read(stdout)
    except (ValueError,UnicodeError):
        return None,{'state':'program_output_unknown',**record}
    if not isinstance(data,list) or len(data)!=len(cases):
        return None,{'state':'program_output_unknown',**record}
    return data,{'state':'program_executed',**record}

