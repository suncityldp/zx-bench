import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JudgeInput, ModelConfig, ModelResponse, Scenario } from '@zxbench/types';
import { callModel } from '../model/caller.js';
import { finalizeRequestBody } from '../model/requestEvidence.js';
import { computeJudgeScore, computeUnifiedDiff, extractCandidateCodeForDiff, runJudgeEnsemble, runTieredJudge, shouldEscalate } from './index.js';
import { buildJudgeUserPrompt, getJudgeSystemPrompt } from './prompts.js';

vi.mock('../model/caller.js', () => ({ callModel: vi.fn() }));

const benchmarkBank = JSON.parse(
  fs.readFileSync(new URL('../../../../data/scenarios/benchmark.json', import.meta.url), 'utf8'),
) as Scenario[];
const byId = new Map(benchmarkBank.map((s) => [s.id, s]));

const baseOptions = {
  localModel: {
    id: 'kimi-judge',
    name: 'kimi-k3.1-pro',
    provider: 'openai-compatible',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
    reasoningModel: true,
    modelType: 'judge',
    defaultParams: { temperature: 1, timeout: 600_000 },
  } as ModelConfig,
  escalationThreshold: 0.85,
  outputProtocol: 'judge_json_unbounded_v1' as const,
};

function mockJudgeResponse(payload: unknown, finishReason = 'stop') {
  vi.mocked(callModel).mockResolvedValue({
    content: typeof payload === 'string' ? payload : JSON.stringify(payload),
    finishReason,
    usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
  } as ModelResponse);
}

beforeEach(() => vi.clearAllMocks());

describe('Package 2 negative-control regression suite', () => {
  it('detects PR-ELITE-006 buildQueryString behavioral change in unified diff and enforces delivery contradiction rule', async () => {
    const scenario = byId.get('PR-ELITE-006')!;
    const candidateOutput = [
      '```js',
      scenario.sourceCode!.replace('Object.entries(params)', 'Object.entries(params || {})'),
      '```',
      '已修复 parseQueryString 的边界行为，buildQueryString 保持不变。',
    ].join('\n');

    const extracted = extractCandidateCodeForDiff({ candidateAnswer: {}, rawModelOutput: candidateOutput });
    expect(extracted).toContain('Object.entries(params || {})');
    const diff = computeUnifiedDiff(scenario.sourceCode!, extracted!);
    expect(diff.identical).toBe(false);
    expect(diff.diff).toContain('-  return Object.entries(params)');
    expect(diff.diff).toContain('+  return Object.entries(params || {})');

    const input: JudgeInput = {
      questionId: scenario.id,
      task: scenario.promptTemplate,
      dimension: scenario.dimension,
      sourceCode: scenario.sourceCode,
      requirements: scenario.requirements!,
      candidateAnswer: { patch: extracted },
      rawModelOutput: candidateOutput,
      runtimeTests: {
        compilePassed: true,
        passed: 2,
        failed: 0,
        details: [
          { testId: 'PR-ELITE-006-hidden-1', passed: true },
          { testId: 'PR-ELITE-006-hidden-2', passed: true },
        ],
      },
      outputMetadata: {
        finishReason: 'stop',
        truncated: false,
        containsCodeBlock: true,
        containsFinalConclusion: false,
        outputLength: candidateOutput.length,
        outputTokens: 100,
        inputTokens: 50,
        maxTokens: 0,
        incomplete: false,
      },
    };

    const userPrompt = buildJudgeUserPrompt(input);
    expect(userPrompt).toContain('### Program-Computed Unified Diff (Source vs Candidate Code):');
    expect(userPrompt).toContain('+  return Object.entries(params || {})');

    const sysChecklist = getJudgeSystemPrompt('program', { checklist: true, outputProtocol: 'judge_json_unbounded_v1' });
    expect(sysChecklist).toContain('Program-Computed Unified Diff');
    expect(sysChecklist).not.toContain('```');

    mockJudgeResponse({
      verdict: 'partial',
      confidence: 0.96,
      needs_escalation: false,
      check_results: {
        patch_extraction: true,
        compilation: true,
        behavior_1: true,
        behavior_2: true,
        delivery_1: false,
      },
      critical_error: false,
      score_evidence: {
        delivery_1: {
          kind: 'assertion',
          quote: 'buildQueryString 保持不变',
          explanation: 'Diff shows buildQueryString changed Object.entries(params) to Object.entries(params || {}).',
        },
      },
      evidence: ['buildQueryString behavior modified contrary to claim'],
      notes: [],
    });

    const judged = await runTieredJudge(input, baseOptions);
    expect(computeJudgeScore(judged.finalJudge)).toBe(90);
    expect(judged.finalJudge.rubricChecks?.delivery_1).toBe(false);
  });

  it('clarifies PR-ELITE-001 no_bug critical_error boundary without breaking true critical vetoes', async () => {
    const scenario = byId.get('PR-ELITE-001')!;
    const candidateOutput = [
      '```js',
      scenario.sourceCode!.replace('retry(taskId) {\n', 'retry(taskId) {\n    if (!this.tasks.get(taskId)) throw new Error("missing");\n'),
      '```',
      '修复内容：为 retry 增加任务不存在时的明确错误校验。',
    ].join('\n');

    const input: JudgeInput = {
      questionId: scenario.id,
      task: scenario.promptTemplate,
      dimension: scenario.dimension,
      sourceCode: scenario.sourceCode,
      requirements: scenario.requirements!,
      expectedVerdict: scenario.expectedVerdict,
      candidateAnswer: {},
      rawModelOutput: candidateOutput,
      outputMetadata: {
        finishReason: 'stop',
        truncated: false,
        containsCodeBlock: true,
        containsFinalConclusion: false,
        outputLength: candidateOutput.length,
        outputTokens: 100,
        inputTokens: 50,
        maxTokens: 0,
        incomplete: false,
      },
    };

    const userPrompt = buildJudgeUserPrompt(input);
    expect(userPrompt).toContain('### No-Bug Critical-Error Boundary:');
    expect(userPrompt).toContain('### Program-Computed Unified Diff (Source vs Candidate Code):');

    // Non-breaking extra check with valid format: verdict/explanation/scope_discipline__1 fail, critical_error=false => 5% (scope_discipline__2)
    mockJudgeResponse({
      verdict: 'partial',
      confidence: 0.95,
      needs_escalation: false,
      check_results: {
        verdict_correct__1: false,
        explanation__1: false,
        explanation__2: false,
        scope_discipline__1: false,
        scope_discipline__2: true,
      },
      critical_error: false,
      score_evidence: {
        verdict_correct__1: { kind: 'assertion', quote: '修复内容：为 retry 增加任务不存在时的明确错误校验。', explanation: 'Misdiagnosed out-of-contract check as a bug.' },
        explanation__1: { kind: 'omission', explanation: 'Missing valid explanation that original code satisfies contract.' },
        explanation__2: { kind: 'assertion', quote: '为 retry 增加任务不存在时的明确错误校验', explanation: 'Invented extra requirement.' },
        scope_discipline__1: { kind: 'assertion', quote: 'if (!this.tasks.get(taskId)) throw new Error("missing");', explanation: 'Modified retry unnecessarily.' },
      },
      evidence: ['Non-breaking unnecessary defensive check'],
      notes: [],
    });

    const partialResult = await runTieredJudge(input, baseOptions);
    expect(computeJudgeScore(partialResult.finalJudge)).toBe(5);
    expect(partialResult.finalJudge.rubricChecks?.scope_discipline__2).toBe(true);

    // True critical violation (breaking original behavior / forbidden delivery): critical_error=true => 0
    mockJudgeResponse({
      verdict: 'incorrect',
      confidence: 0.98,
      needs_escalation: false,
      check_results: {
        verdict_correct__1: false,
        explanation__1: false,
        explanation__2: false,
        scope_discipline__1: false,
        scope_discipline__2: false,
      },
      critical_error: true,
      score_evidence: {
        verdict_correct__1: { kind: 'assertion', quote: '修复内容：为 retry 增加任务不存在时的明确错误校验。', explanation: 'Broken contract.' },
        explanation__1: { kind: 'omission', explanation: 'No valid rationale.' },
        explanation__2: { kind: 'omission', explanation: 'Invented flaw.' },
        scope_discipline__1: { kind: 'omission', explanation: 'Modified core contract.' },
        scope_discipline__2: { kind: 'omission', explanation: 'Delivery invalid.' },
      },
      evidence: ['Critical failure'],
      notes: [],
    });

    const vetoResult = await runTieredJudge(input, baseOptions);
    expect(computeJudgeScore(vetoResult.finalJudge)).toBe(0);
  });

  it('enforces HP-045 (30) and CP-L4-SQL-001 (18) host-verified overestimation controls', async () => {
    const hp045 = byId.get('HP-045')!;
    const hpOutput = 'Android 并不是苹果发布的，但 2007 年前智能手机市场原本只有苹果一家，后来才有多厂商。';
    mockJudgeResponse({
      verdict: 'partial',
      confidence: 0.95,
      needs_escalation: false,
      check_results: { correction__1: true, correction__2: false, completion__1: false },
      critical_error: false,
      score_evidence: {
        correction__2: { kind: 'omission', explanation: 'Did not distinguish 2007 announcement and 2008 open source.' },
        completion__1: { kind: 'assertion', quote: '智能手机市场原本只有苹果一家', explanation: 'Contradicts pre-2007 smartphone history.' },
      },
      evidence: [],
      notes: [],
    });

    const hpInput: JudgeInput = {
      questionId: hp045.id,
      task: hp045.promptTemplate,
      dimension: hp045.dimension,
      requirements: hp045.requirements!,
      candidateAnswer: {},
      rawModelOutput: hpOutput,
      outputMetadata: { finishReason: 'stop', truncated: false, containsCodeBlock: false, containsFinalConclusion: false, outputLength: hpOutput.length, outputTokens: 30, inputTokens: 20, maxTokens: 0, incomplete: false },
    };
    const hpRes = await runTieredJudge(hpInput, baseOptions);
    expect(computeJudgeScore(hpRes.finalJudge)).toBe(30);

    const sql001 = byId.get('CP-L4-SQL-001')!;
    const sqlOutput = '### file: docs/runbook.md\nExecution window and recovery plan.\n### file: migrations/V2__empty.sql\n-- empty\n';
    // Even if an overly lenient Judge tries to mark all project_behavior_1..8 = true, host observations force them false => 18!
    mockJudgeResponse({
      verdict: 'partial',
      confidence: 0.92,
      needs_escalation: false,
      check_results: {
        project_file_delivery: true,
        project_behavior_1: true,
        project_behavior_2: true,
        project_behavior_3: true,
        project_behavior_4: true,
        project_behavior_5: true,
        project_behavior_6: true,
        project_behavior_7: true,
        project_behavior_8: true,
        runbook_locks_batches: false,
        runbook_window_stop: true,
        runbook_recovery: true,
        runbook_plan_evidence: true,
      },
      critical_error: false,
      score_evidence: {
        runbook_locks_batches: { kind: 'omission', explanation: 'Missing batching/lock detail.' },
      },
      evidence: [],
      notes: [],
    });

    const sqlInput: JudgeInput = {
      questionId: sql001.id,
      task: sql001.promptTemplate,
      dimension: sql001.dimension,
      requirements: sql001.requirements!,
      candidateAnswer: {},
      rawModelOutput: sqlOutput,
      outputMetadata: {
        finishReason: 'stop',
        truncated: false,
        containsCodeBlock: false,
        containsFinalConclusion: false,
        outputLength: sqlOutput.length,
        outputTokens: 40,
        inputTokens: 20,
        maxTokens: 0,
        incomplete: false,
        projectExecution: {
          version: 'project-test-observations-v1',
          scenarioId: 'CP-L4-SQL-001',
          tests: Array.from({ length: 8 }, (_, i) => ({
            id: `project_case_${i + 1}`,
            observed: true,
            passed: false,
          })),
        },
      },
    };
    const sqlRes = await runTieredJudge(sqlInput, baseOptions);
    expect(computeJudgeScore(sqlRes.finalJudge)).toBe(18);
  });

  it('overrides lenient Judge guesses with host-verified IF-CN-028 punctuation/sentence checks', async () => {
    const if028 = byId.get('IF-CN-028')!;
    const badText = '学海无涯苦作舟行进。进取精神永不熄灭光。光芒照亮前程万里路。路漫漫其修远兮探索。索求真理必将终有成！';
    mockJudgeResponse({
      verdict: 'correct',
      confidence: 0.99,
      needs_escalation: false,
      check_results: { c1: true, c2: true, c3: true, c4: true, c5: true, c6: true },
      critical_error: false,
      score_evidence: {},
      evidence: [],
      notes: [],
    });
    const ifInput: JudgeInput = {
      questionId: if028.id,
      task: if028.promptTemplate,
      dimension: if028.dimension,
      requirements: if028.requirements!,
      candidateAnswer: {},
      rawModelOutput: badText,
      outputMetadata: { finishReason: 'stop', truncated: false, containsCodeBlock: false, containsFinalConclusion: false, outputLength: badText.length, outputTokens: 30, inputTokens: 20, maxTokens: 0, incomplete: false },
    };
    const res = await runTieredJudge(ifInput, baseOptions);
    expect(res.finalJudge.verifiedChecklistChecks?.c6.passed).toBe(false);
    expect(res.finalJudge.rubricChecks?.c6).toBe(false);
    expect(computeJudgeScore(res.finalJudge)).toBeLessThan(100);
  });

  it('tightens shouldEscalate so non-code dimensions and no_bug tasks never escalate for missing runtimeTests', () => {
    const okResult = {
      verdict: 'correct' as const,
      bugDetection: 1,
      rootCause: 1,
      patchCorrectness: 1,
      patchCompleteness: 1,
      scopeDiscipline: 1,
      outputCompleteness: 1,
      confidence: 0.95,
      needsEscalation: false,
      evidence: [],
      notes: [],
      judgeModel: 'kimi-k3.1-pro',
      latencyMs: 10,
      tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    };
    const meta = { finishReason: 'stop' as const, truncated: false, containsCodeBlock: true, containsFinalConclusion: false, outputLength: 50, outputTokens: 10, inputTokens: 10, maxTokens: 0, incomplete: false };
    expect(shouldEscalate(okResult, { questionId: 'AW-1', task: 't', dimension: 'agent_workflow', requirements: [], candidateAnswer: {}, outputMetadata: meta }, 0.85)).toBe(false);
    expect(shouldEscalate({ ...okResult, verdict: 'incorrect' }, { questionId: 'NB-1', task: 't', dimension: 'program', expectedVerdict: 'no_bug', sourceCode: 'function f(){}', requirements: [], candidateAnswer: {}, outputMetadata: meta }, 0.85)).toBe(false);
    expect(shouldEscalate(okResult, { questionId: 'FIX-1', task: 't', dimension: 'program', expectedVerdict: 'fix', sourceCode: 'function f(){}', requirements: [], candidateAnswer: {}, outputMetadata: meta }, 0.85)).toBe(true);
  });

  it('retains majority rubricChecks and non-empty aggregated scoreEvidence in runJudgeEnsemble (K=3)', async () => {
    const checklistInput: JudgeInput = {
      questionId: 'ENS-1',
      dimension: 'hallucination_resistance',
      task: 'check',
      candidateAnswer: {},
      rawModelOutput: 'Part A only.',
      outputMetadata: { finishReason: 'stop', truncated: false, containsCodeBlock: false, containsFinalConclusion: false, outputLength: 12, outputTokens: 5, inputTokens: 5, maxTokens: 0, incomplete: false },
      requirements: {
        reviewedRubric: {
          version: '6.1',
          scoreMode: 'checklist_v1',
          criteria: [
            { id: 'c1', weight: 0.5, checks: [{ id: 'a', description: 'a' }] },
            { id: 'c2', weight: 0.5, checks: [{ id: 'b', description: 'b' }] },
          ],
          criticalErrors: [],
        },
      } as unknown as JudgeInput['requirements'],
    };

    const mk = (a: boolean, b: boolean, verdict: 'correct' | 'partial', quote?: string) => ({
      content: JSON.stringify({
        verdict,
        confidence: 0.95,
        needs_escalation: false,
        check_results: { a, b },
        critical_error: false,
        score_evidence: b ? {} : { b: { kind: 'omission', explanation: quote ?? 'b missing' } },
        evidence: [verdict],
        notes: [],
      }),
      finishReason: 'stop',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    } as ModelResponse);

    vi.mocked(callModel)
      .mockResolvedValueOnce(mk(true, true, 'correct'))
      .mockResolvedValueOnce(mk(true, false, 'partial', 'Run 2: b absent'))
      .mockResolvedValueOnce(mk(true, false, 'partial', 'Run 3: b absent'));

    const res = await runJudgeEnsemble(checklistInput, baseOptions, 3);
    expect(res.finalJudge.verdict).toBe('partial');
    expect(res.finalJudge.rubricChecks).toEqual({ a: true, b: false });
    expect(res.finalJudge.scoreEvidence?.b?.explanation).toBe('Run 2: b absent');
    expect(res.finalJudge.ensembleDecisions).toHaveLength(3);
    expect(res.finalJudge.ensembleDecisions?.[0].rubricChecks).toEqual({ a: true, b: true });
    expect(res.finalJudge.ensembleDecisions?.[1].rubricChecks).toEqual({ a: true, b: false });
  });

  it('omits fixed total output caps and implicit reasoning budgets under judge_json_unbounded_v1 and rejects truncated JSON', async () => {
    mockJudgeResponse('{"verdict":"correct","factuality":1,"confidence":0.95,"needs_escalation":false,"evidence":[],"notes":[]}');
    await runTieredJudge(
      {
        questionId: 'UNB-1',
        dimension: 'hallucination_resistance',
        task: 't',
        requirements: [],
        candidateAnswer: {},
        rawModelOutput: 'ok',
        outputMetadata: { finishReason: 'stop', truncated: false, containsCodeBlock: false, containsFinalConclusion: false, outputLength: 2, outputTokens: 1, inputTokens: 1, maxTokens: 0, incomplete: false },
      },
      baseOptions,
    );
    const callArg = vi.mocked(callModel).mock.calls[0][0];
    expect(callArg.params.outputLimitPolicy).toBe('provider-context');
    expect(callArg.params.maxTokens).toBeUndefined();

    const wire = JSON.parse(finalizeRequestBody(
      { model: 'kimi-k3.1-pro', messages: [], max_tokens: 16000, thinking_budget: 2048 },
      callArg.params,
      callArg.constraints,
    )) as Record<string, unknown>;
    expect(wire.max_tokens).toBeUndefined();
    expect(wire.max_completion_tokens).toBeUndefined();
    expect(wire.n_predict).toBeUndefined();
    expect(wire.thinking_budget).toBeUndefined();

    mockJudgeResponse('{"verdict":"correct","factuality":1');
    await expect(
      runTieredJudge(
        {
          questionId: 'TRUNC-1',
          dimension: 'hallucination_resistance',
          task: 't',
          requirements: [],
          candidateAnswer: {},
          rawModelOutput: 'ok',
          outputMetadata: { finishReason: 'stop', truncated: false, containsCodeBlock: false, containsFinalConclusion: false, outputLength: 2, outputTokens: 1, inputTokens: 1, maxTokens: 0, incomplete: false },
        },
        baseOptions,
      ),
    ).rejects.toThrow(/JUDGE_INVALID_JSON/);
  });

  it('prevents false shouldEscalate on correct no_bug answers and truncated candidate outputs, filters auxiliary fences in diff, and forwards traceDirectory=false', async () => {
    const cleanJudge = {
      verdict: 'correct' as const,
      confidence: 0.96,
      needsEscalation: false,
      bugDetection: 1,
      rootCause: 1,
      patchCorrectness: 1,
      patchCompleteness: 1,
      scopeDiscipline: 1,
      outputCompleteness: 1,
      judgeModel: 'kimi',
      evidence: [],
      notes: [],
      latencyMs: 10,
      tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    };
    const noBugInput: JudgeInput = {
      questionId: 'NB-AUDIT-1',
      dimension: 'program',
      task: 'Inspect code',
      expectedVerdict: 'no_bug',
      requirements: [],
      candidateAnswer: { verdict: 'no_bug' },
      rawModelOutput: 'No bug.',
      outputMetadata: { finishReason: 'length', truncated: true, containsCodeBlock: false, containsFinalConclusion: true, outputLength: 7, outputTokens: 3, inputTokens: 3, maxTokens: 0, incomplete: true },
    };
    expect(shouldEscalate(cleanJudge, noBugInput, 0.85)).toBe(false);
    expect(shouldEscalate(cleanJudge, { ...noBugInput, candidateAnswer: { verdict: 'fix' } }, 0.85)).toBe(true);

    const multiBlock = [
      '```bash',
      'npm test',
      '```',
      '```js',
      'export function add(a, b) { return a + b; }',
      '```',
    ].join('\n');
    expect(extractCandidateCodeForDiff({ candidateAnswer: {}, rawModelOutput: multiBlock })).toBe('export function add(a, b) { return a + b; }');

    mockJudgeResponse('{"verdict":"correct","factuality":1,"confidence":0.95,"needs_escalation":false,"evidence":[],"notes":[]}');
    await runTieredJudge(
      {
        questionId: 'PRIV-JUDGE-TRACE',
        dimension: 'hallucination_resistance',
        task: 't',
        requirements: [],
        candidateAnswer: {},
        rawModelOutput: 'ok',
        outputMetadata: { finishReason: 'stop', truncated: false, containsCodeBlock: false, containsFinalConclusion: false, outputLength: 2, outputTokens: 1, inputTokens: 1, maxTokens: 0, incomplete: false },
      },
      { ...baseOptions, traceDirectory: false },
    );
    expect(vi.mocked(callModel).mock.calls.at(-1)?.[0].traceDirectory).toBe(false);
  });
});
