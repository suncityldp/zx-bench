import { describe, expect, it } from 'vitest';
import type { RunManifest, Scenario } from '@zxbench/types';
import {
  DIMENSION_WEIGHTS, SCORING_VERSION,
  computeDifficultyWeightedDimAvgs, computeWeightedTotal, createDimAvgExclusionStats,
  normalizeDimension, getJudgeWeights,
} from './scoring.js';
import { computeSourceQuestionDimAvgs } from './sourceQuestionScoring.js';
import { compareRunContracts, comparisonContract } from './contracts/comparison.js';

const workflow = 'agent_workflow';
const loop = 'agent_loop';
const source = { id: 'one', releaseId: 'frozen', dimension: loop, difficulty: 'easy', taskCount: 2, category: 'control' };
const bank = [
  { id: 'a', dimension: workflow, difficulty: 'hard' },
  { id: 'b0', dimension: loop, difficulty: 'adversarial', benchmarkSource: source },
  { id: 'b1', dimension: loop, difficulty: 'adversarial', benchmarkSource: source },
  { id: 'c', dimension: 'tool_cli_workflow', difficulty: 'hard' },
] as Scenario[];
const rows = bank.map(({ id, dimension }, i) => ({ scenarioId: id, dimension, totalScore: [100, 0, 60, 20][i] }));
const changeLabel = (dim: string) => dim === workflow ? loop : dim === loop ? workflow : dim;

describe('pooled workflow and loop scores', () => {
  it('has ten denominators with a single 11% workflow contribution and independent CLI', () => {
    expect(Object.keys(DIMENSION_WEIGHTS)).toHaveLength(10);
    expect(DIMENSION_WEIGHTS).not.toHaveProperty(loop);
    expect(DIMENSION_WEIGHTS[workflow]).toBe(0.11);
    expect(DIMENSION_WEIGHTS.tool_cli_workflow).toBe(0.07);
    const map = new Map(Object.keys(DIMENSION_WEIGHTS).map(k => [k, k === workflow ? 100 : 0]));
    expect(computeWeightedTotal(map)).toBe(11);
    // A pre-aggregated split mean has no source denominator and cannot be silently combined.
    expect(() => computeWeightedTotal(new Map([[workflow, 100], [loop, 0]]))).toThrow();
  });

  it('pools source units and preserves the frozen input labels, including swapped labels', () => {
    const before = JSON.stringify([bank, rows]);
    const scores = computeSourceQuestionDimAvgs(rows, bank);
    expect(scores.size).toBe(2);
    expect(scores.get(workflow)).toBeCloseTo((2 * 100 + 30) / 3, 10);
    expect(scores.get('tool_cli_workflow')).toBe(20);
    const swapped = bank.map(s => ({ ...s, dimension: changeLabel(s.dimension), benchmarkSource: s.benchmarkSource
      ? { ...s.benchmarkSource, dimension: changeLabel(s.benchmarkSource.dimension) } : undefined }));
    expect(computeSourceQuestionDimAvgs(rows.map(r => ({ ...r, dimension: changeLabel(r.dimension) })), swapped)).toEqual(scores);
    expect(JSON.stringify([bank, rows])).toBe(before);
    expect(getJudgeWeights(loop, 'agent_loop_trace').deterministic).toBe(0.9);
    expect(getJudgeWeights(workflow, 'agent_trace').deterministic).toBe(0.85);
  });

  it('preserves scoring when one source has one, two or three equivalent executions', () => {
    const variants = [1,2,3].map(n => {
      const tasks = [bank[0], ...Array.from({ length: n }, (_, i) => ({
        ...bank[1], id: 'r' + i, benchmarkSource: { ...bank[1].benchmarkSource!, taskCount: n },
      }))];
      return computeSourceQuestionDimAvgs(tasks.map(t => ({
        scenarioId: t.id, dimension: t.dimension, totalScore: t.id === 'a' ? 100 : 30,
      })), tasks).get(workflow);
    });
    expect(variants).toEqual([230 / 3,230 / 3,230 / 3]);
    expect(() => computeSourceQuestionDimAvgs([...rows, rows[1]], bank)).toThrow('Duplicate result');
    expect(() => computeSourceQuestionDimAvgs(rows, [...bank, bank[1]])).toThrow('Duplicate scenario');
  });

  it('reports incomplete and failed source groups in the pooled dimension without awarding zeroes', () => {
    const stats = createDimAvgExclusionStats();
    const incomplete = computeSourceQuestionDimAvgs(rows.slice(0, 2), bank, stats);
    expect(incomplete.get(workflow)).toBe(100);
    expect(stats.excludedByKind.get('incomplete_source')).toBe(2);
    expect(stats.excludedByDimension.get(workflow)).toBe(2);
    const failed = computeSourceQuestionDimAvgs(rows.map(r => ({ ...r, environmentError: r.scenarioId === 'b0' })), bank, stats);
    expect(failed.get(workflow)).toBe(100);
    expect(stats.excludedByDimension.get(workflow)).toBe(3);
    expect(stats.excludedByDimension.has(loop)).toBe(false);
  });

  it('applies the same pooling rule without source markers and without minimum loop quotas', () => {
    const weights = new Map(bank.map(s => [s.id, s.difficulty]));
    expect(computeDifficultyWeightedDimAvgs(rows, weights).get(workflow)).toBeCloseTo(350/7);
    expect(computeDifficultyWeightedDimAvgs([rows[1]], weights)).toEqual(new Map([[workflow, 0]]));
    expect(computeDifficultyWeightedDimAvgs([rows[0]], weights)).toEqual(new Map([[workflow, 100]]));
    expect(normalizeDimension('code_repair')).toBe('program');
    expect(normalizeDimension(loop)).toBe(workflow);
  });

  it('retains legacy fingerprint fields and refuses cross-version comparisons', () => {
    const frozen = { benchmarkPack: { scenarios: bank }, systemPromptHash:'p', toolSchemaHash:'t',
      config:{parallelism:1}, models:[{parameters:{}}], scorers:{version:'v'} } as unknown as RunManifest;
    const next = { ...frozen, scoringVersion: SCORING_VERSION };
    expect(comparisonContract(frozen).fields).not.toHaveProperty('scoringVersion');
    expect(comparisonContract(next).fingerprint).not.toBe(comparisonContract(frozen).fingerprint);
    expect(compareRunContracts(frozen,next)).toMatchObject({status:'different',differences:['scoringVersion']});
    expect(compareRunContracts(next,next).status).toBe('comparable');
    expect(compareRunContracts(next,{...next,scoringVersion:'unknown'}).status).toBe('unverified');
  });
});
