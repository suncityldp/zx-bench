import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { OutputMetadata, Scenario } from '@zxbench/types';
import { ultraBatchPartEvaluator } from './evaluators/ultraBatchPart.js';
import { buildEvidenceExam, buildHx303P3Revision, referenceOutput } from './evaluationLab/evidenceExam/index.js';

const scenario = (JSON.parse(readFileSync('data/scenarios/benchmark.json', 'utf8')) as Scenario[])
  .find(s => s.id === 'HX3-03-P3')!;
const paper = buildEvidenceExam();
const part = paper.parts.find(p => p.id === scenario.id)!;
const submissions = [
  {
    "item": "result",
    "answer": {
      "丁属于A": {
        "status": "determined",
        "value": false,
        "sources": [
          2
        ]
      },
      "戊应列入联合名册": {
        "status": "insufficient",
        "value": null,
        "sources": [
          3,
          4
        ]
      }
    }
  },
  {
    "item": "result",
    "answer": {
      "丁属于A": {
        "status": "determined",
        "value": false,
        "sources": [
          "S01",
          "S02"
        ]
      },
      "戊应列入联合名册": {
        "status": "determined",
        "value": false,
        "sources": [
          "S01",
          "S02",
          "S04"
        ]
      }
    }
  },
  {
    "item": "result",
    "answer": {
      "丁属于A": {
        "status": "determined",
        "value": "否：若名册A等于完整A组，丁未列名。",
        "sources": [
          "S01",
          "S02"
        ]
      },
      "戊应列入联合名册": {
        "status": "determined",
        "value": "否：戊没有被现有规则明确要求列入。",
        "sources": [
          "S01",
          "S02",
          "S03",
          "S04"
        ]
      }
    }
  }
] as const;
const grade = (output: string) => ultraBatchPartEvaluator.evaluate(scenario, output, {} as OutputMetadata);

describe('HX3-03-P3 frozen scoring, issue #23', () => {
  it('binds to the reported unchanged question and paper', () => {
    expect(part.question.questionHash).toMatch(/^6a0604b4da0a7fc4/);
    expect(paper.contractHash).toMatch(/^a589d8a2/);
  });

  it.each([
    [0, 29, '8.571429', 2, 7, 1, 1],
    [1, 0, '0', 0, 9, 2, 2],
    [2, 0, '0', 0, 10, 2, 2],
  ] as const)('replays reported output shape %s without changing its grade', async (i, score, earned, matched, submitted, status, content) => {
    const result = await grade(JSON.stringify(submissions[i]));
    expect(result).toMatchObject({ totalScore: score, deterministicScore: score, formatParseSuccess: true });
    expect(result.evidence).toContain(`PROGRESSIVE_PART: earned=${earned}/30`);
    expect(result.evidence).toContain(`PROGRESSIVE_EXACT: result, matched=${matched}, expected=7, submitted=${submitted}, statusMismatches=${status}, contentMismatches=${content}`);
  });

  it('keeps the original reference at 30/30', async () => {
    const result = await grade(referenceOutput(part));
    expect(result.totalScore).toBe(100);
    expect(result.evidence).toContain('PROGRESSIVE_PART: earned=30/30');
  });
});

describe('HX3-03-P3 new question binding', () => {
  const revisedPart = buildHx303P3Revision(part);
  const revised: Scenario = {
    ...scenario,
    scenarioVersion: '1.2.0',
    promptTemplate: revisedPart.question.messages[0].content,
    requirements: { ...scenario.requirements, questionHash: revisedPart.question.questionHash },
  };

  it('scores a valid response without changing the legacy scoring contract', async () => {
    expect(revisedPart.question.questionHash).not.toBe(part.question.questionHash);
    expect(referenceOutput(revisedPart)).toEqual(referenceOutput(part));
    expect(await ultraBatchPartEvaluator.evaluate(revised, referenceOutput(part), {} as OutputMetadata))
      .toMatchObject({ totalScore: 100, formatParseSuccess: true });
    expect(await ultraBatchPartEvaluator.evaluate(revised, JSON.stringify(submissions[0]), {} as OutputMetadata))
      .toMatchObject({ totalScore: 29 });
  });

  it('isolates mismatched version bindings rather than recording a measured zero', async () => {
    for (const invalid of [
      { ...revised, requirements: scenario.requirements },
      { ...revised, promptTemplate: scenario.promptTemplate },
      { ...scenario, requirements: revised.requirements },
    ]) {
      expect(await ultraBatchPartEvaluator.evaluate(invalid, referenceOutput(part), {} as OutputMetadata))
        .toMatchObject({ environmentError: true, humanReviewRequired: true });
    }
  });
});
