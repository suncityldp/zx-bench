import {describe,expect,it} from 'vitest';
import {compareFileContent} from './fileComparison.js';
import {checkRequiredExecutions,type ExecutionEvent} from './requiredExecution.js';
const event=(path:string,argv:string[],exitCode:number|null=0)=>({path,argv,exitCode,cwd:'/workspace',pid:10}) as ExecutionEvent;
describe('explicit CLI output and execution contracts',()=>{
 it('accepts equivalent Unicode escaping while keeping two-space indentation and JSON value types',()=>{
  const expected='[\n  {\n    "name": "中文",\n    "id": "01"\n  }\n]';
  const equivalent='[\n  {\n    "id": "01",\n    "name": "\\u4e2d\\u6587"\n  }\n]\n';
  expect(compareFileContent(equivalent,expected,'json-two-space')).toBe(true);
  expect(compareFileContent(equivalent.replace('"01"','1'),expected,'json-two-space')).toBe(false);
  expect(compareFileContent(JSON.stringify(JSON.parse(expected)),expected,'json-two-space')).toBe(false);
  expect(compareFileContent(expected.replace(/^  /gm,'    '),expected,'json-two-space')).toBe(false);
 });
 it('accepts either actual pytest invocation, without accepting an unrelated Python command',()=>{
  const rule={anyOf:[{command:'pytest'},{command:'python3',args:['-m','pytest']}]};
  expect(checkRequiredExecutions([event('/usr/bin/python3',['python3','-m','pytest'])],[rule])).toEqual([true]);
  expect(checkRequiredExecutions([event('/usr/bin/pytest',['pytest','-q'])],[rule])).toEqual([true]);
  expect(checkRequiredExecutions([event('/usr/bin/python3',['python3','-c','print("pytest")'])],[rule])).toEqual([false]);
 });
 it('distinguishes direct shebang execution from an explicit shell interpreter',()=>{
  const viaShell=event('/bin/bash',['bash','run.sh']);
  expect(checkRequiredExecutions([viaShell],[{path:'run.sh'}])).toEqual([true]);
  expect(checkRequiredExecutions([viaShell],[{path:'run.sh',direct:true}])).toEqual([false]);
  expect(checkRequiredExecutions([event('/workspace/run.sh',['./run.sh'])],[{path:'run.sh',direct:true}])).toEqual([true]);
 });
 it('recognizes the expected real nonzero exit for pipefail diagnosis',()=>{
  expect(checkRequiredExecutions([event('/bin/bash',['bash','process.sh'],1)],[{path:'process.sh',exitCodes:[1]}])).toEqual([true]);
  expect(checkRequiredExecutions([event('/bin/bash',['bash','process.sh'],0)],[{path:'process.sh',exitCodes:[1]}])).toEqual([false]);
 });
});
