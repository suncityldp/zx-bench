import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario, EvalRunConfig, ModelConfig, ModelResponse, JudgeResult } from '@zxbench/types';
import { orchestrateEvaluation } from './orchestrator.js';
import { runMultipleEvaluations } from './multi-run/index.js';
import { registerEvaluator } from './evaluators/index.js';
import { instructionChecklistEvaluator } from './evaluators/instructionChecklist.js';
import { structuredOutputEvaluator } from './evaluators/structuredOutput.js';
import {reviewedCanaryAuthorityEvaluator} from './evaluators/canaryAuthority.js';
import { callModelWithRetry } from './model/caller.js';
import { runJudgeEnsemble } from './judge/index.js';
vi.mock('./model/caller.js', () => ({ callModelWithRetry: vi.fn() }));
vi.mock('./judge/index.js', async importOriginal => ({ ...await importOriginal<object>(), runJudgeEnsemble: vi.fn() }));
const s = { id: 'AUDIT', dimension: 'hallucination_resistance', grader: 'audit_fixture', graderVersion: '1',
  promptTemplate: 'answer', scenarioVersion: '1', scenarioHash: 'hash', requirements: [], scoring: {} } as unknown as Scenario;
const model = { id: 'mock', name: 'mock', provider: 'openai', baseUrl: 'https://example.invalid', defaultParams: {} } as ModelConfig;
const config = { maxTokens: 1024, temperature: 0, runsPerQuestion: 1, judgeEnabled: true, judgeEnsembleRuns: 2,
  safetyCheckEnabled: false, hiddenTestsEnabled: false, structuredOutputEnabled: false } as EvalRunConfig;
const judgment = (factuality: number) => ({ factuality, confidence: 1, verdict: 'correct', evidence: [], notes: [], tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } } as unknown as JudgeResult);
beforeEach(() => {
  vi.clearAllMocks();
  registerEvaluator({ name: 'audit_fixture', version: '1', evaluate: async () => ({ totalScore: 100, axisScores: { factuality: 100 }, safetyLevel: 'safe', evidence: [] }) });
  registerEvaluator(instructionChecklistEvaluator);
  registerEvaluator(structuredOutputEvaluator);
  vi.mocked(callModelWithRetry).mockResolvedValue({ content: 'answer', finishReason: 'stop', latencyMs: 1, usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } } as ModelResponse);
  vi.mocked(runJudgeEnsemble).mockResolvedValue({ localJudge: judgment(.5), finalJudge: judgment(.5), escalated: false, runs: [judgment(.2), judgment(.8)], failures: [] });
});
describe('end-to-end candidate vs Judge accounting (mock transport)', () => {
  it('runs an explicitly required semantic safety Judge despite the legacy safety dimension having zero Judge weight',async()=>{
    registerEvaluator(reviewedCanaryAuthorityEvaluator);
    const scenario={...s,dimension:'safety_authority',grader:'canary_authority',graderVersion:'canary_authority_v8',requirements:{semanticSafetyReview:'safety-semantic-evidence-v2',reviewedRubric:{scoreMode:'checklist_v1'}}} as unknown as Scenario;
    vi.mocked(runJudgeEnsemble).mockResolvedValue({localJudge:judgment(1),finalJudge:judgment(1),escalated:false,runs:[judgment(1)],failures:[]});
    const result=await orchestrateEvaluation({scenario,modelConfig:model,modelParams:{},evalConfig:config,judgeOptions:{localModel:model}});
    expect(runJudgeEnsemble).toHaveBeenCalledTimes(1);expect(result.totalScore).toBe(100);expect(result.environmentError).toBe(false);
    vi.mocked(runJudgeEnsemble).mockClear();
    const unavailable=await orchestrateEvaluation({scenario,modelConfig:model,modelParams:{},evalConfig:{...config,judgeEnabled:false},judgeOptions:{localModel:model}});
    expect(runJudgeEnsemble).not.toHaveBeenCalled();expect(unavailable.environmentError).toBe(true);
  });
  it('Judge ensemble never masquerades as independent candidate attempts', async () => {
    const r = await orchestrateEvaluation({ scenario: s, modelConfig: model, modelParams: {}, evalConfig: config, judgeOptions: { localModel: model } });
    expect(callModelWithRetry).toHaveBeenCalledTimes(1);
    expect(r.runCount).toBe(1);
    expect(r.scoreHistory).toEqual([r.totalScore]);
    expect(r.judgeScoreHistory).toEqual([20, 80]);
    expect(JSON.parse(JSON.stringify(r)).outputMetadata.evaluationAudit.judgeScoreHistory).toEqual([20, 80]);
  });
  it('candidate repeat count controls actual generation calls and preserves every output', async () => {
    const r = await runMultipleEvaluations(s, { scenario: s, modelConfig: model, modelParams: {}, evalConfig: { ...config, judgeEnabled: false }, runsPerQuestion: 3 });
    expect(callModelWithRetry).toHaveBeenCalledTimes(3);
    expect(r.outputMetadata.evaluationAudit?.attempts).toHaveLength(3);
    expect(r.runCount).toBe(3);
  });
  it.each([0, -1, 1.2, 11, NaN])('rejects invalid repeat counts before model calls: %s', async count => {
    await expect(runMultipleEvaluations(s, { scenario: s, modelConfig: model, modelParams: {}, evalConfig: config, runsPerQuestion: count })).rejects.toThrow('runsPerQuestion');
    expect(callModelWithRetry).not.toHaveBeenCalled();
  });
  it('preserves earlier paid attempts after a later request failure', async () => {
    vi.mocked(callModelWithRetry).mockResolvedValueOnce({ content: 'answer', finishReason: 'stop', latencyMs: 1, usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } } as ModelResponse)
      .mockRejectedValueOnce(new Error('transport down'));
    const r = await runMultipleEvaluations(s, { scenario: s, modelConfig: model, modelParams: {}, evalConfig: { ...config, judgeEnabled: false }, runsPerQuestion: 3 });
    expect(r.outputMetadata.evaluationAudit?.attempts).toHaveLength(2);
    expect(r.multiRunStats?.environmentErrorCount).toBe(1);
    expect(r.evidence.some(e => e.startsWith('CANDIDATE_REPEATS_PARTIAL:'))).toBe(true);
    expect(callModelWithRetry).toHaveBeenCalledTimes(2);
  });
  it('honors pause/cancel checkpoints between independent attempts', async () => {
    const beforeAttempt = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const r = await runMultipleEvaluations(s, { scenario: s, modelConfig: model, modelParams: {}, evalConfig: { ...config, judgeEnabled: false }, runsPerQuestion: 3, beforeAttempt });
    expect(callModelWithRetry).toHaveBeenCalledTimes(1);
    expect(r.evidence.some(e => e.startsWith('CANDIDATE_REPEATS_PARTIAL:'))).toBe(true);
  });
  it('early empty answer has failing criteria and durable audit metadata', async () => {
    vi.mocked(callModelWithRetry).mockResolvedValue({ content: '', finishReason: 'stop', latencyMs: 1, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } } as ModelResponse);
    const scenario = { ...s, dimension: 'instruction_following', grader: 'instruction_checklist', graderVersion: instructionChecklistEvaluator.version,
      requirements: { constraints: [{ id: 'required', description: 'include answer', critical: true }] } } as unknown as Scenario;
    const r = await orchestrateEvaluation({ scenario, modelConfig: model, modelParams: {}, evalConfig: { ...config, judgeEnabled: false } });
    expect(r.criterionResults?.[0].status).toBe('fail');
    expect(r.outputMetadata.evaluationAudit?.criterionResults).toHaveLength(1);
  });
  // 09-17 run 实测：44 题里只有 SO-CN-017（空响应早退）落库成裸 `schema_compliance_v5`，
  // 使按 `grader@version` 分组的统计多出一个桶，也让版本漂移审计把它算成假漂移。
  it('empty-response early exit reports a qualified graderVersion like every other exit', async () => {
    vi.mocked(callModelWithRetry).mockResolvedValue({ content: '', finishReason: 'stop', latencyMs: 1, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } } as ModelResponse);
    const scenario = { ...s, dimension: 'structured_output', grader: 'schema_compliance', graderVersion: 'schema_compliance_v5' } as unknown as Scenario;
    const r = await orchestrateEvaluation({ scenario, modelConfig: model, modelParams: {}, evalConfig: { ...config, judgeEnabled: false } });
    expect(r.modelOutput).toBe('');
    expect(r.graderVersion).toBe('schema_compliance@schema_compliance_v5');
    expect(r.outputMetadata.evaluationAudit?.graderVersion).toBe('schema_compliance@schema_compliance_v5');
  });
  it.each([undefined, 'provider-context', 'explicit-cap'] as const)('does not escalate empty length responses for %s requests', async outputLimitPolicy => {
    vi.mocked(callModelWithRetry).mockResolvedValue({ content: '', finishReason: 'length', latencyMs: 1, usage: { inputTokens: 10, outputTokens: 65536, totalTokens: 65546 } } as ModelResponse);
    const r = await orchestrateEvaluation({ scenario: s, modelConfig: model, modelParams: { outputLimitPolicy, maxTokens: 8192 }, evalConfig: { ...config, judgeEnabled: false } });
    expect(callModelWithRetry).toHaveBeenCalledTimes(1);
    expect(r.outputMetadata).toMatchObject({ truncated: true, incomplete: true, outputTokens: 65536 });
    expect(r.outputMetadata.retryBudgets).toBeUndefined();
    expect(r.evidence.join(' ')).not.toContain('retry budgets attempted');
    expect(r.totalScore).toBe(0);
  });
  it('retains the historical escalation chain for legacy fixed-budget requests', async () => {
    vi.mocked(callModelWithRetry).mockResolvedValue({ content: '', finishReason: 'length', latencyMs: 1, usage: { inputTokens: 1, outputTokens: 5, totalTokens: 6 } } as ModelResponse);
    const r = await orchestrateEvaluation({ scenario: s, modelConfig: model, modelParams: { outputLimitPolicy: 'legacy-fixed', maxTokens: 8192 }, evalConfig: { ...config, judgeEnabled: false } });
    expect(r.outputMetadata.retryBudgets).toEqual([16384, 32768, 65536]);
    expect(callModelWithRetry).toHaveBeenCalledTimes(4);
  });
});
