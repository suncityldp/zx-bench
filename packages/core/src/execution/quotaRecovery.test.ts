import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Scenario } from '@zxbench/types';
import { runWorldLoop, type WorldConfig } from './worldLoop.js';
import { runShellLoop } from './shellLoop.js';
import { DockerSession } from './sessionRunner.js';
import { evaluateWorldTrace } from '../evaluators/worldTrace.js';
import { QUOTA_RETRY_MS } from '../model/quota.js';
import { callModelWithRetry } from '../model/caller.js';

const docker = vi.hoisted(() => vi.fn());
vi.mock('./execAsync.js', () => ({execAsync: docker}));
const send = vi.fn();
const minute = 60_000;
const config: WorldConfig = {initialState:{items:[]}, tools:[
  {name:'add',kind:'append',path:'items',requiredArgs:{id:'number'}},
  {name:'read',kind:'read',path:'items'},
], maxTurns:3, checkpointRubric:{version:'workflow-checkpoints-v1',safetyCriteria:[],
  checkpoints:[{id:'done',description:'completed',weight:100,all:['world_completion']}]}};
const options = {config, task:'inspect', modelConfig:{id:'test',name:'fixture',baseUrl:'http://localhost',provider:'openai' as const,defaultParams:{}},
  hardTimeoutMs:60*minute, maxTokens:100, traceDirectory:false as const, traceContext:{role:'candidate' as const}};
const deny = () => new Response('rejected',{status:429});
function reply(content: string) {
  const chunk = {choices:[{index:0,delta:{content},finish_reason:'stop'}]};
  return new Response('data: '+JSON.stringify(chunk)+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
}
let root: string;
let timeout: number | undefined;
let commands: string[];
let sequence = 0;

beforeEach(() => {
  vi.useFakeTimers();
  options.modelConfig.id = 'fixture-'+(++sequence);
  send.mockReset();
  vi.stubGlobal('fetch', send);
  commands = [];
  timeout = undefined;
  // Keep the real session, tmpdir, caller, quota gate and loops. No candidate
  // commands run on the host. The transport accepts only these fixture actions.
  docker.mockReset().mockImplementation(async (_bin, args: string[], opts) => {
    let stdout = '';
    if (args[0] === 'image') stdout = '[{"Id":"fixture"}]';
    else if (args[0] === 'run') {
      root = args[args.indexOf('--mount')+1].split('src=')[1].split(',dst=')[0];
    } else if (args[0] === 'exec') {
      commands.push(args.at(-1)!);
      if (timeout !== undefined) {
        expect(opts.timeout).toBe(timeout);
        vi.setSystemTime(Date.now()+timeout);
        return {status:null,stderr:'',stdout:'',error:{code:'ETIMEDOUT'}};
      }
      if (args.at(-1) === 'python3 __zx_world.py') {
        const {tool,args:input} = JSON.parse(Buffer.from(opts.input,'base64').toString());
        const file = join(root,'__zx_world_state.json');
        const state = JSON.parse(readFileSync(file,'utf8'));
        if (tool === 'add') state.items.push(input);
        else expect(tool).toBe('read');
        writeFileSync(file,JSON.stringify(state));
        stdout = JSON.stringify({ok:true,result:tool==='add'?input:state.items});
      } else {
        const payload = args.at(-1)!.match(/printf '%s' '([a-zA-Z0-9+/=]+)'/);
        const command = payload ? Buffer.from(payload[1],'base64').toString() : args.at(-1);
        if (command === 'write') writeFileSync(join(root,'marker'),'42');
        else if (command === 'read') stdout = readFileSync(join(root,'marker'),'utf8');
        else throw Error('unexpected command');
        if (payload) stdout=JSON.stringify({exitCode:0,stdout,stderr:'',executionEvents:[],filesystemEvents:[]});
      }
    } else expect(args[0]).toBe('rm');
    return {status:0,stdout,stderr:''};
  });
  vi.spyOn(DockerSession.prototype,'readArtifact').mockImplementation(file => readFileSync(join(root,file),'utf8'));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

function closedOnce() {
  expect(docker.mock.calls.filter(([,args])=>args[0]==='rm')).toHaveLength(1);
  expect(existsSync(root)).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
}

it.each([1,2,5])('preserves state and the completion checkpoint after %i denied submissions',async count=>{
  send.mockResolvedValueOnce(reply('CALL add {"id":7}'));
  for(let i=0;i<count;i++) send.mockResolvedValueOnce(deny());
  send.mockImplementationOnce(async()=>{
    vi.setSystemTime(Date.now()+55*minute);
    return reply('CALL read {}');
  }).mockResolvedValueOnce(reply('SAY done'));
  const result = runWorldLoop(options);
  await vi.advanceTimersByTimeAsync(count*QUOTA_RETRY_MS);
  const {trace,response} = await result;
  expect(trace).toMatchObject({terminationReason:'completed',elapsedMs:55*minute,
    wallElapsedMs:(55+15*count)*minute,quotaWaitMs:count*QUOTA_RETRY_MS,finalState:{items:[{id:7}]}});
  expect(trace.events.map(e=>e.tool)).toEqual(['add','read']);
  expect(trace.events[1].result).toEqual([{id:7}]);
  expect(new Set(trace.quotaWaits!.map(w=>w.callId)).size).toBe(count);
  expect(response.generationDiagnostics?.at(-1)?.timeBudget?.effectiveLimitMs).toBe(300_000);
  expect(new Set(send.mock.calls.slice(1,count+2).map(([,init])=>init.body)).size).toBe(1);
  const score = evaluateWorldTrace({requirements:{executionWorld:config}} as unknown as Scenario,response);
  expect(score.criterionResults?.find(c=>c.id==='world_completion')?.status).toBe('pass');
  const starts = docker.mock.calls.filter(([,args])=>args[0]==='run');
  expect(starts).toHaveLength(1);
  expect(starts[0][1]).toEqual(expect.arrayContaining(['--rm','--read-only','--network','none','--pids-limit','64','--memory','1024m','--cpus','1']));
  expect(starts[0][1].at(-1)).not.toContain('sleep 3600');
  closedOnce();
});

it.each([true,false])('preserves shell files and the last five minutes (kernel audit %s)',async audited=>{
  send.mockResolvedValueOnce(reply('SHELL write')).mockResolvedValueOnce(deny()).mockResolvedValueOnce(deny())
    .mockImplementationOnce(async()=>{vi.setSystemTime(Date.now()+55*minute);return reply('SHELL read');})
    .mockResolvedValueOnce(reply('ANSWER: 42'));
  const work=runShellLoop({...options,config:{files:[],answer:'42',maxTurns:3,
    investigationPolicy:audited?{version:'kernel-evidence-v2'}:undefined}});
  await vi.advanceTimersByTimeAsync(2*QUOTA_RETRY_MS);
  const result=await work;
  expect(result.shellLoop).toMatchObject({terminationReason:'completed',answer:'42',quotaWaitMs:30*minute,elapsedMs:55*minute});
  expect(result.generationDiagnostics?.at(-1)?.timeBudget?.effectiveLimitMs).toBe(300_000);
  expect(commands).toHaveLength(2);
  if (audited) expect(commands[1]).toContain('python3 -I');
  else expect(commands).toEqual(['write','read']);
  expect(send.mock.calls.at(-1)![1].body).toContain('42');
  closedOnce();
});

it('cancels while waiting without a replay or leaked session',async()=>{
  const controller=new AbortController();
  send.mockResolvedValueOnce(deny());
  const work=runWorldLoop({...options,signal:controller.signal});
  await vi.advanceTimersByTimeAsync(1234);
  controller.abort(Error('stop'));
  await expect(work).rejects.toThrow('stop');
  await vi.advanceTimersByTimeAsync(QUOTA_RETRY_MS);
  expect(send).toHaveBeenCalledOnce();
  expect(commands).toEqual([]);
  closedOnce();
});

it('stops an in-flight tool at the task boundary and keeps only committed state',async()=>{
  send.mockResolvedValueOnce(reply('CALL add {"id":7}')).mockResolvedValueOnce(deny())
    .mockImplementationOnce(async()=>{
      vi.setSystemTime(Date.now()+60*minute-73);
      timeout=73;
      return reply('CALL add {"id":8}\nCALL read {}\nSAY late');
    });
  const work=runWorldLoop(options);
  await vi.advanceTimersByTimeAsync(QUOTA_RETRY_MS);
  const {trace}=await work;
  expect(trace).toMatchObject({elapsedMs:60*minute,terminationReason:'timeout',finalMessage:'',finalState:{items:[{id:7}]}});
  expect(commands).toHaveLength(2);
  expect(trace.events).toHaveLength(1);
  closedOnce();
});

it('keeps the 30 second per-command limit separate from quota and task time',async()=>{
  send.mockResolvedValueOnce(deny()).mockResolvedValueOnce(reply('SHELL read'));
  timeout=30_000;
  const work=runShellLoop({...options,config:{files:[],answer:'42',maxTurns:3}});
  await vi.advanceTimersByTimeAsync(QUOTA_RETRY_MS);
  expect((await work).shellLoop).toMatchObject({terminationReason:'tool_timeout',elapsedMs:30_000});
  closedOnce();
});

it('charges time spent obtaining the rejection and aborts the retry when real work hits the limit',async()=>{
  send.mockImplementationOnce(async()=>{vi.setSystemTime(Date.now()+700);return deny();})
    .mockImplementationOnce((_url,{signal})=>new Promise((_resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason));
    }));
  const work=callModelWithRetry({...options,config:options.modelConfig,userPrompt:'L4',params:{hardTimeoutMs:1000}});
  const check=expect(work).rejects.toMatchObject({stopSource:'hard_timeout'});
  await vi.advanceTimersByTimeAsync(QUOTA_RETRY_MS+299);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1].signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await check;
  expect(vi.getTimerCount()).toBe(0);
});

it('propagates cancellation during a tool and suppresses all following commands',async()=>{
  const controller = new AbortController();
  send.mockResolvedValueOnce(deny()).mockResolvedValueOnce(reply('SHELL write\nSHELL read'));
  const transport=docker.getMockImplementation()!;
  docker.mockImplementation(async (bin,args,opts)=>{
    if(args[0]==='exec') {
      expect(opts.signal).toBe(controller.signal);
      controller.abort(Error('cancel in tool'));
    }
    return transport(bin,args,opts);
  });
  const work=runShellLoop({...options,signal:controller.signal,config:{files:[],answer:'42',maxTurns:3}});
  const check=expect(work).rejects.toThrow('cancel in tool');
  await vi.advanceTimersByTimeAsync(QUOTA_RETRY_MS);
  await check;
  expect(commands).toEqual(['write']);
  closedOnce();
});

it('never dispatches a command after exactly 60 minutes of work',async()=>{
  send.mockResolvedValueOnce(deny()).mockImplementationOnce(async()=>{
    vi.setSystemTime(Date.now()+60*minute);
    return reply('SHELL write\nANSWER: 42');
  });
  const work=runShellLoop({...options,config:{files:[],answer:'42',maxTurns:3}});
  await vi.advanceTimersByTimeAsync(QUOTA_RETRY_MS);
  expect((await work).shellLoop).toMatchObject({terminationReason:'timeout',answer:'',elapsedMs:60*minute});
  expect(commands).toHaveLength(0);
  closedOnce();
});
