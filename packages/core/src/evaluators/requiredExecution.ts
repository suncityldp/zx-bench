import {posix} from 'node:path';
export interface ExecutionEvent {path:string;argv:string[];cwd:string;pid:number;parentPid?:number;exitCode:number|null;executable?:string}
export interface RequiredExecution {path?:string;command?:string;args?:string[];argPattern?:string;requireSuccess?:boolean;direct?:boolean;exitCodes?:number[];anyOf?:RequiredExecution[];descendant?:{command:string;args?:string[]}}
export function isExecutionRule(value:unknown):boolean {
  const r=value as RequiredExecution|undefined;
  if(!r||typeof r!=='object'||Array.isArray(r))return false;
  if(r.anyOf!==undefined)return Object.keys(r).length===1&&Array.isArray(r.anyOf)&&r.anyOf.length>0&&r.anyOf.every(isExecutionRule);
  if((typeof r.path==='string')===(typeof r.command==='string'))return false;
  if(r.path!==undefined&&(typeof r.path!=='string'||!r.path||!/^[A-Za-z0-9_./-]+$/.test(r.path)||r.path.startsWith('/')||r.path.split('/').includes('..')))return false;
  if(r.command!==undefined&&(typeof r.command!=='string'||!r.command||!/^[A-Za-z0-9_.-]+$/.test(r.command)))return false;
  if(r.args!==undefined&&(!Array.isArray(r.args)||r.args.some(a=>typeof a!=='string')))return false;
  if(r.direct!==undefined&&typeof r.direct!=='boolean'||r.requireSuccess!==undefined&&typeof r.requireSuccess!=='boolean')return false;
  if(r.exitCodes!==undefined&&(!Array.isArray(r.exitCodes)||!r.exitCodes.length||r.exitCodes.some(n=>!Number.isInteger(n)||n<0||n>255)))return false;
  if(r.argPattern!==undefined){if(typeof r.argPattern!=='string')return false;try{new RegExp(r.argPattern);}catch{return false;}}
  if(r.descendant!==undefined&&(!r.descendant||typeof r.descendant.command!=='string'||!/^[A-Za-z0-9_.-]+$/.test(r.descendant.command)||r.descendant.args!==undefined&&(!Array.isArray(r.descendant.args)||r.descendant.args.some(a=>typeof a!=='string'))))return false;
  return true;
}
function matches(event:ExecutionEvent,required:RequiredExecution,events:ExecutionEvent[]):boolean {
  if(required.anyOf)return required.anyOf.some(rule=>matches(event,rule,events));
  if(required.requireSuccess!==false&&!(required.exitCodes??[0]).includes(event.exitCode as number))return false;
  if(required.args?.some(arg=>!event.argv.slice(1).includes(arg)))return false;
  const argPattern=required.argPattern&&new RegExp(required.argPattern);
  if(argPattern&&!event.argv.slice(1).some(arg=>argPattern.test(arg)))return false;
  if(required.command){
    if(event.path.startsWith('/workspace/')||posix.basename(event.path)!==required.command)return false;
    if(required.command==='make'&&event.argv.slice(1).some(a=>/^-[^-]*[nqt]/.test(a)||['--just-print','--dry-run','--recon','--question','--touch'].includes(a)))return false;
    if(required.descendant){
      const parents=new Map(events.map(e=>[e.pid,e.parentPid]));
      return events.some(child=>{
        if(child.exitCode!==0||child.path.startsWith('/workspace/')||posix.basename(child.path)!==required.descendant!.command||required.descendant!.args?.some(a=>!child.argv.slice(1).includes(a)))return false;
        let pid=child.parentPid;const visited=new Set<number>();
        while(pid!==undefined&&!visited.has(pid)){if(pid===event.pid)return true;visited.add(pid);pid=parents.get(pid);}
        return false;
      });
    }
    return true;
  }
  if(!required.path)return false;
  const target=posix.resolve('/workspace',required.path);
  if(event.path===target||event.executable===target)return true;
  if(required.direct)return false;
  // Recognize ordinary interpreter invocations, without accepting an arbitrary
  // trailing argument after `sh -c` or `python -c` as evidence of script execution.
  const executable=event.executable??event.path;
  if(executable.startsWith('/workspace/'))return false;
  const binary=posix.basename(event.path),python=/^python(?:\d+(?:\.\d+)*)?$/.test(binary);
  if(!python&&!/^(?:sh|ash|bash|dash)$/.test(binary))return false;
  let skipArgument=false;
  for(const arg of event.argv.slice(1)){
    if(skipArgument){skipArgument=false;continue;}
    if(arg==='-'||arg==='-c'||arg==='-m'||['--version','--help','--help-env','--help-xoptions','--help-all','-V','-h'].includes(arg)||/^-[^-]*c/.test(arg)||!python&&/^-[^-]*[sn]/.test(arg))return false;
    if((python?['-W','-X','--check-hash-based-pycs']:['-o','+o','-O','--rcfile','--init-file']).includes(arg)){skipArgument=true;continue;}
    if(arg==='--')continue;
    if(arg.startsWith('-'))continue;
    return posix.resolve(event.cwd,arg)===target;
  }
  return false;
}
/** Requirements are ordered; only successful candidate descendants are eligible. */
export function checkRequiredExecutions(events:ExecutionEvent[],required:RequiredExecution[]):boolean[] {
  let at=0;
  return required.map(rule=>{const relative=events.slice(at).findIndex(e=>matches(e,rule,events));if(relative<0)return false;at+=relative+1;return true;});
}
