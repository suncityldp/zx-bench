import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {requireStructuredPython} from '../evaluators/structuredPythonRuntime.js';

const root=fileURLToPath(new URL('../../../../',import.meta.url));
export function graderEnvironment(out:string){
 const temp=path.join(out,'temp');
 return {...process.env,TEMP:temp,TMP:temp,PYTHONDONTWRITEBYTECODE:'1',ZXBENCH_PYTHON:requireStructuredPython('grader').executable};
}

export class GraderFailure extends Error {
 constructor(readonly detail:{cause:string;code:number|null;signal:string|null;stderrFile:string;stderr:string;exitFile:string}){
  super('GRADER_PROCESS_FAILED: '+detail.cause);
 }
 get evidence(){
  const d=this.detail;
  return [`GRADING_UNAVAILABLE: GRADER_PROCESS_FAILED (${d.cause} exit=${d.code} signal=${d.signal})`,
   'GRADER_STDERR: '+d.stderr,'GRADER_STDERR_FILE: '+d.stderrFile];
 }
}

function diagnostic(file:string){
 const fd=fs.openSync(file,'r');
 try{
  const tail=Buffer.alloc(4096);
  const n=fs.readSync(fd,tail,0,tail.length,Math.max(0,fs.fstatSync(fd).size-tail.length));
  const text=tail.toString('utf8',0,n);
  return (text.match(/^(?:.*ERR_MODULE_NOT_FOUND.*|.*ModuleNotFoundError:.*|.*spawnSync.*ENOENT.*|^AssertionError.*|^Error: .*|^\w+Error: .*)$/m)?.[0]??text.trim().slice(-400))
   .replace(/\s+/g,' ').slice(0,400);
 }finally{fs.closeSync(fd);}
}

export async function runFrozenGrader(command:string,args:string[],out:string,output:string,options:{timeout?:number;suffix?:string;native?:boolean}={}){
 const env=graderEnvironment(out);
 if(command==='python'){
  command=env.ZXBENCH_PYTHON;
  if(args[0]==='-P')args[0]='-I';
 }else if(command==='node')command=process.execPath;
 const name=options.suffix?'grade-'+options.suffix:'grade';
 const stderrFile=path.join(out,name+'.stderr.txt'),exitFile=path.join(out,(options.native?'grader':name)+'-exit.json');
 const stdout=fs.openSync(path.join(out,name+'.stdout.txt'),'wx');
 let stderr:number|undefined;
 try{
  const fd=stderr=fs.openSync(stderrFile,'wx');
  const {code,signal,error,timedOut}=await new Promise<{code:number|null;signal:string|null;error?:NodeJS.ErrnoException;timedOut:boolean}>(resolve=>{
   const child=spawn(command,args,{cwd:root,windowsHide:true,env,stdio:['ignore',stdout,fd]});
   let error:NodeJS.ErrnoException|undefined,timedOut=false;
   const timer=options.timeout?setTimeout(()=>{timedOut=true;child.kill('SIGKILL');},options.timeout):undefined;
   child.once('error',e=>{error=e;});
   child.once('close',(code,signal)=>{clearTimeout(timer);resolve({code,signal,error,timedOut});});
  });
  const finish=(cause?:string,extra?:string)=>{
   const summary=cause?(extra||diagnostic(stderrFile)).replace(/(?:Bearer\s+|(?:api[_-]?key|token|password)\s*[=:]\s*)[^\s,]+|sk-[\w-]+/gi,'[redacted]').replace(/\s+/g,' ').slice(0,400):'';
   if(cause==='nonzero_exit'){
    if(summary.includes('ERR_MODULE_NOT_FOUND'))cause='node_module_missing';
    else if(summary.includes('ModuleNotFoundError'))cause='python_module_missing';
    else if(summary.includes('ENOENT'))cause='nested_executable_missing';
   }
   const detail={code,signal,stderrFile,exitFile,cause:cause??'ok',stderr:summary};
   fs.writeFileSync(exitFile,JSON.stringify(detail,null,2)+'\n',{flag:'wx'});
   if(cause)throw new GraderFailure(detail);
  };
  if(error||code!==0||timedOut)finish(timedOut?'timeout':error?.code??(signal?'signal':'nonzero_exit'),error?.message);
  let graded;
  try{graded=JSON.parse(fs.readFileSync(output,'utf8').replace(/^\uFEFF/,''));}
  catch(e){finish((e as NodeJS.ErrnoException).code??'invalid_result','Invalid or absent grader output');}
  if(!graded||typeof graded!=='object'||Array.isArray(graded))finish('invalid_result');
  // The isolated syntax pass parses source without running candidate code.
  if(graded.suite?.compiled===false&&graded.suite.details?.[0]?.timedOut)
   finish('syntax_check_timeout','Isolated parser timed out before candidate execution');
  if(graded.infrastructureError&&graded.score==null)finish('grader_infrastructure',String(graded.infrastructureError).slice(0,300));
  finish();
  return graded;
 }finally{fs.closeSync(stdout);if(stderr!==undefined)fs.closeSync(stderr);}
}
