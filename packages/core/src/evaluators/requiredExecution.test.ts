import{describe,it,expect}from'vitest';
import{checkRequiredExecutions,type ExecutionEvent}from'./requiredExecution.js';
const event=(path:string,argv:string[],cwd='/workspace',exitCode=0):ExecutionEvent=>({path,argv,cwd,exitCode,pid:1});
describe('actual candidate process evidence',()=>{
 it('accepts direct execution and ordinary sh/Python script arguments',()=>{
  expect(checkRequiredExecutions([event('/workspace/project/run.sh',['./run.sh'],'/workspace/project')],[{path:'project/run.sh'}])).toEqual([true]);
  expect(checkRequiredExecutions([event('/bin/sh',['sh','-e','run.sh'],'/workspace/project')],[{path:'project/run.sh'}])).toEqual([true]);
  expect(checkRequiredExecutions([event('/usr/local/bin/python3',['python3','-I','validate_config.py'])],[{path:'validate_config.py'}])).toEqual([true]);
 });
 it('rejects forged arguments, failed validators, wrong paths and missing execution',()=>{
  for(const e of [event('/bin/cat',['cat','project/run.sh']),event('/bin/sh',['sh','-c','echo forged','project/run.sh']),event('/usr/local/bin/python3',['python3','-I','validate_config.py'],'/workspace',1),event('/bin/sh',['sh','other.sh'])])
   expect(checkRequiredExecutions([e],[{path:'project/run.sh'}])).toEqual([false]);
  expect(checkRequiredExecutions([],[{path:'code/app'}])).toEqual([false]);
 });
 it('requires successful make build before the candidate runs its binary',()=>{
  const build=event('/usr/bin/make',['make','build'],'/workspace/code'),app=event('/workspace/code/app',['./app'],'/workspace/code'),rules=[{command:'make',args:['build']},{path:'code/app'}];
  expect(checkRequiredExecutions([build,app],rules)).toEqual([true,true]);
  expect(checkRequiredExecutions([app,build],rules)).toEqual([true,false]);
 });
 it('rejects stdin/syntax/help-only interpreter modes and accepts ordinary option arguments',()=>{
  for(const args of [['python3','-','validate_config.py'],['python3','--version','validate_config.py']])
   expect(checkRequiredExecutions([event('/usr/local/bin/python3',args)],[{path:'validate_config.py'}])).toEqual([false]);
  for(const args of [['sh','-s','project/run.sh'],['sh','-n','project/run.sh']])
   expect(checkRequiredExecutions([event('/bin/sh',args)],[{path:'project/run.sh'}])).toEqual([false]);
  expect(checkRequiredExecutions([event('/usr/local/bin/python3',['python3','-W','ignore','validate_config.py'])],[{path:'validate_config.py'}])).toEqual([true]);
  expect(checkRequiredExecutions([event('/bin/sh',['sh','-o','errexit','project/run.sh'])],[{path:'project/run.sh'}])).toEqual([true]);
 });
 it('requires compilation in the make descendant tree, preventing argv and MAKEFLAGS dry-runs',()=>{
  const rule=[{command:'make',args:['build'],descendant:{command:'cc',args:['-o','app','Main.c']}}];
  const make={...event('/usr/bin/make',['make','build']),pid:10},cc={...event('/usr/bin/cc',['cc','-o','app','Main.c']),pid:11,parentPid:10};
  expect(checkRequiredExecutions([make,cc],rule)).toEqual([true]);
  expect(checkRequiredExecutions([make,{...cc,parentPid:1}],rule)).toEqual([false]);
  expect(checkRequiredExecutions([{...make,argv:['make','-n','build']},cc],rule)).toEqual([false]);
 });
});
