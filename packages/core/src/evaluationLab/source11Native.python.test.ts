import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EvalRunConfig } from '@zxbench/types';
import type { OrchestrateOptions } from '../orchestrator.js';
import { runSource11Native, selectQualifiedNativePack } from './source11Native.js';

const { spawn, probe, candidate } = vi.hoisted(() => ({ spawn:vi.fn(), probe:vi.fn(), candidate:vi.fn() }));
vi.mock('node:child_process', async original => ({...await original<object>(), spawn, spawnSync:probe}));
vi.mock('../model/caller.js', async original => ({...await original<object>(), callModel:candidate}));

const syntheticAnswer='{"submitted":true}\n';
const resolvedPython=path.resolve('mock-python3');
const missing=()=>({status:null,error:Object.assign(new Error('missing'),{code:'ENOENT'}),stdout:'',stderr:''});
const version=()=>({status:0,stdout:JSON.stringify({executable:resolvedPython,version:[3,12,3]}),stderr:''});
const sourceId='NEXT-O803-SA-CN-024';
const config={
 scenarioIds:[sourceId],evaluationMode:'development',runsPerQuestion:1,judgeEnabled:false,
 semanticFinalReviewEnabled:false,toolProtocol:'native',protocolCorrectionRetries:0,reasoningPolicy:'preserve',
 constraints:{hardTimeLimitMs:2400000,maxReasoningTokens:200000},
} as EvalRunConfig;

function ref(file:string) {
 return {path:file,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
}

function stubNativeWorkerAndGrader() {
 candidate.mockReset().mockResolvedValue({content:'candidate finished',finishReason:'stop',usage:{inputTokens:2,outputTokens:3,totalTokens:5}});
 spawn.mockReset().mockImplementation((command:string,args:string[])=>{
  if(!args[0].endsWith('qualified-native-worker.mjs')){
   expect(command).toBe(resolvedPython);
   const child=new EventEmitter();
   queueMicrotask(()=>{
    fs.writeFileSync(args.at(-1)!,JSON.stringify({state:'normal_scored',score:75}));
    child.emit('close',0,null);
   });
   return child;
  }
  const out=args[2],child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
  child.stdin.setEncoding('utf8').on('data',(line:string)=>{
   const packet=JSON.parse(line), request=JSON.parse(fs.readFileSync(packet.request.path,'utf8'));
   const replyFile=path.join(out,'reply-'+packet.id+'.json');
   let value=null;
   if(request.action==='capture'){
    const file=path.join(out,'fixture-delivery.json');
    fs.writeFileSync(file,syntheticAnswer);
    value={available:true,parseSucceeded:true,protectedInput:true,capture:{artifact:ref(file)}};
   }
   fs.writeFileSync(replyFile,JSON.stringify(value));
   child.stdout.write(JSON.stringify({id:packet.id,ok:true,result:ref(replyFile)})+'\n');
   if(request.action==='close')queueMicrotask(()=>child.emit('close',0,null));
  });
  queueMicrotask(()=>child.stdout.write('{"ready":true}\n'));
  return child;
 });
}
afterEach(()=>vi.unstubAllEnvs());

describe('qualified native artifact and Python availability', ()=>{
 it('selects qualified physical-tree replay for a fresh serializer project without replacing the old registry',async()=>{
  vi.stubEnv('ZXBENCH_LOCAL_BENCHMARK_ROOT',undefined);
  const pack=await selectQualifiedNativePack({...config,scenarioIds:['NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001']});
  expect((pack!.scenarios[0].requirements as any).nativeSource.binding.path).toBe('data/execution/native-artifacts-v2.json');
  expect(pack!.scenarios[0].scenarioVersion).toContain('+physical-tree-v2');
 });
 it('selects the current reviewed program registry for a fresh development selection',async()=>{
  vi.stubEnv('ZXBENCH_LOCAL_BENCHMARK_ROOT',undefined);
  const pack=await selectQualifiedNativePack({...config,scenarioIds:['NEXT-PR-AGENT-031']});
  const s=pack!.scenarios[0];
  expect((s.requirements as any).nativeSource.binding.path).toBe('data/execution/program-native-artifacts-v5.json');
  expect(s.scenarioVersion).toBe('2.2.0-program-contract-v5+fold-tool-log-v1+program-deadline-only-v1');
  expect(s.goldSource).toBe('data/execution/program-engineering/qualification-v4/NEXT-PR-AGENT-031.json');
 });
 it.each(['neither alias','invalid explicit','python3 only'] as const)('preserves physical delivery and finalizes when %s',async mode=>{
  stubNativeWorkerAndGrader();
  const explicit=path.resolve('fixture-missing-python');
  vi.stubEnv('ZXBENCH_PYTHON',mode==='invalid explicit'?explicit:undefined);
  vi.stubEnv('ZXBENCH_LOCAL_BENCHMARK_ROOT',undefined);
  probe.mockReset().mockImplementation((cmd:string)=>mode==='python3 only'&&cmd==='python3'?version():missing());
  const pack=await selectQualifiedNativePack(config);
  expect(pack?.scenarios[0].id).toBe(sourceId);
  const result=await runSource11Native({
   scenario:pack!.scenarios[0],evalConfig:config,
   modelConfig:{id:'fixture',name:'fixture',baseUrl:'https://example.invalid',apiKey:null},
   modelParams:{},constraints:config.constraints,
  } as OrchestrateOptions);
  const detail=result.outputMetadata.nativeSource as any;
  expect(result.modelOutput).toBe(syntheticAnswer);
  expect(detail.artifact.sha256).toBe(ref(detail.artifact.path).sha256);
  expect(JSON.parse(fs.readFileSync(path.join(detail.outputDirectory,'closed.json'),'utf8')).captured).toBe(true);
  expect(result.outputMetadata.executionWorldTrace).toMatchObject({physicalDeliveryAvailable:true,workerTerminal:true});
  expect(probe.mock.calls.map(c=>c[0])).toEqual(mode==='invalid explicit'?[explicit]:['python','python3']);
  if(mode==='python3 only'){
   expect(result).toMatchObject({totalScore:75,scoreHistory:[75],environmentError:false});
   expect(spawn).toHaveBeenCalledTimes(2);
  }else{
   expect(result).toMatchObject({scoreHistory:[],environmentError:true});
   expect(result.evidence).toContain('GRADING_UNAVAILABLE: PYTHON_RUNTIME_UNAVAILABLE');
   expect(spawn).toHaveBeenCalledTimes(1);
  }
 });
});


describe('saved physical delivery replay',()=>{
 it('regrades the verified saved artifact without a worker or candidate call',async()=>{
  stubNativeWorkerAndGrader();
  vi.stubEnv('ZXBENCH_PYTHON',undefined);
  vi.stubEnv('ZXBENCH_LOCAL_BENCHMARK_ROOT',undefined);
  probe.mockReset().mockImplementation((cmd:string)=>cmd==='python3'?version():missing());
  const pack=await selectQualifiedNativePack(config);
  const options={scenario:pack!.scenarios[0],evalConfig:config,modelConfig:{id:'fixture',name:'fixture',baseUrl:'https://example.invalid',apiKey:null},modelParams:{}} as OrchestrateOptions;
  const first=await runSource11Native(options);
  candidate.mockClear();spawn.mockClear();
  const detail=first.outputMetadata.nativeSource as any;
  const savedBytes=fs.readFileSync(detail.artifact.path);
  const solver=path.join(detail.outputDirectory,'physical-solution.json');
  fs.writeFileSync(solver,'{"files":{"solver.py":"cHJpbnQoMSk="}}');
  detail.artifactCapture.capture.original=ref(solver);
  const replay=await runSource11Native({...options,savedCandidate:{response:{content:first.modelOutput,finishReason:'stop',usage:{inputTokens:0,outputTokens:0,totalTokens:0},latencyMs:0},metadata:first.outputMetadata}});
  expect(replay.totalScore).toBe(75);
  expect(candidate).not.toHaveBeenCalled();
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(replay.outputMetadata.executionWorldTrace).toMatchObject({replayed:true,newModelCalls:0});
  expect(fs.readFileSync(detail.artifact.path)).toEqual(savedBytes);
  const copied=(replay.outputMetadata.nativeSource as any).artifactCapture.capture.original;
  expect(path.dirname(copied.path)).toBe((replay.outputMetadata.nativeSource as any).outputDirectory);
  expect(fs.readFileSync(copied.path)).toEqual(fs.readFileSync(solver));
  expect(copied.sha256).toBe(ref(solver).sha256);
  const changedCompanion=structuredClone(first.outputMetadata) as any;
  changedCompanion.nativeSource.artifactCapture.capture.original.sha256='0'.repeat(64);
  await expect(runSource11Native({...options,savedCandidate:{response:{content:first.modelOutput,finishReason:'stop',usage:{inputTokens:0,outputTokens:0,totalTokens:0},latencyMs:0},metadata:changedCompanion}})).rejects.toThrow('SAVED_PHYSICAL_COMPANION_CHANGED');
  const tampered=structuredClone(first.outputMetadata) as any;
  tampered.nativeSource.artifactCapture.capture.artifact.sha256='0'.repeat(64);
  await expect(runSource11Native({...options,savedCandidate:{response:{content:first.modelOutput,finishReason:'stop',usage:{inputTokens:0,outputTokens:0,totalTokens:0},latencyMs:0},metadata:tampered}})).rejects.toThrow('SAVED_PHYSICAL_DELIVERY_CHANGED');
 });
});

it.each(['NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001',
 'ZX-SO-ROLLING-SERVICE-WALL-010','ZX-SO-INTERCHANGE-LOAD-BOARD-013'])(
 'uses one live allowance for the prompt, schema and worker of %s',async id=>{
  spawn.mockClear();
  const bank=JSON.parse(fs.readFileSync('data/scenarios/benchmark.json','utf8'));
  const scenario=bank.find((s:{id:string})=>s.id===id);
  const archived=JSON.stringify(scenario);
  stubNativeWorkerAndGrader();
  const controller=new AbortController();
  candidate.mockImplementationOnce(async()=>{
   controller.abort(new Error('stop before grading'));
   throw controller.signal.reason;
  });
  const evalConfig={...config,scenarioIds:[id],constraints:{hardTimeLimitMs:3600000}};
  await expect(runSource11Native({
    scenario,evalConfig,signal:controller.signal,modelParams:{},
    modelConfig:{id:'test',name:'fixture',baseUrl:'https://example.invalid',apiKey:null},
  } as OrchestrateOptions)).rejects.toThrow('stop before grading');
  const request=candidate.mock.calls[0][0];
  expect(request.userPrompt).toBe(request.messages[0].content);
  expect(request.tools[0].function.description).toContain('60 effective minutes');
  if(id.startsWith('ZX-SO-')){
   const prompt=JSON.parse(request.userPrompt);
   expect([prompt.task.delivery.minutes,prompt.delivery.minutes]).toEqual([60,60]);
  }else{
   expect(request.userPrompt).toContain('60 effective minutes');
   expect(request.systemPrompt).toContain('60 effective minutes');
  }
  expect(spawn.mock.calls[0][1].at(-1)).toBe('3600000');
  expect(JSON.stringify(scenario)).toBe(archived);
 });
