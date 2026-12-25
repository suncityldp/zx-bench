import {spawnSync, type SpawnSyncReturns, type SpawnSyncOptionsWithStringEncoding} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {isAbsolute} from 'node:path';

export type StructuredPythonCapability = 'formats' | 'yaml' | 'jsonschema' | 'grader';
type Runner = (command:string,args:string[],options:SpawnSyncOptionsWithStringEncoding)=>SpawnSyncReturns<string>;
type Runtime = {executable:string;version:number[]};

/** Only trusted bootstrap code is retried; candidate schema/format execution keeps its own bounds. */
export function createStructuredPythonRuntime(run:Runner=spawnSync,configured:()=>string|undefined=()=>process.env.ZXBENCH_PYTHON?.trim()||undefined){
 const verified=new Map<string,Runtime>();
 return function requireRuntime(capability:StructuredPythonCapability='formats',refresh=false):Runtime {
  const explicit=configured()?.trim()||undefined;
  const candidates=explicit?[explicit]:['python','python3'];
  const key=JSON.stringify([explicit??null,capability]);
  if(refresh)verified.delete(key);
  const previous=verified.get(key);if(previous)return previous;
  const imports=capability==='yaml'?'; import yaml; assert yaml.__version__=="6.0.3"'
   :capability==='jsonschema'?'; import importlib.metadata; assert importlib.metadata.version("jsonschema")=="4.26.0"':'';
  const minimumMinor=capability==='jsonschema'?10:11;
  const script=(capability==='jsonschema'||capability==='grader'?'import sys,json':'import sys,json,csv,tomllib,xml.etree.ElementTree')
   +`; assert sys.version_info >= (3,${minimumMinor})`+imports
   +(capability==='grader'?'; import runpy; runpy.run_path(sys.argv.pop(1))':'')
   +'; print(json.dumps({"executable":sys.executable,"version":list(sys.version_info[:3])}))';
  const args=capability==='grader'
   ? ['-I','-B','-X','utf8','-c',script,
     fileURLToPath(new URL('../../../../scripts/verify-grader.py',import.meta.url)),
     fileURLToPath(new URL('../../../../data/execution/requirements.txt',import.meta.url))]
   : ['-c',script];
  const failures:Array<Record<string,unknown>>=[];
  for(const command of candidates){
   for(let attempt=1;attempt<=2;attempt++){
    const result=run(command,args,{encoding:'utf8',timeout:capability==='grader'?30000:5000,maxBuffer:128*1024,windowsHide:true});
    if(!result.error&&result.status===0){
     try{const runtime=JSON.parse(result.stdout.trim()) as Runtime;
      if(!isAbsolute(runtime.executable)||!Array.isArray(runtime.version)||runtime.version.length!==3
        ||!runtime.version.every(v=>Number.isSafeInteger(v)&&v>=0)||runtime.version[0]!==3||runtime.version[1]<minimumMinor)
       throw Error('Invalid Python runtime attestation');
      verified.set(key,runtime);return runtime;
     }catch(error){throw Error('STRUCTURED_PYTHON_PROBE_INVALID: '+String(error));}
    }
    const errorCode=(result.error as NodeJS.ErrnoException|undefined)?.code;
    if(attempt===1&&['ETIMEDOUT','EAGAIN'].includes(errorCode??''))continue;
    failures.push({command,attempt,exitCode:result.status,signal:result.signal,errorCode,error:result.error?.message,
     stderr:(result.stderr??'').slice(0,2000),stdout:(result.stdout??'').slice(0,500)});
    break;
   }
  }
  throw Error('STRUCTURED_PYTHON_UNAVAILABLE: '+JSON.stringify({capability,...failures[0],failures}));
 };
}
export const requireStructuredPython=createStructuredPythonRuntime();

/** Resolve only the unversioned Python placeholder in a frozen grader command. */
export function resolveFrozenGraderCommand(command:string):string{
 return command==='python'?requireStructuredPython('grader').executable:command;
}
export const isPythonRuntimeFailure=(failure:string|null)=>Boolean(failure&&/^(?:STRUCTURED_PYTHON_UNAVAILABLE|STRUCTURED_PYTHON_PROBE_INVALID):/.test(failure));
