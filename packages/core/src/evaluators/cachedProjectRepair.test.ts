import {beforeEach,expect,it,vi} from 'vitest';
import {existsSync} from 'node:fs';
import {cachedProjectRepairEvaluator,reviewedProjectRepairEvaluator,dependencyCachedProjectRepairEvaluator} from './projectRepair.js';
import {isDockerAvailable,runInContainer} from '../execution/index.js';
import type {Scenario} from '@zxbench/types';
vi.mock('../execution/index.js',async original=>({...await original<object>(),isDockerAvailable:vi.fn(),runInContainer:vi.fn()}));
const s={id:'cs',language:'csharp',requirements:{files:[{path:'a.cs',content:'class A{}'}],publicTests:[{description:'public',script:'dotnet test'}],hiddenTests:[{description:'hidden',script:'dotnet test --filter X'}]}} as unknown as Scenario;
const good={success:true,stdout:'Test run for app.dll',stderr:'',exitCode:0,timedOut:false,durationMs:1};
beforeEach(()=>{vi.mocked(isDockerAvailable).mockResolvedValue(true);vi.mocked(runInContainer).mockReset().mockResolvedValue(good);});
it('reuses Rust dependencies and target only for one candidate while honoring the explicit cold-build allowance',async()=>{
 const task={...s,language:'rust',requirements:{...s.requirements,executionPolicy:{testTimeoutMs:300000}}} as unknown as Scenario;
 await dependencyCachedProjectRepairEvaluator.evaluate(task,'',{});
 const calls=vi.mocked(runInContainer).mock.calls.map(([x])=>x),cache=calls[0].mounts![0].src;
 expect(calls[0].env?.CARGO_TARGET_DIR).toBe('/zx-rust/target');expect(calls[1].mounts![0].src).toBe(cache);expect(calls.every(x=>x.timeoutMs===300000)).toBe(true);expect(existsSync(cache)).toBe(false);
});
it('shares NuGet only between this candidate tests and removes it even after exceptions',async()=>{
 await cachedProjectRepairEvaluator.evaluate(s,'### file: a.cs\n~~~\nclass A{}\n~~~',{});
 const calls=vi.mocked(runInContainer).mock.calls.map(([x])=>x),first=calls[0].mounts![0].src;
 expect(calls).toHaveLength(2);expect(calls[1].mounts![0].src).toBe(first);expect(calls[0].env?.NUGET_PACKAGES).toBe('/zx-nuget/packages');expect(existsSync(first)).toBe(false);
 vi.mocked(runInContainer).mockRejectedValueOnce(Error('docker transport failed'));
 await expect(cachedProjectRepairEvaluator.evaluate(s,'',{})).rejects.toThrow('docker transport failed');
 const second=vi.mocked(runInContainer).mock.calls.at(-1)![0].mounts![0].src;expect(second).not.toBe(first);expect(existsSync(second)).toBe(false);
});
it('isolates a restore timeout but preserves candidate runtime timeouts and missing-package errors',async()=>{
 for(const[stdout,timedOut,environmentError]of [['Determining projects to restore...',true,true],['Test run for app.dll',true,false],['error NU1101: Unable to find package CandidateBogus',false,false]] as const){
  vi.mocked(runInContainer).mockReset().mockResolvedValue({...good,stdout,timedOut,exitCode:timedOut?124:1});
  expect((await cachedProjectRepairEvaluator.evaluate(s,'',{})).environmentError).toBe(environmentError);
 }
 vi.mocked(runInContainer).mockReset().mockResolvedValue({...good,stdout:'Determining projects to restore...',timedOut:true,exitCode:124});
 expect((await reviewedProjectRepairEvaluator.evaluate(s,'',{})).environmentError).toBe(false);
});
