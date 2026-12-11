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
