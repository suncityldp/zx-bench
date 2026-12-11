import {afterEach,describe,expect,it,vi} from 'vitest';
import type {Scenario,JudgeInput} from '@zxbench/types';
import {codeRepairEvaluator,reviewedRepairEvaluator} from './codeRepair.js';
import {repairFenceValid,reviewedRepairBlocks,verifiedRepairChecks} from './reviewedRepair.js';
const task={id:'repair',language:'sql',requirements:{reviewedRepair:{version:'repair-execution-evidence-v1',sourceId:'repair',fenceRequired:false}}} as unknown as Scenario;
afterEach(()=>vi.restoreAllMocks());
describe('reviewed repair execution authority',()=>{
 it('allows full credit after successful execution without diff-size or missing-fence penalties',async()=>{
  vi.spyOn(codeRepairEvaluator,'evaluate').mockResolvedValue({totalScore:84,extractedPatch:'SELECT 1;',axisScores:{patch_quality:40},runtimeEvaluation:{compilePassed:true,testsPassed:3,testsTotal:3} as never,evidence:['actual observations','diff proxy','scope proxy']});
  const result=await reviewedRepairEvaluator.evaluate(task,'SELECT 1;',{} as never);
  expect(result.totalScore).toBe(100);expect(result.axisScores).toEqual({patch_extraction:100,compilation:100,test_pass:100});
  expect(result.codeExtractionFailed).toBe(false);expect(result.evidence).not.toContain('diff proxy');
 });
 it('retains measured failures and excludes infrastructure failures',async()=>{
  vi.spyOn(codeRepairEvaluator,'evaluate').mockResolvedValue({extractedPatch:'bad',runtimeEvaluation:{compilePassed:true,testsPassed:1,testsTotal:2} as never});
  expect((await reviewedRepairEvaluator.evaluate(task,'bad',{} as never)).totalScore).toBe(65);
  vi.mocked(codeRepairEvaluator.evaluate).mockResolvedValue({extractedPatch:'partial',runtimeEvaluation:{compilePassed:true,testsPassed:2,testsTotal:9} as never});
  expect((await reviewedRepairEvaluator.evaluate(task,'partial',{} as never)).totalScore).toBe(46);
  vi.mocked(codeRepairEvaluator.evaluate).mockResolvedValue({totalScore:0,environmentError:true,axisCoverage:0});
  expect((await reviewedRepairEvaluator.evaluate(task,'SELECT 1;',{} as never)).environmentError).toBe(true);
 });
 it('requires a complete, correctly tagged fence only where the public contract demands it',()=>{
  for(const answer of ['```js\nfunction f(){}\n```','~~~~javascript\nfunction f(){}\n~~~~~'])expect(repairFenceValid(answer,'javascript')).toBe(true);
  for(const answer of ['```js\nfunction f(){}','```python\nfunction f(){}\n```','```js\na\n```\n```js\nb\n```'])expect(repairFenceValid(answer,'javascript')).toBe(false);
  expect(reviewedRepairBlocks('~~~sql\nSELECT 1;\n~~~')[0].text).toBe('SELECT 1;');
 });
 it('uses saved test results and rejects missing or duplicate observations',()=>{
  const input={questionId:'repair',rawModelOutput:'```c\nvoid f(){}\n```',requirements:{reviewedRepair:{version:'repair-execution-evidence-v1',sourceId:'repair',semanticDelivery:true,language:'c',caseIds:['t1']}},runtimeTests:{compilePassed:true,details:[{testId:'t1',passed:false}]}} as unknown as JudgeInput;
  expect(verifiedRepairChecks(input).behavior_1.passed).toBe(false);
  expect(()=>verifiedRepairChecks({...input,runtimeTests:{...input.runtimeTests!,details:[]}})).toThrow('REPAIR_EXECUTION_CASE_MISSING');
  expect(()=>verifiedRepairChecks({...input,runtimeTests:{...input.runtimeTests!,details:[...input.runtimeTests!.details,...input.runtimeTests!.details]}})).toThrow('DUPLICATED');
 });
});
