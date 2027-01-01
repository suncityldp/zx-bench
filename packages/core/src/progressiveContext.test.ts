import { describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@zxbench/types';
import { candidateQuestionPrompt } from './execution/budget.js';
import { callModel } from './model/caller.js';
import { buildCitationRevision, EVIDENCE_CITATIONS_VERSION, buildEvidenceExam, buildEvidenceFieldsRevision, EVIDENCE_FIELDS_VERSION } from './evaluationLab/evidenceExam/index.js';
import { buildProgressiveHistory } from './progressiveContext.js';

describe('progressive official-run context', () => {
  const parts = buildEvidenceExam().parts.filter(part => part.groupId === 'DX3-01');
  const scenarios = parts.map(part => ({
    id: part.id, category: 'ultra_progressive_exam', dimension: part.dimension,
    promptTemplate: part.question.messages[0].content,
    requirements: { groupId: part.groupId, partNumber: part.number, questionHash: part.question.questionHash },
  })) as Scenario[];

  it('carries frozen prior question and committed answer, not a grading hint', () => {
    const results = new Map([['DX3-01-P1', {
      modelOutput: 'draft\n{"item":"result","answer":{"value":1}}\ntruncated {',
    }]]);
    expect(buildProgressiveHistory(scenarios[1], scenarios, results)).toEqual([
      { role: 'user', content: scenarios[0].promptTemplate.replace('时限300秒', '时限3600秒') },
      { role: 'assistant', content: '{"item":"result","answer":{"value":1}}' },
    ]);
  });

  it('sends only earlier questions and submitted answers across all four reasoning-model requests', async () => {
    const answers = parts.map((part, i) => JSON.stringify({ item: part.items[0].key, answer: { value: i } }));
    const results = new Map(parts.map((part, i) => [part.id, {
      modelOutput: `PRIVATE_DRAFT\n${answers[i]}\ntruncated {`,
      environmentError: i === 1, reasoningContent: 'PRIVATE_DB', reasoning_content: 'PRIVATE_API',
      reasoning: 'PRIVATE_ALT', feedback: 'PRIVATE_GRADER',
    }]));
    const fetchMock = vi.fn().mockImplementation(async () => new Response(
      'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    ));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const expected: { role: string; content: string }[] = [];
      for (const [i, current] of scenarios.entries()) {
        const userPrompt = candidateQuestionPrompt(current);
        await callModel({
          config: { id: 'test', name: 'Qwen4-35B-A3B', provider: 'local', baseUrl: 'http://127.0.0.1:1/v1',
            defaultParams: {}, reasoningModel: true },
          params: { outputLimitPolicy: 'provider-context' }, userPrompt, stream: true,
          priorMessages: buildProgressiveHistory(current, scenarios, results),
        });
        const { body } = fetchMock.mock.calls[i][1];
        expected.push({ role: 'user', content: userPrompt });
        expect(JSON.parse(body).messages.filter((m: { role: string }) => m.role !== 'system')).toStrictEqual(expected);
        expect(body).not.toContain('PRIVATE_');
        expected.push({ role: 'assistant', content: i === 1 ? '本问未提交完整答案。' : answers[i] });
      }
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fails closed if a previous turn has not completed', () => {
    expect(() => buildProgressiveHistory(scenarios[1], scenarios, new Map())).toThrow('Missing frozen prior part');
  });

  it('carries the batch quantity representation to the next part only when frozen with it', () => {
    const series = buildEvidenceExam().parts.filter(p => p.groupId === 'DX3-10');
    const rows = series.slice(0,2).map(p => {
      const revised = buildEvidenceFieldsRevision(p)!;
      return {
        id:p.id, category:'ultra_progressive_exam', dimension:p.dimension, scenarioVersion:EVIDENCE_FIELDS_VERSION,
        promptTemplate:revised.question.messages[0].content,
        requirements:{groupId:p.groupId,partNumber:p.number,questionHash:revised.question.questionHash},
      } as Scenario;
    });
    const results = new Map([[rows[0].id,{modelOutput:'{"item":"result","answer":{}}'}]]);
    expect(buildProgressiveHistory(rows[1],rows,results)[0].content).toContain('quantities 是以子批次编号为键');
    rows[0].promptTemplate = series[0].question.messages[0].content;
    expect(() => buildProgressiveHistory(rows[1],rows,results)).toThrow('Progressive paper drift');
  });

  it('retains the new source policy only for the matching prior snapshot', () => {
    const parts = buildEvidenceExam().parts.filter(p=>p.groupId==='DX3-07');
    const rows = parts.map(p=>{
      const revision = buildCitationRevision(p);
      const frozen = revision ?? p;
      return {
        id:p.id, category:'ultra_progressive_exam', dimension:p.dimension,
        scenarioVersion:revision ? EVIDENCE_CITATIONS_VERSION : '1.1.0',
        promptTemplate:frozen.question.messages[0].content,
        requirements:{groupId:p.groupId,partNumber:p.number,questionHash:frozen.question.questionHash},
      } as Scenario;
    });
    const answers = new Map(rows.slice(0,3).map(p=>[p.id,{modelOutput:'{"item":"result","answer":{}}'}]));
    expect(buildProgressiveHistory(rows[3],rows,answers)[4].content).toContain('引用范围');
    rows[2].scenarioVersion=EVIDENCE_FIELDS_VERSION;
    expect(()=>buildProgressiveHistory(rows[3],rows,answers)).toThrow('Progressive paper drift');
  });

  it('normalizes the prior message without changing its frozen definition', () => {
    const frozenPrior = {
      ...scenarios[0],
      promptTemplate: scenarios[0].promptTemplate.replace('时限300秒', '时限180秒'),
      requirements: { ...scenarios[0].requirements, questionHash: 'legacy-time-limit-hash' },
    } as Scenario;
    const frozenScenarios = [frozenPrior, ...scenarios.slice(1)];
    const results = new Map([['DX3-01-P1', {
      modelOutput: '{"item":"result","answer":{"value":1}}',
    }]]);

    expect(buildProgressiveHistory(frozenScenarios[1], frozenScenarios, results)).toEqual([
      { role: 'user', content: frozenPrior.promptTemplate.replace('时限180秒', '时限3600秒') },
      { role: 'assistant', content: '{"item":"result","answer":{"value":1}}' },
    ]);
  });

  it('still fails closed if a historical prompt has non-time-limit drift', () => {
    const frozenPrior = {
      ...scenarios[0],
      promptTemplate: scenarios[0].promptTemplate.replace('时限300秒', '时限180秒').replace('订单O-42', '订单O-43'),
      requirements: { ...scenarios[0].requirements, questionHash: 'unrelated-drift-hash' },
    } as Scenario;
    const frozenScenarios = [frozenPrior, ...scenarios.slice(1)];
    const results = new Map([['DX3-01-P1', {
      modelOutput: '{"item":"result","answer":{"value":1}}',
    }]]);

    expect(() => buildProgressiveHistory(frozenScenarios[1], frozenScenarios, results))
      .toThrow('Progressive paper drift: DX3-01-P1');
  });
});
