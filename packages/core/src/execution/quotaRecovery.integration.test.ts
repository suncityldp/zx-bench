import {afterEach,expect,it,vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import {DockerSession} from './sessionRunner.js';
import {TaskBudget,TaskDeadlineError} from '../model/timeBudget.js';
import {runWorldLoop} from './worldLoop.js';

import {QUOTA_RETRY_MS} from '../model/quota.js';

const dockerTest=it.skipIf(process.env.ZXBENCH_CONTAINER_TESTS!=='1');
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});

function limitedModel(first:string,second:string,twice:boolean){
  vi.useFakeTimers({toFake:['Date']});
  // Keep child-process timeouts real. Advance only the verified 429 cooldown.
  const timer=setTimeout;
  vi.stubGlobal('setTimeout',(fn:()=>void,ms:number,...args:unknown[])=>{
    if(ms!==QUOTA_RETRY_MS)return timer(fn,ms,...args);
    return timer(()=>{vi.setSystemTime(Date.now()+ms);fn();},0);
  });
  const reply=(content:string)=>new Response('data: '+JSON.stringify({
    choices:[{index:0,delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',
    {headers:{'content-type':'text/event-stream'}});
  const send=vi.fn().mockResolvedValueOnce(reply(first))
    .mockResolvedValueOnce(new Response('limited',{status:429}));
  if(twice)send.mockResolvedValueOnce(new Response('limited',{status:429}));
  send.mockImplementationOnce(async()=>{vi.setSystemTime(Date.now()+3_300_000);return reply(second);})
    .mockResolvedValueOnce(reply('SAY done'));
  vi.stubGlobal('fetch',send);
  return send;
}

dockerTest('retains a real tmpfs and Python state after two virtual cooldowns',async()=>{
  const send=limitedModel('CALL add {"id":1}','CALL read {}',true);
  const {trace,response}=await runWorldLoop({task:'test',traceDirectory:false,traceContext:{role:'candidate'},modelConfig:{id:'test',name:'test',provider:'openai',baseUrl:'http://unused',defaultParams:{}},
    config:{initialState:{items:[]},maxTurns:3,tools:[
      {name:'add',kind:'append',path:'items',requiredArgs:{id:'number'}},
      {name:'read',kind:'read',path:'items',requirePriorCall:{tool:'add'}},
    ]},hardTimeoutMs:3_600_000,maxTokens:100});
  expect(trace.finalState).toEqual({items:[{id:1}]});
  expect(trace.events[1].result).toEqual([{id:1}]);
  expect(trace.terminationReason).toBe('completed');
  expect(trace).toMatchObject({elapsedMs:3_300_000,wallElapsedMs:5_100_000,quotaWaitMs:1_800_000});
  expect(new Set(trace.quotaWaits!.map(w=>w.callId)).size).toBe(2);
  expect(new Set(send.mock.calls.slice(1,4).map(c=>c[1].body)).size).toBe(1);
  expect(response.generationDiagnostics?.at(-1)?.timeBudget?.effectiveLimitMs).toBe(300_000);
},90_000);

dockerTest('retains retail state and executes exactly one more action after a single 429',async()=>{
  // The retail container mounts the compiled sibling retailRuntime.js.
  const {runAgentLoop}=await import('../../dist/agentLoop/loop.js');
  limitedModel('CALL send_message {"userId":"user","text":"before"}',
    'CALL send_message {"userId":"user","text":"after"}',false);
  const {trace}=await runAgentLoop({
    task:'fixture',traceDirectory:false,traceContext:{role:'candidate'},modelConfig:{id:'retail',name:'retail',provider:'openai',baseUrl:'http://unused',defaultParams:{}},
    maxTokens:100,hardTimeoutMs:3_600_000,
    config:{backend:'docker',maxTurns:3,userScript:[],state:{
      now:'2026-10-06',users:[{id:'user',name:'test',email:'test@example.org'}],products:[],orders:[],
      refunds:[],exchanges:[],messages:[],escalations:[],addressChanges:[],cancellations:[]}},
  });
  expect(trace.turnErrors).toEqual([]);
  expect(trace).toMatchObject({terminationReason:'completed',elapsedMs:3_300_000,wallElapsedMs:4_200_000,quotaWaitMs:900_000});
  expect(trace.state.messages.map(m=>m.text)).toEqual(['before','after']);
},90_000);

dockerTest.each(['deadline','cancel','command'])('removes the session after a real %s interruption',async mode=>{
  const session=await DockerSession.create({image:'python:3.12-alpine',stateFile:'state',files:[{path:'state',content:'before'}]});
  const controller=new AbortController();
  const budget=new TaskBudget(mode==='deadline'?8_000:3_600_000,controller.signal);
  const timer=mode==='cancel'?setTimeout(()=>controller.abort(new Error('user cancelled')),3_000):undefined;
  try {
    const pending=session.exec('sleep 60',budget);
    if(mode==='deadline'){
      await expect(pending).rejects.toBeInstanceOf(TaskDeadlineError);
      expect(session.snapshot()).toBe('before');
    }else if(mode==='cancel'){
      await expect(pending).rejects.toThrow('user cancelled');
    }else{
      const r=await pending;
      expect(r.timedOut).toBe(true);
      expect(r.durationMs).toBeGreaterThanOrEqual(29_900);
      expect(budget.remaining()).toBeGreaterThan(0);
    }
  } finally {clearTimeout(timer);await session.close();}
  expect(execFileSync('docker',['ps','-aq','--filter','name='+session.containerName],{encoding:'utf8'}).trim()).toBe('');
},90_000);
