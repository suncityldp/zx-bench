import {describe, expect, it} from 'vitest';
import type {EvalRunConfig, Scenario} from '@zxbench/types';
import {newJudgeId, selectionConfig} from './scenarioSelection.js';
import {hasReleasedMaterial, releasedBenchmark} from './releasedBenchmark.js';

const config = {evaluationMode:'official', runsPerQuestion:1, judgeEnabled:false} as EvalRunConfig;

describe('Judge binding for single and batch creation', () => {
  it('rejects an unjudged full release before dispatch', () => {
    const scenarios = [...releasedBenchmark().byId.values()].filter(hasReleasedMaterial);
    expect(() => newJudgeId(selectionConfig(config, {dimensionIds:[]}), undefined, scenarios)).toThrow(/AI Judge/);
    expect(newJudgeId({...config,judgeEnabled:true}, 'selected', scenarios)).toBe('selected');
    expect(() => newJudgeId({...config,scenarioIds:scenarios.map(s => s.id)}, undefined, scenarios)).toThrow(/AI Judge/);
    expect(newJudgeId({...config,dimensionFilter:['program']}, undefined,
      scenarios.filter(s => s.dimension === 'program'))).toBeUndefined();
    expect(newJudgeId({...config,evaluationMode:'development'}, undefined, scenarios)).toBeUndefined();
  });
  it('honors the nested id and rejects missing or conflicting explicit selections', () => {
    const on = {...config, judgeEnabled:true};
    expect(() => newJudgeId(on, undefined, [])).toThrow(/AI Judge/);
    expect(newJudgeId({...on,judgeModelConfigId:'a'}, undefined, [])).toBe('a');
    expect(() => newJudgeId({...on,judgeModelConfigId:'a'}, 'b', [])).toThrow(/AI Judge/);
  });
  it('does not infer consent from a stale selector or strict tasks', () => {
    const off = {...config,judgeModelConfigId:'stale'};
    expect(newJudgeId(off, 'stale', [{grader:'canary_authority'} as Scenario])).toBeUndefined();
    expect(off.judgeModelConfigId).toBeUndefined();
    expect(newJudgeId({...config,semanticFinalReviewEnabled:true}, 'semantic', [])).toBe('semantic');
  });
});
