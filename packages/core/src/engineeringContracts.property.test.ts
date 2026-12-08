import { describe, expect, it } from 'vitest';
import type { EvalConstraints, ModelParams, Scenario } from '@zxbench/types';
import { finalizeRequestBody, requestWireEvidence } from './model/requestEvidence.js';
import { DEFAULT_EVALUATION_TIME_LIMIT_MS, resolveCallTimeBudget } from './model/timeBudget.js';
import { inspectMeasurement, summarizeMeasurements } from './report/measurement.js';
import { classifyEngineeringFailure, computeDifficultyWeightedDimAvgs, computeWeightedTotal, createDimAvgExclusionStats, normalizeDimension } from './scoring.js';
import { createBenchmarkPack, verifyBenchmarkPack, snapshotHash } from './contracts/pack.js';
import { summarizeReliability, type TrialEvent } from './evaluationLab/reliability.js';

const caps = ['max_tokens', 'max_completion_tokens', 'max_output_tokens', 'n_predict'];
const wrappers = ['extra_body', 'extraBody'];
const params = {} as ModelParams;

function seedRandom(seed: number) {
  return (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * max);
  };
}

describe('historical request and deadline contracts', () => {
  it('removes caps through both wrappers, preserves opaque user fields, and keeps the explicit minimum', () => {
    const rand = seedRandom(0xcab5);
    for (let trial = 0; trial < 240; trial++) {
      const cap = rand(131_072) + 1;
      const runCap = rand(131_072) + 1;
      const original = Object.fromEntries(caps.map(key => [key, rand(50_000)]));
      const opaque = { tools: [{ inputSchema: { ...original } }], messages: [{ content: String(cap) }], thinking_budget: cap };
      const path = Array.from({ length: trial % 9 }, () => wrappers[rand(wrappers.length)]);
      const body = path.reduceRight<Record<string, unknown>>((child, key) => ({ ...original, [key]: child }), { ...original, ...opaque });
      const baseline = path.reduceRight<Record<string, unknown>>((child, key) => ({ [key]: child }), opaque);
      const constraints = { maxTotalTokens: runCap, maxReasoningTokens: cap } as EvalConstraints;
      const unbounded = finalizeRequestBody(structuredClone(body), { ...params, maxTokens: cap }, constraints);
      expect(JSON.parse(unbounded)).toEqual(baseline);
      expect(requestWireEvidence(unbounded, params, constraints, 1).capObservations).toEqual([]);
      const explicit = { ...params, outputLimitPolicy: 'explicit-cap', maxTokens: cap } as const;
      const wire = finalizeRequestBody(structuredClone(body), explicit, constraints);
      expect(JSON.parse(wire)).toEqual({ ...baseline, max_tokens: Math.min(cap, runCap) });
      expect(requestWireEvidence(wire, explicit, constraints, 1).fixedCaps).toEqual({ max_tokens: Math.min(cap, runCap) });
      expect(JSON.parse(finalizeRequestBody(structuredClone(body), { ...params, outputLimitPolicy: 'legacy-fixed' }))).toEqual(body);
    }
  });

  it('checks all 128 timer ownership and override combinations, including the sixty-minute scenario policy', () => {
    const values = [undefined, 1, 600_000, DEFAULT_EVALUATION_TIME_LIMIT_MS];
    for (const run of values) for (const hard of values) for (const model of values) for (const external of [false, true]) {
      const outcome = resolveCallTimeBudget(
        { hardTimeLimitMs: run } as EvalConstraints, { ...params, hardTimeoutMs: hard, timeout: model }, external,
      );
      const expected = external ? null : run === undefined ? hard ?? model ?? 600_000 : Math.min(run, hard ?? run);
      expect(outcome.effectiveLimitMs).toBe(expected);
      expect(outcome.timerOwner).toBe(external ? 'external' : 'caller');
    }
  });
});

describe('historical scoring boundaries', () => {
  it('keeps model budget failures counted and isolates genuine engineering failures over generated banks', () => {
    const rand = seedRandom(0x607fc);
    for (let trial = 0; trial < 100; trial++) {
      const good = Array.from({ length: rand(20) + 1 }, (_, i) => ({
        scenarioId: `measured-${i}`, dimension: i % 2 ? 'program' : 'code_repair',
        totalScore: rand(101), modelOutput: 'answer',
      }));
      const zeroes = ['HARD_TIME_LIMIT: 60000', 'REASONING_TOKEN_BUDGET: 9000'].map((marker, i) => ({
        scenarioId: `zero-${i}`, dimension: 'program', totalScore: 0, modelOutput: '', evidence: [marker],
      }));
      const failures = [
        { ...zeroes[0], scenarioId: 'environment', environmentError: true, totalScore: rand(101) },
        { ...zeroes[1], scenarioId: 'judge', evidence: ['JUDGE_UNAVAILABLE: pending'], totalScore: rand(101) },
      ];
      const stats = createDimAvgExclusionStats();
      const result = computeDifficultyWeightedDimAvgs([...good, ...zeroes, ...failures], new Map(), undefined, undefined, stats);
      expect(result.get('program')).toBeCloseTo(good.reduce((sum, row) => sum + row.totalScore, 0) / (good.length + zeroes.length), 10);
      expect(stats.excludedTotal).toBe(failures.length);
      expect([...stats.excludedByDimension]).toEqual([['program', failures.length]]);
      expect(zeroes.map(classifyEngineeringFailure)).toEqual([null, null]);
    }
  });

  it('bounds positive weighted means and rejects invalid overrides and prototype-shaped dimension IDs', () => {
    const rand = seedRandom(0x500053);
    const unknown = ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf'];
    for (const key of unknown) {
      expect(normalizeDimension(key)).toBe(key);
      expect(() => computeWeightedTotal(new Map([[key, 80]]))).toThrow('unknown dimension');
      const row = [{ scenarioId: 'historical', dimension: 'program', totalScore: 40 }];
      const lookup = new Map([['historical', key]]);
      expect(computeDifficultyWeightedDimAvgs(row, lookup, lookup).get('program')).toBe(40);
    }
    for (let trial = 0; trial < 160; trial++) {
      const rows = Array.from({ length: rand(8) + 1 }, (_, i) => ({ scenarioId: String(i), dimension: 'program', totalScore: rand(101) }));
      const overrides = new Map(rows.map(row => [row.scenarioId, (rand(10) + 1) / 2]));
      const min = Math.min(...rows.map(row => row.totalScore));
      const max = Math.max(...rows.map(row => row.totalScore));
      const weighted = computeDifficultyWeightedDimAvgs(rows, new Map(), undefined, overrides).get('program')!;
      expect(weighted).toBeGreaterThanOrEqual(min - 1e-10);
      expect(weighted).toBeLessThanOrEqual(max + 1e-10);
      for (const illegal of [-(rand(9) + 1), 0, Infinity, NaN]) {
        const bad = new Map(overrides).set(rows[0].scenarioId, illegal);
        expect(() => computeDifficultyWeightedDimAvgs(rows, new Map(), undefined, bad)).toThrow('invalid weight override');
      }
    }
  });

  it('preserves missing, timeout, infrastructure and grading attribution under both evidence encodings', () => {
    for (const score of [0, 20, 59, 60, 99, 100]) {
      for (const modelOutput of ['', ' ', 'answer']) {
        for (const encoded of [false, true]) {
          const base = { scenarioId: 'id', totalScore: score, modelOutput };
          const evidence = (marker: string) => encoded ? JSON.stringify([marker]) : [marker];
          const infrastructure = inspectMeasurement({ ...base, evidence: evidence('ENVIRONMENT_ERROR: fixture') });
          const ungraded = inspectMeasurement({ ...base, environmentError: true, evidence: evidence('JUDGE_UNAVAILABLE: pending') });
          const missing = inspectMeasurement({ ...base, evidence: evidence('RESULT_MISSING') });
          const timeout = inspectMeasurement({ ...base, outputMetadata: { generationDiagnostics: [{ stopSource: 'hard_timeout' }] } });
          expect(infrastructure).toMatchObject({ state: 'environment_error', measured: false, fullSuccess: null });
          expect(ungraded).toMatchObject({ state: 'scoring_unmeasured', measured: false, fullSuccess: null });
          expect(missing).toMatchObject({ state: 'missing', measured: false, needsCandidateGeneration: true });
          expect(timeout).toMatchObject({ state: 'task_failed', kind: 'timeout', measured: true, fullSuccess: false });
          for (const deliveryStatus of ['pass', 'fail', 'unmeasured']) {
            const deadlineOnly = inspectMeasurement({ ...base, modelOutput: 'answer', outputMetadata: {
              evaluationAudit: { criterionResults: [{ id: 'hard_time_limit', status: deliveryStatus }] },
            } });
            expect(deadlineOnly.fullSuccess).not.toBe(true);
          }
        }
      }
    }
  });

  it('preserves candidate cost under Judge-only replacement and retains planned denominators', () => {
    const rand = seedRandom(0xbb2ef);
    for (let i = 0; i < 100; i++) {
      const plan = [{ scenarioId: 'q', family: 'f', trials: rand(20) + 1 }];
      const first: TrialEvent = {
        id: 'original', scenarioId: 'q', trial: 1, protocolHash: 'a'.repeat(64), kind: 'independent',
        candidateHash: 'saved-answer', strictPass: null, environmentError: false, modelMs: rand(9000), judgeMs: rand(800), outputTokens: rand(9000),
      };
      const review: TrialEvent = {
        ...first, id: 'review', kind: 'judge_only', replaces: first.id, strictPass: true,
        modelMs: 0, outputTokens: 0, judgeMs: rand(600),
      };
      const result = summarizeReliability(plan, [first, review]);
      expect(result).toMatchObject({
        expected: plan[0].trials, measured: 1, passed: 1, deliveredSuccessRate: 1 / plan[0].trials,
        totalModelMs: first.modelMs, totalOutputTokens: first.outputTokens, totalJudgeMs: first.judgeMs + review.judgeMs,
      });
      for (const drift of [{ candidateHash: 'substitute' }, { environmentError: true, strictPass: null }, { modelMs: 1 }, { outputTokens: 1 }]) {
        expect(() => summarizeReliability(plan, [first, { ...review, ...drift }])).toThrow('Judge-only cannot change');
      }
      expect(summarizeMeasurements([], plan[0].trials)).toMatchObject({ missing: plan[0].trials, effectiveCoverage: 0 });
    }
  });
});

it('freezes generated packs independently of input order and rejects every covered change to the frozen record', () => {
  const rand = seedRandom(0x96cc);
  const fields = ['promptTemplate', 'gradingHints', 'scenarioHash', 'requirements', 'toolSchema'] as const;
  for (let i = 0; i < 90; i++) {
    const fixture = {
      id: 'base', promptTemplate: `prompt-${rand(10000)}`, gradingHints: `hint-${rand(10000)}`, scenarioHash: String(i),
      requirements: { expected: { alpha: rand(100), beta: rand(100) } },
      toolSchema: [{ name: `tool-${rand(100)}` }, { name: 'second' }],
    };
    const source = [fixture, { ...fixture, id: 'appendix' }] as unknown as Scenario[];
    const pack = createBenchmarkPack(source);
    expect(createBenchmarkPack([...source].reverse()).hash).toBe(pack.hash);
    expect(snapshotHash({ beta: 2, alpha: 1 })).toBe(snapshotHash({ alpha: 1, beta: 2 }));
    verifyBenchmarkPack(pack);
    fixture.promptTemplate += ' changed after freezing';
    verifyBenchmarkPack(pack);
    for (const field of fields) {
      const changed = structuredClone(pack);
      Object.assign(changed.scenarios[0], { [field]: { corrupt: field } });
      expect(() => verifyBenchmarkPack(changed)).toThrow('integrity check failed');
    }
    expect(() => createBenchmarkPack([source[0], source[0]])).toThrow('Duplicate scenario IDs');
  }
});
