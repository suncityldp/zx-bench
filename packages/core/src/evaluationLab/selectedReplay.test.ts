import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {hashScenarioShort} from '../contracts/canonicalize.js';
import {describe,it,expect,vi,afterEach} from 'vitest';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {runQualifiedJson,selectQualifiedJsonPack} from './selectedJson.js';
import type {OrchestrateOptions} from '../orchestrator.js';
import type {EvalRunConfig} from '@zxbench/types';
const {candidate,spawn,probe}=vi.hoisted(()=>({candidate:vi.fn(),spawn:vi.fn(),probe:vi.fn()}));
vi.mock('../model/caller.js',async original=>({...await original<object>(),callModel:candidate}));
vi.mock('node:child_process',async original=>({...await original<object>(),spawn,spawnSync:probe}));
afterEach(()=>vi.unstubAllEnvs());
it.each([
 ['v20.20.2','SOC3-A-POLICY',true],
 ['v20.20.1','SOC3-A-POLICY',false],
 ['v20.20.2','other-source',false],
] as const)('checks the pinned Node runtime and source for %s %s',async(runtime,sourceId,accepted)=>{
 vi.stubEnv('ZXBENCH_LOCAL_BENCHMARK_ROOT',undefined);
 vi.stubEnv('ZXBENCH_PYTHON','python');
 probe.mockReturnValue({status:0,stdout:JSON.stringify({executable:path.resolve('python'),version:[3,12,3]})});
 spawn.mockImplementation((_cmd:string,args:string[])=>{
  const child=new EventEmitter();queueMicrotask(()=>{
   fs.writeFileSync(args.at(-1)!,JSON.stringify({state:'normal_scored',businessScore:60,businessObserved:true,businessFull:false,
    runtimeOutput:{runtime},sourceId,sourceVersion:'6.0.0-coerced-account-snapshot'}));
   child.emit('close',0,null);
  });return child;
 });
 const config={scenarioIds:['NEXT-O803-SOC3-A-POLICY'],evaluationMode:'development',runsPerQuestion:1,judgeEnabled:false,
  semanticFinalReviewEnabled:false,toolProtocol:'native',protocolCorrectionRetries:0,reasoningPolicy:'preserve',constraints:{hardTimeLimitMs:2400000}} as EvalRunConfig;
 const scenario=selectQualifiedJsonPack(config)!.scenarios[0];
 const result=await runQualifiedJson({scenario,modelConfig:{id:'fixture',name:'fixture'},modelParams:{},evalConfig:config,
  savedCandidate:{response:{content:'{}',finishReason:'stop',usage:{inputTokens:0,outputTokens:0,totalTokens:0},latencyMs:0},
  metadata:{finishReason:'stop',truncated:false}}} as OrchestrateOptions);
 expect(result.axisCoverage).toBe(accepted?1:0);
 expect(result.humanReviewRequired).toBe(!accepted);
 if(accepted)expect(result.totalScore).toBe(60);
});
it('replays saved selected JSON through its frozen grader without generation',async()=>{
 vi.stubEnv('ZXBENCH_LOCAL_BENCHMARK_ROOT',undefined);
 vi.stubEnv('ZXBENCH_PYTHON','python');
 probe.mockReturnValue({status:0,stdout:JSON.stringify({executable:path.resolve('python'),version:[3,12,3]})});
 spawn.mockImplementation((_cmd:string,args:string[])=>{
  const child=new EventEmitter();queueMicrotask(()=>{
   const index=args.indexOf('--output');
   const output=index>=0?args[index+1]:args.at(-1)!;
   fs.writeFileSync(output,JSON.stringify({state:'normal_scored',score:75,parseSucceeded:true}));child.emit('close',0,null);
  });return child;
 });
 const id='NEXT-O803-DE-CN-010';
 const config={scenarioIds:[id],evaluationMode:'development',runsPerQuestion:1,judgeEnabled:false,semanticFinalReviewEnabled:false,toolProtocol:'native',protocolCorrectionRetries:0,reasoningPolicy:'preserve',constraints:{hardTimeLimitMs:2400000}} as EvalRunConfig;
 const pack=selectQualifiedJsonPack(config)!;
 const result=await runQualifiedJson({scenario:pack.scenarios[0],modelConfig:{id:'fixture',name:'fixture'},modelParams:{},evalConfig:config,savedCandidate:{response:{content:'{"requests":[]}',finishReason:'stop',usage:{inputTokens:0,outputTokens:0,totalTokens:0},latencyMs:0},metadata:{finishReason:'stop',truncated:false}}} as OrchestrateOptions);
 expect(candidate).not.toHaveBeenCalled();expect(result.totalScore).toBe(75);
 expect(result.outputMetadata.executionWorldTrace).toMatchObject({replayed:true,attemptedModelCalls:0});
});

it.each(['stop','length'] as const)('distinguishes a complete invalid roster delivery from an incomplete %s response',async finishReason=>{
 vi.stubEnv('ZXBENCH_LOCAL_BENCHMARK_ROOT',undefined);
 vi.stubEnv('ZXBENCH_PYTHON','python');
 probe.mockReturnValue({status:0,stdout:JSON.stringify({executable:path.resolve('python'),version:[3,12,3]})});
 spawn.mockImplementation((_cmd:string,args:string[])=>{
  const child=new EventEmitter();queueMicrotask(()=>{
   fs.writeFileSync(args.at(-1)!,JSON.stringify({state:'unresolved_roster_exports',parseSucceeded:false,businessObserved:false,score:null}));
   child.emit('close',0,null);
  });return child;
 });
 const id='NEXT-O803-GC-068';
 const config={scenarioIds:[id],evaluationMode:'development',runsPerQuestion:1,judgeEnabled:false,semanticFinalReviewEnabled:false,toolProtocol:'native',protocolCorrectionRetries:0,reasoningPolicy:'preserve',constraints:{hardTimeLimitMs:2400000}} as EvalRunConfig;
 const scenario=selectQualifiedJsonPack(config)!.scenarios[0];
 const result=await runQualifiedJson({scenario,modelConfig:{id:'fixture',name:'fixture'},modelParams:{},evalConfig:config,
  savedCandidate:{response:{content:'无法给出名册 JSON。',finishReason,usage:{inputTokens:0,outputTokens:0,totalTokens:0},latencyMs:0},metadata:{finishReason,truncated:finishReason==='length'}}} as OrchestrateOptions);
 expect(result.totalScore).toBe(0);expect(result.formatParseSuccess).toBe(false);
 expect(result.axisCoverage).toBe(finishReason==='stop'?1:0);
 expect(result.humanReviewRequired).toBe(finishReason!=='stop');
 expect(result.evidence?.some(e=>e.startsWith('MODEL_DELIVERY_FAILURE:'))).toBe(finishReason==='stop');
});

it('does not substitute a default child absent from the frozen composition',async()=>{
 vi.stubEnv('ZXBENCH_LOCAL_BENCHMARK_ROOT',undefined);
 const root=fileURLToPath(new URL('../../../../',import.meta.url));
 const id='NEXT-HR-CITATION-CLAIM-001';
 const scenario=JSON.parse(fs.readFileSync(path.join(root,'data/scenarios/benchmark.json'),'utf8')).find((x:{id:string})=>x.id===id);
 const ref=scenario.requirements.selectedStructured.binding;
 const parent=JSON.parse(fs.readFileSync(path.join(root,ref.path),'utf8')).sources.find((x:{sourceId:string})=>x.sourceId===id);
 const bytes=JSON.stringify({sources:[parent]});
 const dir=fs.mkdtempSync(path.join(root,'test-composition-'));
 const file=path.join(dir,'registry.json');
 try{
  fs.writeFileSync(file,bytes);
  ref.path=path.relative(root,file).replaceAll(path.sep,'/');
  ref.sha256=createHash('sha256').update(bytes).digest('hex');
  scenario.scenarioHash=hashScenarioShort(scenario);
  await expect(runQualifiedJson({scenario,evalConfig:{}} as OrchestrateOptions))
   .rejects.toThrow('SELECTED_JSON_SOURCE_NOT_IN_FROZEN_BINDING: '+parent.independentParts[0]);
 }finally{
  fs.unlinkSync(file);
  fs.rmdirSync(dir);
 }
});
