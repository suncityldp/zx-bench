import fs from'node:fs';import path from'node:path';import assert from'node:assert/strict';import{createHash}from'node:crypto';
import {DockerSession} from '../../../packages/core/dist/execution/sessionRunner.js';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
function execute(container,args,timeout=120000) {
 const start=Date.now();
 return new Promise(resolve=>execFile('docker',['exec',container,...args],{timeout,windowsHide:true,maxBuffer:67108864,encoding:'utf8'},(err,stdout,stderr)=>resolve({exitCode:err?(typeof err.code==='number'?err.code:null):0,timedOut:!!err?.killed,stdout,stderr,durationMs:Date.now()-start})));
}
async function saveRun(s,program,pub,tool,args,ordinal,out){
 assert.equal(tool,'save_run_solver');assert.equal(typeof args.module_source,'string');
 const name='native-payload-'+(ordinal+1)+'.json';
 save(s.workspaceRoot+'/'+name,{module_source:args.module_source,extra_python:args.extra_python??''});
 const code=`import json,pathlib,sys,io,contextlib,traceback,hashlib,xml.etree.ElementTree as ET
p=json.load(open('/seed/${name}'))
pathlib.Path('solution/solver.py').write_text(p['module_source'],encoding='utf-8')
logs=io.StringIO()
try:
 with contextlib.redirect_stdout(logs):
  if p['extra_python']:exec(compile(p['extra_python'],'<extra-python>','exec'),{'__name__':'__main__'})
  public=json.load(open('/workspace/public.json'))
  sys.path.insert(0,'/workspace/solution');sys.path.insert(0,'/workspace')
  from solution import solver
  value=solver.solve(public['instance'])
  if not isinstance(value,str):raise TypeError('solve(payload) must return the complete SVG string')
  encoded=value.encode('utf-8')
  pathlib.Path('solution/answer.svg').write_bytes(encoded)
 print(json.dumps(dict(savedModule=True,savedSVG=True,state='svg_saved',svgBytes=len(encoded),svgSha256=hashlib.sha256(encoded).hexdigest(),debugStdout=logs.getvalue())))
except BaseException as e:
 print(json.dumps(dict(savedModule=True,savedSVG=False,state='saved_with_program_error',errorType=type(e).__name__,message=str(e),debugStdout=logs.getvalue())))
`;
 return program(code);
}
export const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,'')),sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex'),ref=p=>({path:p,sha256:sha(p)});
export function save(p,x){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(x,null,2)+'\n',{flag:'wx'});}
export function candidateTask(arm){return read(fileURLToPath(new URL('./'+arm+'/public.json',import.meta.url)));}
export async function createWorld(arm,out){
 const pub=candidateTask(arm);fs.mkdirSync(out+'/temp',{recursive:true});const s=await DockerSession.create({image:'python:3.12-alpine',expectedImageId:'sha256:d09d15e60962ca365d1cd544a48773bac9d33f2fb1b00f2aa0deec78ade7dc31',memoryMb:2048,workspaceMb:64,timeoutMs:3750000,maxOutputBytes:67108864,files:[{path:'public.json',content:JSON.stringify(pub)},{path:'solution/solver.py',content:'def solve(instance):\n    raise NotImplementedError("Implement solve(instance) in this file")\n'}]});
 save(out+'/owned-world.json',{containerName:s.containerName,workspaceRoot:s.workspaceRoot,imageId:s.imageId,goldMounted:false,oneDashboardInstance:true});
 const ready=await execute(s.containerName,['python3','-I','-B','-c',"import shutil;shutil.copytree('/seed/solution','/workspace/solution',dirs_exist_ok=True)"],120000);save(out+'/setup.json',ready);if(ready.exitCode!==0){await s.close();save(out+'/world-closed.json',{containerName:s.containerName,closeReturned:true});throw Error('Setup unknown before candidate call')}
 let ordinal=0,closed=false;const start=Date.now();
 async function program(code,deadlineAt=start+3600000){const n='program-'+(++ordinal)+'.py';fs.writeFileSync(s.workspaceRoot+'/'+n,code,{flag:'wx'});const remaining=deadlineAt-Date.now();assert(remaining>0);return execute(s.containerName,['python3','-I','-B','-c',`exec(compile(open('/seed/${n}','rb').read(),'<candidate-or-observer>','exec'))`],Math.min(remaining,120000));}
 async function nativeCall(tool,args,deadlineAt){return saveRun(s,code=>program(code,deadlineAt),pub,tool,args,ordinal,out)}
 return{session:s,async call(tool,args,remainingMs,context){return nativeCall(tool,args,context?.deadlineAt)},async apply(files){save(s.workspaceRoot+'/patch-'+ordinal+'.json',files);const file='/seed/patch-'+ordinal+'.json';return program(`import json,pathlib,base64\nfor p,v in json.load(open('${file}')).items():\n q=pathlib.Path('/workspace/solution')/p\n if p.startswith('/') or '..'in pathlib.PurePosixPath(p).parts:raise ValueError('unsafe solution path')\n q.parent.mkdir(parents=True,exist_ok=True)\n q.write_bytes(base64.b64decode(v))\n`);},async capture(){
  const code=String.raw`import json,pathlib,base64,hashlib
files={};root=pathlib.Path('/workspace/solution')
for p in root.rglob('*'):
 if '__pycache__'in p.parts:continue
 if p.is_symlink():raise ValueError('symlink solution unsupported/unknown')
 if p.is_file():files[p.relative_to(root).as_posix()]=base64.b64encode(p.read_bytes()).decode()
protected=pathlib.Path('/workspace/public.json').read_bytes()==pathlib.Path('/seed/public.json').read_bytes()
print(json.dumps(dict(files=files,protectedOk=protected)))`;
  const name='capture-solution.py';fs.writeFileSync(s.workspaceRoot+'/'+name,code,{flag:'wx'});const c=await execute(s.containerName,['python3','-I','-B','-c',`exec(compile(open('/seed/${name}','rb').read(),'<trusted-physical-capture>','exec'))`],120000);save(out+'/physical-capture-process.json',c);if(c.exitCode!==0)return {available:false,parseSucceeded:false,state:'physical_solution_unknown'};const answer=JSON.parse(c.stdout);save(out+'/physical-solution.json',answer);return {available:true,parseSucceeded:true,answer,state:'physical_solution_captured',capture:ref(out+'/physical-solution.json')};},async runTrusted(code){return program(code)},async close(){if(closed)return;closed=true;await s.close();save(out+'/world-closed.json',{containerName:s.containerName,closeReturned:true});}};
}

export function definitions(){return[{type:'function',function:{name:'save_run_solver',description:'Persist your complete Python solve(payload) module before executing optional standard-library extra_python and then solve on the one immutable public dashboard instance. A returned SVG string is saved as solution/answer.svg. Files persist, processes are fresh; a later failed call does not erase the last saved SVG.8reply/40minute source trajectory; each program invocation has the original120second whole budget or the remaining declared trajectory time, no private per-panel cap. No network, package installs or gold are available. Final prose is not the answer.',parameters:{type:'object',properties:{module_source:{type:'string'},extra_python:{type:'string'}},required:['module_source'],additionalProperties:false}}}];}
