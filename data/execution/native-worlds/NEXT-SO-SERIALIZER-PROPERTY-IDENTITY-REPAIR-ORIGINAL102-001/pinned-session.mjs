import {execFile} from 'node:child_process';
import {DockerSession} from '../../../../packages/core/dist/execution/sessionRunner.js';
export async function sessionClass(){return DockerSession;}
export function execute(container,args,timeout=120000){const t=Date.now();return new Promise(resolve=>execFile('docker',['exec',container,...args],{timeout,windowsHide:true,maxBuffer:67108864,encoding:'utf8'},(e,stdout,stderr)=>resolve({exitCode:e?(typeof e.code==='number'?e.code:null):0,timedOut:!!e?.killed,outputLimitExceeded:e?.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER',stdout,stderr,durationMs:Date.now()-t})));}
