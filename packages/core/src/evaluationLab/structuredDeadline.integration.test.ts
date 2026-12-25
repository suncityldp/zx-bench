import {expect,it} from 'vitest';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createInterface} from 'node:readline';
import {once} from 'node:events';

const ids=['NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001',
 'ZX-SO-ROLLING-SERVICE-WALL-010','ZX-SO-INTERCHANGE-LOAD-BOARD-013'];
const digest=(p:string)=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');

it.skipIf(process.env.ZXBENCH_CONTAINER_TESTS!=='1').each(ids)('resumes %s at 55 effective minutes and rejects an expired RPC',async id=>{
 const out=fs.mkdtempSync(path.join(tmpdir(),'structured-clock-'));
 fs.mkdirSync(path.join(out,'rpc'));
 const project=id===ids[0],binding=project?'native-artifacts-v2':'reviewed-dashboards-v2';
 // Advance the worker's clock only, leaving the real Docker daemon and its timers alone.
 const offset=path.join(out,'offset');
 fs.writeFileSync(offset,'0');
 const clock="import fs from 'node:fs';const now=Date.now;Date.now=()=>now()+Number(fs.readFileSync("+JSON.stringify(offset)+",'utf8'));";
 const worker=spawn(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(clock),
  'scripts/qualified-native-worker.mjs','data/execution/'+binding+'.json',out,id,'3600000'],{stdio:['pipe','pipe','inherit']});
 const exit=once(worker,'close');
 const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();
 const next=async()=>JSON.parse((await lines.next()).value);
 let seq=0;
 async function rpc(request:object){
  const file=path.join(out,'rpc','request-'+(++seq)+'.json');
  fs.writeFileSync(file,JSON.stringify(request));
  worker.stdin.write(JSON.stringify({id:seq,request:{path:file,sha256:digest(file)}})+'\n');
  const packet=await next();
  if(!packet.ok)throw Error(packet.error);
  expect(digest(packet.result.path)).toBe(packet.result.sha256);
  return JSON.parse(fs.readFileSync(packet.result.path,'utf8'));
 }
 const call=(deadlineAt:number,first:boolean)=>rpc({action:'call',deadlineAt,remainingMs:300000,remainingReplies:2,
  name:project?'run_js':'save_run_solver',args:project?{code:first?"require('fs').writeFileSync('/tmp/budget-marker','kept')":"console.log(require('fs').readFileSync('/tmp/budget-marker','utf8'))"}:{
   module_source:"def solve(payload):\n    return '<svg xmlns=\"http://www.w3.org/2000/svg\"/>'",
   extra_python:first?"open('/tmp/budget-marker','w').write('kept')":"import json; assert json.load(open('/workspace/public.json'))['delivery']['minutes']==60; print(open('/tmp/budget-marker').read())"}});
 try{
  expect((await next()).ready).toBe(true);
  expect((await call(Date.now()+3600000,true)).exitCode).toBe(0);
  const elapsed=4200000;
  fs.writeFileSync(offset,String(elapsed));
  const resumed=await call(Date.now()+elapsed+300000,false);
  expect(resumed.exitCode).toBe(0);
  expect(resumed.stdout).toContain('kept');
  if(project)expect(resumed.executionBudget.trajectoryMillisecondsRemaining).toBeLessThanOrEqual(300000);
  await expect(call(Date.now()+elapsed-1,false)).rejects.toThrow('QUALIFIED_NATIVE_TRAJECTORY_TIME_LIMIT');
  const capture=await rpc({action:'capture',finalMessage:''});
  expect(capture).toMatchObject({available:true,protectedInput:true});
 }finally{
  try{if(worker.exitCode===null)await rpc({action:'close'});}
  finally{worker.stdin.end();await exit;fs.rmSync(out,{recursive:true,force:true});}
 }
},180000);
