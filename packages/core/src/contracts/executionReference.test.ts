import {describe,it,expect} from 'vitest';
import type {Scenario} from '@zxbench/types';
import {qualifyExecutionReference,assertExecutionQualification} from './executionReference.js';
const scenario={id:'x',scenarioHash:'abc',graderVersion:'v2'} as Scenario;
const candidates=[{id:'ref',kind:'reference' as const,payload:'correct'},
 {id:'equiv',kind:'equivalent' as const,payload:'also-correct'},{id:'bad',kind:'negative' as const,payload:'wrong'}];
describe('reference release qualification',()=>{
 it('rejects stale receipts, missing cases and a passing wrong answer at the publication gate',async()=>{
  const receipt={...await qualifyExecutionReference(scenario,candidates,async c=>({totalScore:c.kind==='negative'?40:100})),evaluatorArtifactHash:'artifact'};
  expect(()=>assertExecutionQualification(scenario,receipt,'artifact')).not.toThrow();
  for(const invalid of [{...receipt,scenarioHash:'changed'},{...receipt,evaluatorArtifactHash:'old'},
    {...receipt,observations:receipt.observations.slice(0,2)},
    {...receipt,observations:receipt.observations.map(o=>({...o,score:o.kind==='negative'?67:o.score}))}])
    expect(()=>assertExecutionQualification(scenario,invalid,'artifact')).toThrow();
 });
 it('requires correct, equivalent and negative examples',async()=>{
  await expect(qualifyExecutionReference(scenario,candidates.slice(0,2),async()=>({totalScore:100}))).rejects.toThrow('COVERAGE_REQUIRED');
  const report=await qualifyExecutionReference(scenario,candidates,async c=>({totalScore:c.kind==='negative'?0:100}));
  expect(report.passed).toBe(true);expect(report.observations).toHaveLength(3);
 });
 it.each(['environment','wrong-positive','false-positive','critical-failure'])('blocks a release with %s',async failure=>{
  const report=await qualifyExecutionReference(scenario,candidates,async c=> failure==='environment' ? {totalScore:100,environmentError:true}
   : failure==='wrong-positive' ? {totalScore:0} : failure==='false-positive' ? {totalScore:100}
   : {totalScore:c.kind==='negative'?0:100,criterionResults:[{id:'x',description:'x',critical:true,status:'fail',source:'verified'}]});
  expect(report.passed).toBe(false);
 });
});
