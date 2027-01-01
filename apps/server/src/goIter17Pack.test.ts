import { describe, expect, it, vi } from 'vitest';
import { getEvaluator, hashScenarioShort, verifyBenchmarkPack } from '@zxbench/core';
import type { EvalRunConfig, ModelConfig } from '@zxbench/types';
import { registerEvaluators } from './registerEvaluators.js';
import { orchestrateEvaluation } from '../../../packages/core/src/orchestrator.js';
import { callModel, callModelWithRetry } from '../../../packages/core/src/model/caller.js';
import { go60Summary, policyChances } from './go60Summary.js';
import { go60Axes, selectGoIter17Pack } from './goIter17Pack.js';

vi.mock('../../../packages/core/src/model/caller.js', async original => ({
  ...await original<object>(), callModel:vi.fn(), callModelWithRetry:vi.fn(),
}));

function select(mode?: string, extra = {}) {
  return selectGoIter17Pack({ benchmarkSuite: 'go_six_60', go60Mode: mode, ...extra } as EvalRunConfig)!;
}

describe('Go six-axis frozen panels', () => {
  it('keeps the original default and binds every diagnostic question to its original full prompt and gold', () => {
    const original = select();
    expect(original.hash).toBe('8ccf70da8422ce7b515dfd59c0cc464609a6748aec64c937d676fa4be2a57dce');
    expect(select('classic60')).toEqual(original);
    const full = select('diagnostic60');
    verifyBenchmarkPack(full);
    expect(full.hash).toBe('8f2103972941b35d093c167ed6986236dcdefa7ab3b81299d29b3b54b151b914');
    expect(full.scenarios).toHaveLength(60);
    full.scenarios.forEach((s, index) => {
      const source = original.scenarios[index];
      expect(s.id).toBe(source.id);
      expect(s.expectedAnswer).toEqual(source.expectedAnswer);
      expect(s.promptTemplate).toBe(source.promptTemplate);
      expect(s.scenarioHash).toBe(hashScenarioShort(s));
      if (s.grader === 'go_freeboard') expect(s).toEqual(source);
      else expect(s.graderVersion).toBe('7.0.0');
    });
  });
  it('keeps four complete question families per axis, including the only superko skip', () => {
    const fast = select('quick24');
    expect(fast.scenarios).toHaveLength(24);
    verifyBenchmarkPack(fast);
    expect(fast.hash).toBe('b72adbaecef10a57bf0d766ab68a4ad77417c294e00be12ca35e3548f4b2bd1d');
    for (const [id] of go60Axes) expect(fast.scenarios.filter(s => s.category === 'go60_' + id)).toHaveLength(4);
    expect(fast.scenarios.some(s => s.id === 'GO60-holdout-state-v6-06')).toBe(true);
    const full = select('diagnostic60');
    for (const s of fast.scenarios) expect(s).toEqual(full.scenarios.find(item => item.id === s.id));
  });
  it('rejects unknown modes, arbitrary slices and mixing private questions', () => {
    expect(() => select('quick')).toThrow();
    expect(() => select('quick24', { scenarioIds: ['bogus'] })).toThrow();
    expect(() => select('diagnostic60', { holdoutMode: 'public_and_private' })).toThrow();
    expect(() => selectGoIter17Pack({go60Mode: 'quick24'} as EvalRunConfig)).toThrow();
  });
  it('routes diagnostic questions to independent arm prompts and the pinned deterministic grader', async () => {
    registerEvaluators();
    expect(getEvaluator('go_six')?.version).toBe('4.0.0');
    const evalConfig = {benchmarkSuite:'go_six_60',go60Mode:'quick24',judgeEnabled:true} as EvalRunConfig;
    const scenario = selectGoIter17Pack(evalConfig)!.scenarios[0];
    const modelConfig = {id:'mock',name:'mock',provider:'openai',baseUrl:'https://example.invalid',defaultParams:{}} as ModelConfig;
    const {arms} = scenario.expectedAnswer as {arms:{prompt:string}[]};
    for (const content of ['{"move":"C3"}','{"move":"F9"}']) {
      vi.mocked(callModel).mockResolvedValueOnce({content,finishReason:'stop',latencyMs:2,usage:{inputTokens:1,outputTokens:1,totalTokens:2}});
    }
    const result = await orchestrateEvaluation({scenario,evalConfig,modelConfig,modelParams:{}});
    expect(vi.mocked(callModel).mock.calls.map(([options])=>options.messages))
      .toEqual(arms.map(({prompt})=>[{role:'user',content:prompt}]));
    expect(callModelWithRetry).not.toHaveBeenCalled();
    expect(evalConfig.judgeEnabled).toBe(false);
    expect(result).toMatchObject({graderVersion:'go_six@7.0.0',totalScore:50,axisScores:{go60_arm_minimum:0,go60_valid_arms:2}});
  });
  it('ties the chance baseline to exactly the policy branches answered and ignores unmeasured results', () => {
    const pack = select('diagnostic60');
    const questions = pack.scenarios.filter(s=>s.category === 'go60_opposition');
    const chance = questions.flatMap(policyChances);
    expect(chance).toHaveLength(30);
    expect(chance.filter(n=>n>=0.8)).toHaveLength(9);
    const row = {scenarioId:questions[0].id,totalScore:100,formatParseSuccess:true,axisScores:'{"go60_policy_hits":3,"go60_policy_total":3}'};
    const report = go60Summary(questions,[row,{...row,scenarioId:questions[2].id,environmentError:true}]);
    expect(report.find(r=>r.id==='opposition')).toMatchObject({completed:1,unmeasured:1,metrics:[
      {value:'3 / 3'},{value:'40.0%'}]});
  });
});
