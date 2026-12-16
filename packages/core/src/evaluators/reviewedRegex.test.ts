import {readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import type {Scenario} from '@zxbench/types';
import {reviewedRegexOutputEvaluator,reviewedStructuredOutputEvaluator} from './structuredOutput.js';
const answer=readFileSync('packages/core/src/evaluators/fixtures/regex-basic-format-v3.json','utf8');
const task=(constraint:string,version:string)=>({id:'SO-CN-028',grader:'schema_compliance',graderVersion:version,requirements:{format:'json',output_policy:'raw_only',constraints:[constraint]}} as unknown as Scenario);
describe('explicit basic identity number format scope',()=>{
 it('accepts the published 18-character structural format without an unpublished calendar check',async()=>{
  const current=await reviewedRegexOutputEvaluator.evaluate(task('regexPatternFixturesV3','schema_compliance_v8'),answer,{} as never);
  expect(current.totalScore).toBe(100);
  const legacy=await reviewedStructuredOutputEvaluator.evaluate(task('regexPatternFixturesV2','schema_compliance_v7'),answer,{} as never);
  expect(legacy.totalScore).toBeLessThan(100);
 });
 it('still rejects a phone regex that accepts invalid prefixes and inconsistent candidate examples',async()=>{
  const invalid=JSON.parse(answer);invalid.patterns[0].regex='^\\d{11}$';
  const result=await reviewedRegexOutputEvaluator.evaluate(task('regexPatternFixturesV3','schema_compliance_v8'),JSON.stringify(invalid),{} as never);
  expect(result.axisScores?.field_constraints).toBe(0);
 });
});
