import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EvalRunConfig, ModelConfig, Scenario } from '@zxbench/types';
import { orchestrateEvaluation } from './orchestrator.js';
import { buildEvidenceExam, referenceOutput } from './evaluationLab/evidenceExam/index.js';
import { classifyEngineeringFailure } from './scoring.js';
import { candidateQuestionPrompt } from './execution/budget.js';
import { registerEvaluator } from './evaluators/index.js';
import { instructionChecklistEvaluator } from './evaluators/instructionChecklist.js';
import {reviewedInstructionEvaluator} from './evaluators/reviewedInstructionsV7.js';
import { legacyHallucinationResistanceEvaluator } from './evaluators/hallucinationResistance.js';
import { ultraBatchPartEvaluator } from './evaluators/ultraBatchPart.js';

registerEvaluator(ultraBatchPartEvaluator);
registerEvaluator(instructionChecklistEvaluator);
registerEvaluator(reviewedInstructionEvaluator);
registerEvaluator(legacyHallucinationResistanceEvaluator);

const bank = JSON.parse(readFileSync('data/scenarios/benchmark.json', 'utf8')) as Scenario[];
const model = { id: 'candidate', name: 'candidate', baseUrl: 'https://example.invalid', defaultParams: { timeout: 600_000 } } as ModelConfig;
const config = { judgeEnabled: false, safetyCheckEnabled: false, structuredOutputEnabled: true } as EvalRunConfig;
const scenarios = ['HX3-03-P2', 'HX3-03-P3', 'HX3-03-P4', 'HX3-04-P3', 'HX3-04-P4', 'HX3-05-P1'];
const part = (id: string) => buildEvidenceExam().parts.find(p => p.id === id)!;
const getScenario = (id: string) => bank.find(s => s.id === id)!;
const evaluate = (id: string, hardTimeLimitMs?: number) =>
  orchestrateEvaluation({ scenario: getScenario(id), modelConfig: model, modelParams: model.defaultParams,
    evalConfig: config, constraints: hardTimeLimitMs ? { hardTimeLimitMs } : undefined });

const encode = (delta: object, finish_reason?: string) =>
  new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
const answer = (content: string, reasoning?: string) => new Response(new ReadableStream({
  start(controller) {
    if (reasoning) controller.enqueue(encode({ reasoning_content: reasoning }));
    controller.enqueue(encode({ content }, 'stop'));
    controller.close();
  },
}));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Issue #20 offline replay', () => {
  it.each(scenarios)('scores the unchanged reference for screenshot question %s', async id => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(referenceOutput(part(id)))));
    const result = await evaluate(id);
    expect(result).toMatchObject({ totalScore: 100, formatParseSuccess: true, environmentError: false });
    expect(result.evidence).toContainEqual(expect.stringContaining('PROGRESSIVE_RECORDS: submitted=1/1'));
    expect(result.evidence).toContain(`PROGRESSIVE_ITEM: result, submitted=true, earned=${part(id).points}/${part(id).points}`);
  });

  it('accepts formatting permitted by the record parser and keeps separate reasoning out of the grader', async () => {
    const id = 'HX3-03-P2';
    const reference = referenceOutput(part(id));
    const multiline = JSON.stringify(JSON.parse(reference), null, 2);
    const fabricatedThinking = reference.replace('"determined"', '"conflict"');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(`\`\`\`json\n${multiline}\n\`\`\``, fabricatedThinking)));
    const result = await evaluate(id);
    expect(result).toMatchObject({ totalScore: 100, formatParseSuccess: true, reasoningContent: fabricatedThinking });
    expect(result.modelOutput).toContain(multiline);
    expect(result.modelOutput).not.toContain(fabricatedThinking);
  });

  it('distinguishes an undecidable membership from a fabricated assertion using the original S03 evidence', async () => {
    const output = (value: boolean | null) => JSON.stringify({ item: 'result', answer: {
      丁: { status: 'determined', value: true, sources: ['S03'] },
      己: value === null ? { status: 'insufficient', value: null, sources: [] }
        : { status: 'determined', value, sources: ['S03'] },
    } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(answer(output(null)))
      .mockResolvedValueOnce(answer(output(false))));
    expect((await evaluate('HX3-03-P2')).totalScore).toBe(100);
    expect((await evaluate('HX3-03-P2')).totalScore).toBe(50);
  });

  it.each([
    ['no record envelope', '仅有自然语言，缺少题目要求的提交记录', false],
    ['fabricated record', '{"item":"result","answer":{"编造":"S99 未在题面出现"}}', true],
  ])('keeps a measured zero for %s while recording format status', async (_name, output, valid) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(output)));
    const result = await evaluate('HX3-03-P2');
    expect(result).toMatchObject({ totalScore: 0, formatParseSuccess: valid, environmentError: false });
    expect(classifyEngineeringFailure(result)).toBeNull();
  });

  it('normalizes every legacy progressive header without changing questions or source text', () => {
    const progressive = bank.filter(s => s.category === 'ultra_progressive_exam');
    expect(progressive.length).toBeGreaterThan(0);
    for (const scenario of progressive) {
      const [frozenHeader, ...frozenBody] = scenario.promptTemplate.split('\n');
      const [header, ...body] = candidateQuestionPrompt(scenario).split('\n');
      expect(header, scenario.id).toBe(frozenHeader.replace(/时限\d+秒/, '时限3600秒'));
      expect(header, scenario.id).toContain('时限3600秒');
      expect(body, scenario.id).toEqual(frozenBody);
    }
  });

  it.each([
    [undefined, 'HX3-05-P1'],
    [600_000, 'HX3-03-P2'],
    [1_200_000, 'HX3-03-P3'],
    [1_800_000, 'IF-CN-002'],
    [7_200_000, 'HX3-03-P4'],
  ] as const)('applies a 60-minute deadline for stored cap %s and question %s', async (cap, id) => {
    vi.useFakeTimers();
    const fetch = vi.fn((_url, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetch);
    let settled = false;
    const pending = evaluate(id, cap).then(result => { settled = true; return result; });
    await vi.advanceTimersByTimeAsync(3_599_999);
    expect(settled).toBe(false);
    const request = fetch.mock.calls[0][1];
    expect(request).toHaveProperty('dispatcher');
    const prompt = JSON.parse(request.body as string).messages.at(-1).content;
    if (id.startsWith('HX3')) {
      expect(prompt.split('\n')[0]).toContain('时限3600秒');
      expect(getScenario(id).promptTemplate.split('\n')[0]).not.toContain('时限3600秒');
    }
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(result).toMatchObject({ totalScore: 0, reasoningLimitExceeded: true,
      outputMetadata: { candidateHardTimeLimitMs: 3_600_000 } });
    expect(result.evidence[0]).toContain('after 3600000ms');
    expect(classifyEngineeringFailure(result)).toBeNull();
  });

  it('scores a complete record from an active stream and ignores an incomplete revision at the full-hour deadline', async () => {
    vi.useFakeTimers();
    const id = 'HX3-03-P2';
    const reference = referenceOutput(part(id));
    const transcript = `${reference}\n{"item":"result","answer":`;
    let heartbeat: ReturnType<typeof setInterval>;
    let finalRecord: ReturnType<typeof setTimeout>;
    const cancel = vi.fn(() => { clearInterval(heartbeat); clearTimeout(finalRecord); });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encode({ reasoning_content: 'private thinking' }));
        heartbeat = setInterval(() => controller.enqueue(encode({ reasoning_content: ' active work' })), 60_000);
        finalRecord = setTimeout(() => controller.enqueue(encode({ content: transcript })), 3_590_000);
      },
      cancel,
    }))));
    const pending = expect(evaluate(id, 1_800_000)).resolves.toMatchObject({
      modelOutput: transcript, totalScore: 100, reasoningLimitExceeded: true,
      outputMetadata: { incomplete: true }, environmentError: false,
      evidence: expect.arrayContaining([expect.stringContaining('incompleteTail=true')]),
    });
    await vi.advanceTimersByTimeAsync(3_600_000);
    await pending;
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('does not turn a provider HTTP timeout into a measured deadline zero', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Gateway Timeout', { status: 504 })));
    await expect(evaluate('HX3-03-P3', 1_800_000)).rejects.toThrow('Model API error 504');
  });

  it('keeps a failed factuality Judge answer for review and excludes the placeholder zero', async () => {
    const scenario = bank.find(s => s.dimension === 'hallucination_resistance'
      && (s.requirements as { reviewedRubric?: unknown }).reviewedRubric && s.grader === 'hallucination_resistance')!;
    const output = '仅凭已知资料，我无法核实该说法。';
    const request = vi.fn().mockResolvedValueOnce(answer(output))
      .mockImplementation(async () => new Response('Judge unavailable', { status: 503 }));
    vi.stubGlobal('fetch', request);
    const result = await orchestrateEvaluation({ scenario, modelConfig: model, modelParams: model.defaultParams,
      evalConfig: { ...config, judgeEnabled: true }, judgeOptions: { localModel: { ...model, name: 'judge' } } });
    expect(request.mock.calls.length).toBeGreaterThan(1);
    expect(result).toMatchObject({ modelOutput: output, totalScore: 0, environmentError: true, humanReviewRequired: true });
    expect(result.evidence).toContainEqual(expect.stringContaining('GRADING_UNAVAILABLE:'));
    expect(classifyEngineeringFailure(result)).toBe('scoring_unmeasured');
  });
});
