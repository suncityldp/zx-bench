import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const workspace = fileURLToPath(new URL('../../../../',import.meta.url));
// The operator selects an installed interpreter; HTTP input cannot set it.
const python = ()=>process.env.ZXBENCH_OFFICE_PYTHON || (process.platform==='win32'?'python':'python3');
export class OfficeWorkflowError extends Error {
  constructor(public code:string){super(code);}
}
export class OfficeWorkflow {
  constructor(private options:{storageRoot?:string;provenance?:'operator-attested'|'offline-qa'}={}) {}
  async call(action:string,data:unknown={}):Promise<any> {
    const config=JSON.parse(await fs.readFile(path.join(workspace,'OFFICE_STORAGE.json'),'utf8'));
    const base=path.resolve(workspace,config.officeDataRoot),root=path.resolve(this.options.storageRoot??path.join(base,'managed-runs'));
    if(root===base||!root.startsWith(base+path.sep))throw new OfficeWorkflowError('OFFICE_WORKFLOW_UNAVAILABLE');
    const scratch=path.join(base,'test-scratch');await fs.mkdir(scratch,{recursive:true});
    return new Promise((resolve,reject)=>{
      const child=spawn(python(),[path.join(workspace,'scripts/office_workflow.py'),root,this.options.provenance??'operator-attested'],{
        cwd:workspace,shell:false,windowsHide:true,
        env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8',TEMP:scratch,TMP:scratch},
        stdio:['pipe','pipe','pipe'],
      });
      const chunks:Buffer[]=[];let bytes=0,settled=false;
      const finish=(error?:Error,value?:unknown)=>{
        if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(value);
      };
      const timer=setTimeout(()=>{child.kill();finish(new OfficeWorkflowError('OFFICE_WORKFLOW_TIMEOUT'));},action==='native-inspection'?150000:45000);
      child.stdout.on('data',chunk=>{
        bytes+=chunk.length;
        if(bytes>32*1024*1024){child.kill();finish(new OfficeWorkflowError('OFFICE_WORKFLOW_SIZE_LIMIT'));}
        else chunks.push(chunk);
      });
      // Child diagnostics are deliberately not returned to HTTP clients (may contain private paths).
      child.stderr.resume();child.on('error',()=>finish(new OfficeWorkflowError('OFFICE_WORKFLOW_UNAVAILABLE')));
      child.stdin.on('error',()=>finish(new OfficeWorkflowError('OFFICE_WORKFLOW_UNAVAILABLE')));
      child.on('close',code=>{
        try {
          if(code!==0)throw Error();
          const response=JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if(!response.success)throw new OfficeWorkflowError(response.error);
          finish(undefined,response.data);
        }catch(error){finish(error instanceof OfficeWorkflowError?error:new OfficeWorkflowError('OFFICE_WORKFLOW_UNAVAILABLE'));}
      });
      child.stdin.end(JSON.stringify({action,data}));
    });
  }
}
