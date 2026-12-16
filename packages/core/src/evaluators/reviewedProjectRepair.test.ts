import { beforeEach, expect, it, vi } from 'vitest';
import type { Scenario } from '@zxbench/types';
import { isDockerAvailable, runInContainer } from '../execution/index.js';
import { reviewedProjectRepairEvaluator } from './projectRepair.js';
import { buildCHarness } from '../execution/cRunner.js';
vi.mock('../execution/index.js',async original=>({...await original<object>(),isDockerAvailable:vi.fn(),runInContainer:vi.fn()}));
const scenario=()=>({id:'project-current',language:'javascript',requirements:{files:[{path:'main.js',content:'export function Queue() {}'}],hiddenTestFiles:[],hiddenTests:[{description:'behavior',script:'node hidden.js'}],publicTests:[{description:'public',script:'node public.js'}],explanationKeywords:['幂等'],functionName:'Queue'},scoring:{weights:{test_pass:.9,output_completeness:.1}}} as unknown as Scenario);
beforeEach(()=>{vi.mocked(isDockerAvailable).mockResolvedValue(true);vi.mocked(runInContainer).mockReset();vi.mocked(runInContainer).mockResolvedValue({success:true,stdout:'',stderr:'',exitCode:0,timedOut:false,durationMs:1});});
it('executes public and hidden commands and ignores prose keywords and file counts',async()=>{
 const result=await reviewedProjectRepairEvaluator.evaluate(scenario(),'### file: main.js\n```js\nexport function Queue() {}\n```\n### file: helper.js\n```js\nexport const helper=1;\n```',{});
 expect(vi.mocked(runInContainer).mock.calls.map(([x])=>x.command[2])).toEqual(['node public.js','node hidden.js']);expect(result.totalScore).toBe(100);expect(Object.keys(result.axisScores!)).toEqual(['output_completeness','test_pass']);
});
it('failed public behavior counts and candidate timeouts remain measured',async()=>{
 const s=scenario();(s.requirements as any).executionPolicy={network:'disabled',coldStartTimeoutIsEnvironmentError:true};vi.mocked(runInContainer).mockResolvedValueOnce({success:false,stdout:'',stderr:'',exitCode:137,timedOut:true,durationMs:120000});
 const result=await reviewedProjectRepairEvaluator.evaluate(s,'### file: main.js\n```js\nexport function Queue() {}\n```',{});expect(result.totalScore).toBe(55);expect(result.environmentError).toBe(false);expect(result.axisEvidence?.test_pass).toBe('verified');
});
it('rejects declared public tests that have no command',async()=>{const s=scenario();(s.requirements as any).publicTests[0].script='';await expect(reviewedProjectRepairEvaluator.evaluate(s,'',{})).rejects.toThrow('no executable command');});
it('keeps the host public test when the candidate resubmits a stale or weakened test file',async()=>{
 const s=scenario();(s.requirements as any).files.push({path:'tests/public.js',content:'assert.equal(result,42);'});
 await reviewedProjectRepairEvaluator.evaluate(s,'### file: tests/public.js\n```js\nprocess.exit(0);\n```',{});
 expect(vi.mocked(runInContainer).mock.calls[0][0].files?.find(file=>file.path==='tests/public.js')?.content).toBe('assert.equal(result,42);');
});
it('renames an optional candidate demonstration main only for an explicit new C fixture',()=>{
 const code='int main(void){return 0;}';const tc={testCode:'assert(1);'} as any;expect(buildCHarness(code,[tc],{renameCandidateMain:true})['main.c']).toContain('#define main zxbench_candidate_example_main\n'+code+'\n#undef main');expect(buildCHarness(code,[tc])['main.c']).not.toContain('#define main');
});
