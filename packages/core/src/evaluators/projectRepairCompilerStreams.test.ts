import {beforeEach,describe,expect,it,vi} from 'vitest';
import {projectRepairEvaluator} from './projectRepair.js';
import {runInContainer} from '../execution/index.js';
vi.mock('../execution/index.js',()=>({runInContainer:vi.fn(),isDockerAvailable:vi.fn(async()=>true),stripMavenEntrypointNoise:(s:string)=>s}));
const result=(exitCode:number,stdout:string,stderr='',timedOut=false)=>({exitCode,stdout,stderr,timedOut});
const scenario={id:'compiler-stream-regression',language:'csharp',dimension:'program',grader:'project_repair',requirements:{files:[{path:'Program.cs',content:'old'}],hiddenTests:[{description:'first',script:'dotnet test first'},{description:'second',script:'dotnet test second'}],executionPolicy:{network:'required',dependencyPreflight:{command:'dotnet restore'},coldStartTimeoutIsEnvironmentError:true}},scoring:{weights:{test_pass:1}}} as any;
const answer='### file: Program.cs\n```csharp\ninvalid implementation\n```';
describe('compiler diagnostics across stdout and stderr',()=>{
 beforeEach(()=>vi.mocked(runInContainer).mockReset());
 it.each(['stdout','stderr'])('keeps decisive compiler failure in %s instead of launching a later cold restore',(stream)=>{
  vi.mocked(runInContainer).mockResolvedValueOnce(result(0,'Restored original project.') as any).mockResolvedValueOnce(result(1,stream==='stdout'?'/workspace/Program.cs(2): error CS0246: MissingType':'',stream==='stderr'?'/workspace/Program.cs(2): error CS0246: MissingType':'') as any);
  return projectRepairEvaluator.evaluate(scenario,answer,{} as any).then(r=>{expect(runInContainer).toHaveBeenCalledTimes(2);expect(r.environmentError).toBe(false);expect(r.axisScores?.test_pass).toBe(0);expect(r.evidence).toContain('COMPILATION_FAILED: verified compiler failure; remaining tests skipped');});
 });
 it('does not let a recovered package warning hide a terminal C# compiler failure',async()=>{
  vi.mocked(runInContainer).mockResolvedValueOnce(result(0,'Restored original project.') as any).mockResolvedValueOnce(result(1,"Failed to download package from https://api.nuget.org/test.\nThe download timed out because no data was received for 60000ms.\nRestored project.\nProgram.cs(1): error CS0115: no suitable method found to override") as any);
  const r=await projectRepairEvaluator.evaluate(scenario,answer,{} as any);expect(r.environmentError).toBe(false);expect(r.axisEvidence?.test_pass).toBe('verified');expect(runInContainer).toHaveBeenCalledTimes(2);
 });
 it('still isolates a real dependency restore timeout without compiler evidence',async()=>{
  vi.mocked(runInContainer).mockResolvedValueOnce(result(0,'Restored original project.') as any).mockResolvedValueOnce(result(124,'Determining projects to restore...','',true) as any);
  const r=await projectRepairEvaluator.evaluate(scenario,answer,{} as any);expect(r.environmentError).toBe(true);expect(r.axisEvidence?.test_pass).toBe('unmeasured');
 });
 it('keeps an observed hidden-test assertion as a model failure when the runner later times out',async()=>{
  vi.mocked(runInContainer)
    .mockResolvedValueOnce(result(0,'Dependencies ready.') as any)
    .mockResolvedValueOnce(result(124,'TAP version 13\nnot ok 1 - backpressure flush\nAssertionError: expected 500 rows','',true) as any)
    .mockResolvedValueOnce(result(0,'TAP version 13\nok 1 - close is idempotent') as any);
  const r=await projectRepairEvaluator.evaluate(scenario,answer,{} as any);
  expect(runInContainer).toHaveBeenCalledTimes(3);
  expect(r.environmentError).toBe(false);
  expect(r.axisScores?.test_pass).toBe(50);
  expect(r.axisEvidence?.test_pass).toBe('verified');
 });
});
