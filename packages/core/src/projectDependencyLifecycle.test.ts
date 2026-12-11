import {beforeEach,expect,it,vi} from 'vitest';
import {existsSync} from 'node:fs';
import {orchestrateEvaluation} from './orchestrator.js';
import {registerEvaluator} from './evaluators/index.js';
import {auditedProjectRepairEvaluator} from './evaluators/projectRepair.js';
import {runInContainer,isDockerAvailable} from './execution/index.js';
import {callModelWithRetry,callModel} from './model/caller.js';
import {runTieredJudge} from './judge/index.js';
vi.mock('./execution/index.js',async original=>({...await original<object>(),runInContainer:vi.fn(),isDockerAvailable:vi.fn(async()=>true)}));
vi.mock('./model/caller.js',()=>({callModelWithRetry:vi.fn(),callModel:vi.fn()}));
vi.mock('./judge/index.js',async original=>({...await original<object>(),runTieredJudge:vi.fn()}));
const good={success:true,stdout:'passed',stderr:'',exitCode:0,timedOut:false,durationMs:1};
const response={content:'### file: a.cs\n~~~cs\nclass A{}\n~~~',finishReason:'stop',usage:{inputTokens:5,outputTokens:5},latencyMs:1};
const options=()=>({scenario:{id:'project-dependency-lifecycle',dimension:'program',grader:'project_repair',graderVersion:'1.7.0',language:'csharp',requirements:{files:[{path:'a.cs',content:'class A{}'}],publicTests:[{description:'public',script:'public-test'}],hiddenTests:[{description:'hidden',script:'hidden-test'}],executionPolicy:{network:'required',dependencyPreflight:{command:'dotnet restore'},cpuLimit:6}}},modelConfig:{id:'candidate',name:'candidate',provider:'local',baseUrl:'http://unused',defaultParams:{}},modelParams:{},evalConfig:{judgeEnabled:true},judgeOptions:{localModel:{id:'judge'}}} as any);
beforeEach(()=>{vi.clearAllMocks();registerEvaluator(auditedProjectRepairEvaluator);vi.mocked(isDockerAvailable).mockResolvedValue(true);vi.mocked(runInContainer).mockReset().mockResolvedValue(good);vi.mocked(callModelWithRetry).mockResolvedValue(response as any);});
it('retains the original preflight cache through inference and grades facts without a general Judge',async()=>{
 let cache='';vi.mocked(callModelWithRetry).mockImplementation(async()=>{cache=vi.mocked(runInContainer).mock.calls[0][0].mounts![0].src;expect(existsSync(cache)).toBe(true);return response as any;});
 vi.mocked(runInContainer).mockResolvedValueOnce(good).mockResolvedValueOnce(good).mockResolvedValueOnce({...good,exitCode:1,success:false,stdout:'assertion failed'});
 const result=await orchestrateEvaluation(options());const calls=vi.mocked(runInContainer).mock.calls.map(([x])=>x);
 expect(calls).toHaveLength(3);expect(calls.map(x=>x.mounts![0].src)).toEqual([cache,cache,cache]);expect(calls[1].cpuLimit).toBe(6);expect(existsSync(cache)).toBe(false);expect(result.totalScore).toBe(55);expect(result.environmentError).toBe(false);expect(runTieredJudge).not.toHaveBeenCalled();expect(callModel).not.toHaveBeenCalled();
});
it('releases preflight resources when inference fails before evaluation',async()=>{
 let cache='';vi.mocked(callModelWithRetry).mockImplementation(async()=>{cache=vi.mocked(runInContainer).mock.calls[0][0].mounts![0].src;throw Error('transport stopped');});
 await expect(orchestrateEvaluation(options())).rejects.toThrow('transport stopped');expect(existsSync(cache)).toBe(false);expect(runInContainer).toHaveBeenCalledTimes(1);
});
it('returns an unavailable zero instead of a renormalized delivery-only score after restore failure',async()=>{
 vi.mocked(runInContainer).mockResolvedValueOnce(good).mockResolvedValueOnce({...good,exitCode:124,timedOut:true,stdout:'Determining projects to restore...'});
 const result=await orchestrateEvaluation(options());expect(result.environmentError).toBe(true);expect(result.totalScore).toBe(0);expect(result.axisCoverage).toBe(0);expect(runTieredJudge).not.toHaveBeenCalled();
});
