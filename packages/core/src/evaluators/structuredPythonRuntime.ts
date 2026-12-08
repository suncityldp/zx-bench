import {spawnSync, type SpawnSyncReturns, type SpawnSyncOptionsWithStringEncoding} from 'node:child_process';
import {isAbsolute} from 'node:path';

export type StructuredPythonCapability = 'formats' | 'yaml' | 'jsonschema';
type Runner = (command:string,args:string[],options:SpawnSyncOptionsWithStringEncoding)=>SpawnSyncReturns<string>;
type Runtime = {executable:string;version:number[]};

/**
 * Debian/Ubuntu/Fedora 默认只提供 `python3`，而冻结的评分命令一律写死
 * `graderCommand: ['python', …]`。未显式配置 ZXBENCH_PYTHON 时按此顺序探测，
 * 命中后缓存解释器的绝对路径；显式配置仍然只使用配置值（不静默回退）。
 */
export const PYTHON_COMMAND_CANDIDATES = ['python','python3'] as const;

/** 冻结评分命令里可能是解释器占位符的写法（python / python3 / python3.11）。 */
export function isPythonCommand(command:string):boolean{
 return /^python(?:3(?:\.\d+)?)?$/i.test(command.trim());
}

/** Only trusted bootstrap code is retried; candidate schema/format execution keeps its own bounds. */
export function createStructuredPythonRuntime(run:Runner=spawnSync,configured=()=>process.env.ZXBENCH_PYTHON?.trim()||undefined){
 const verified=new Map<StructuredPythonCapability,Runtime>();
 return function requireRuntime(capability:StructuredPythonCapability='formats'):Runtime {
  const previous=verified.get(capability);if(previous)return previous;
  const configuredCommand=configured();
  const candidates=configuredCommand?[configuredCommand]:[...PYTHON_COMMAND_CANDIDATES];
  const imports=capability==='yaml'?'; import yaml; assert yaml.__version__=="6.0.3"'
   :capability==='jsonschema'?'; import importlib.metadata; assert importlib.metadata.version("jsonschema")=="4.26.0"':'';
  const minimumMinor=capability==='jsonschema'?10:11;
  const script=(capability==='jsonschema'?'import sys,json':'import sys,json,csv,tomllib,xml.etree.ElementTree')
   +`; assert sys.version_info >= (3,${minimumMinor})`+imports
   +'; print(json.dumps({"executable":sys.executable,"version":list(sys.version_info[:3])}))';
  const failures:Array<Record<string,unknown>>=[];
  for(const command of candidates){
   for(let attempt=1;attempt<=2;attempt++){
    const result=run(command,['-c',script],{encoding:'utf8',timeout:5000,maxBuffer:128*1024,windowsHide:true});
    if(!result.error&&result.status===0){
     try{const runtime=JSON.parse(result.stdout.trim()) as Runtime;
      if(!isAbsolute(runtime.executable)||!Array.isArray(runtime.version)||runtime.version[0]<3
        ||runtime.version[0]===3&&runtime.version[1]<minimumMinor)throw Error('Invalid Python runtime attestation');
      verified.set(capability,runtime);return runtime;
     }catch(error){throw Error('STRUCTURED_PYTHON_PROBE_INVALID: '+String(error));}
    }
    const errorCode=(result.error as NodeJS.ErrnoException|undefined)?.code;
    if(attempt===1&&['ETIMEDOUT','EAGAIN'].includes(errorCode??''))continue;
    // 该候选不可用（ENOENT / 版本过低 / 缺依赖）→ 记录后尝试下一个候选。
    failures.push({command,attempt,exitCode:result.status,signal:result.signal,errorCode,error:result.error?.message,
     stderr:(result.stderr??'').slice(0,2000),stdout:(result.stdout??'').slice(0,500)});
    break;
   }
  }
  const first=failures[0]??{};
  throw Error('STRUCTURED_PYTHON_UNAVAILABLE: '+JSON.stringify({capability,command:candidates[0],candidates,
   attempt:first.attempt??1,exitCode:first.exitCode??null,signal:first.signal??null,errorCode:first.errorCode,
   error:first.error,stderr:first.stderr,stdout:first.stdout,failures}));
 };
}
export const requireStructuredPython=createStructuredPythonRuntime();

/** 冻结评分命令中的 `python` 占位符应使用的、已通过能力探针的绝对解释器路径。 */
export function hostPythonExecutable(capability:StructuredPythonCapability='formats'):string{
 return requireStructuredPython(capability).executable;
}
