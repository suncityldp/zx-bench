import fs from 'node:fs';
import {describe,it,expect} from 'vitest';
import {completeAssessment} from './reportFinalization.js';
import {passesTaskThreshold} from '@zxbench/core';

describe('fixed denominator v3',()=>{
 const scenarios=JSON.parse(fs.readFileSync(new URL('../../../data/scenarios/benchmark.json',import.meta.url),'utf8'));
 it('includes zero-score sources with provenance-only metadata',()=>{
  const rows=scenarios.map((s:any)=>({scenarioId:s.id,dimension:s.dimension,totalScore:s.benchmarkSource&&!s.benchmarkSource.taskCount?0:100,modelOutput:'saved answer',outputMetadata:{finishReason:'stop'}}));
  const result=completeAssessment(rows,scenarios);
  expect(result.version).toBe('complete-fixed-denominator-v3');
  expect(result.averageScore).toBeLessThan(100);
  expect(result.measurement.measured).toBe(973);
 });
 it('gives a missing answer zero weight in a selected scope and reports coverage',()=>{
  const scope=[{id:'a',dimension:'program',difficulty:'medium'},{id:'b',dimension:'program',difficulty:'medium'}];
  const result=completeAssessment([{scenarioId:'a',dimension:'program',totalScore:100,modelOutput:'answer'}],scope);
  expect(result.averageScore).toBe(50);
  expect(result.measuredScore).toBe(100);
  expect(result.measurement.scoringComplete).toBe(false);
 });
 it('keeps partial credit without passing a failed critical instruction',()=>{
  const row={scenarioId:'if',totalScore:60,modelOutput:'answer',outputMetadata:{evaluationAudit:{criterionResults:[{id:'c',critical:true,status:'fail'}]}}};
  expect(passesTaskThreshold(row)).toBe(false);
  expect(passesTaskThreshold({...row,outputMetadata:{evaluationAudit:{criterionResults:[{id:'c',critical:true,status:'pass'}]}}})).toBe(true);
 });
});
