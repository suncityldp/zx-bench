import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { createBenchmarkPack } from '@zxbench/core';
import { computeRunSummaryStats } from '../reportStats.js';
import { completeAssessment } from '../reportFinalization.js';
import { registerRoutes } from './index.js';

const db = vi.hoisted(() => ({
  modelConfig: { findUnique: vi.fn(), findMany: vi.fn(), delete: vi.fn() },
  scenarioDefinition: { count: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn() },
  evalRun: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), count: vi.fn(), findMany: vi.fn() },
  scenarioResult: { create: vi.fn(), update: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../index.js', () => ({ prisma: db }));
vi.mock('../calibration/store.js', () => ({ getCalibrationStore: vi.fn() }));
vi.mock('../calibration/intake.js', () => ({ intakeRuns: vi.fn() }));

const benchmarkScenarios = JSON.parse(readFileSync('data/scenarios/benchmark.json', 'utf8')) as any[];
const pack973 = createBenchmarkPack(benchmarkScenarios);
const modelA = {
  id: 'model-a', name: 'Model-Alpha', provider: 'volc', baseUrl: 'https://ark.invalid/v3',
  defaultParams: '{}', apiKey: null, reasoningModel: false,
};
const modelB = {
  id: 'model-b', name: 'Model-Beta', provider: 'volc', baseUrl: 'https://ark.invalid/v3',
  defaultParams: '{}', apiKey: null, reasoningModel: false,
};
const modelC = {
  id: 'model-c', name: 'Model-Partial', provider: 'volc', baseUrl: 'https://ark.invalid/v3',
  defaultParams: '{}', apiKey: null, reasoningModel: false,
};

function makeResultRow(evalRunId: string, scenario: any, score: number, extra: Record<string, unknown> = {}) {
  return {
    id: `${evalRunId}__${scenario.id}`,
    evalRunId,
    scenarioId: scenario.id,
    scenarioVersion: scenario.scenarioVersion,
    dimension: scenario.dimension,
    modelOutput: score > 0 ? 'answer' : '',
    reasoningContent: null,
    outputMetadata: JSON.stringify({
      finishReason: 'stop',
      inputTokens: 100,
      outputTokens: 50,
      inferenceMs: 1200,
      tokenUsageSource: 'provider',
      generationDiagnostics: [{ attempt: 1 }, ...(extra.retry ? [{ attempt: 2 }] : [])],
    }),
    formatParseSuccess: true,
    axisScores: '{}',
    axisEvidence: JSON.stringify({ correctness: 'verified' }),
    totalScore: score,
    deterministicScore: score,
    judgeScore: null,
    safetyLevel: 'safe',
    escalated: false,
    runCount: (extra.runCount as number) ?? 1,
    scoreHistory: JSON.stringify(extra.scoreHistory ?? [score]),
    verdictHistory: JSON.stringify(['correct']),
    graderVersion: `${scenario.grader}@${scenario.graderVersion}`,
    evidence: JSON.stringify(extra.evidence ?? ['ok']),
    humanReviewRequired: false,
    reasoningLimitExceeded: false,
    environmentError: Boolean(extra.environmentError),
    startedAt: new Date('2026-12-13T01:00:00Z'),
    finishedAt: new Date('2026-12-13T01:00:02Z'),
  };
}

let app: FastifyInstance;
const runMap = new Map<string, any>();
const resultsByRun = new Map<string, any[]>();

beforeEach(async () => {
  vi.clearAllMocks();
  runMap.clear();
  resultsByRun.clear();
  app = Fastify();

  const partialScenarios = benchmarkScenarios.slice(0, 30);
  const partialRows = partialScenarios.map((s) => makeResultRow('run-partial', s, 100));
  const fullRowsA = benchmarkScenarios.map((s, i) => makeResultRow('run-a', s, 90 + (i % 2) * 10, {
    runCount: 3,
    scoreHistory: [90, 95, 100],
    retry: i < 2,
  }));
  const fullRowsB = benchmarkScenarios.map((s, i) => makeResultRow('run-b', s, 50 + (i % 3) * 10));

  const runPartial = {
    id: 'run-partial',
    name: 'Partial Survivor Run',
    modelConfigId: modelC.id,
    modelConfig: modelC,
    status: 'completed',
    dimensionFilter: JSON.stringify([]),
    config: JSON.stringify({ evaluationMode: 'formal', runsPerQuestion: 1, judgeEnabled: false, temperature: 0 }),
    manifest: JSON.stringify({ benchmarkPack: pack973 }),
    summary: JSON.stringify({ durationMs: 36000, activeMs: 30000 }),
    createdAt: new Date('2026-12-13T02:00:00Z'),
    reportContent: null,
  };
  const runA = {
    id: 'run-a',
    name: 'Complete Model A',
    modelConfigId: modelA.id,
    modelConfig: modelA,
    status: 'completed',
    dimensionFilter: JSON.stringify([]),
    config: JSON.stringify({ evaluationMode: 'formal', runsPerQuestion: 3, judgeEnabled: false, temperature: 0 }),
    manifest: JSON.stringify({ benchmarkPack: pack973 }),
    summary: JSON.stringify({ durationMs: 900000, activeMs: 850000 }),
    createdAt: new Date('2026-12-13T01:00:00Z'),
    reportContent: null,
  };
  const runB = {
    id: 'run-b',
    name: 'Complete Model B',
    modelConfigId: modelB.id,
    modelConfig: modelB,
    status: 'completed',
    dimensionFilter: JSON.stringify([]),
    config: JSON.stringify({ evaluationMode: 'formal', runsPerQuestion: 1, judgeEnabled: false, temperature: 0 }),
    manifest: JSON.stringify({ benchmarkPack: pack973 }),
    summary: JSON.stringify({ durationMs: 800000, activeMs: 750000 }),
    createdAt: new Date('2026-12-13T01:30:00Z'),
    reportContent: null,
  };

  runMap.set(runPartial.id, runPartial);
  runMap.set(runA.id, runA);
  runMap.set(runB.id, runB);
  resultsByRun.set(runPartial.id, partialRows);
  resultsByRun.set(runA.id, fullRowsA);
  resultsByRun.set(runB.id, fullRowsB);

  db.scenarioDefinition.count.mockResolvedValue(973);
  db.scenarioDefinition.findMany.mockResolvedValue(
    benchmarkScenarios.slice(0, 10).map((s) => ({
      ...s,
      scoring: JSON.stringify(s.scoring ?? {}),
      requirements: JSON.stringify(s.requirements ?? {}),
      hiddenTests: null,
      tags: JSON.stringify(s.tags ?? []),
    })),
  );
  db.evalRun.findUnique.mockImplementation(async ({ where }: any) => runMap.get(where.id) ?? null);
  db.evalRun.findMany.mockImplementation(async () => [runPartial, runB, runA].map((r) => ({
    ...r,
    results: resultsByRun.get(r.id) ?? [],
  })));
  db.scenarioResult.findMany.mockImplementation(async ({ where }: any) => {
    const ids: string[] = where?.evalRunId?.in ?? (where?.evalRunId ? [where.evalRunId] : []);
    return ids.flatMap((id) => resultsByRun.get(id) ?? []);
  });
  await registerRoutes(app);
});

describe('Package 3 statistical credibility, survivor bias, and psychometrics routes', () => {
  it('prevents survivor bias inflation for ~3.08% partial coverage runs in report and leaderboard', async () => {
    const reportRes = await app.inject({ method: 'GET', url: '/api/runs/run-partial/report' });
    expect(reportRes.statusCode).toBe(200);
    const report = reportRes.json().data;
    expect(report.coverageStatus).toBe('incomplete_coverage');
    expect(report.effectiveCoverage).toBeLessThan(0.05);
    expect(report.measuredScore).toBeCloseTo(100, 1);
    expect(report.penalizedScore).toBeLessThan(10);
    expect(report.averageScore).toBeLessThan(10);
    expect(report.bootstrapCi95.iterations).toBe(2000);

    const lbBestRes = await app.inject({ method: 'GET', url: '/api/leaderboard?scope=best' });
    expect(lbBestRes.statusCode).toBe(200);
    const lbBestData = lbBestRes.json().data as any[];
    const entryBestC = lbBestData.find((r) => r.modelId === modelC.id);
    expect(entryBestC).toBeDefined();
    expect(entryBestC.coverageStatus).toBe('incomplete_coverage');
    expect(entryBestC.penalizedScore).toBeLessThan(10);
    expect(entryBestC.averageScore).toBeLessThan(10);
    expect(entryBestC.comparison.rank).toBeNull();
    expect(entryBestC.comparison.warnings.some((w: string) => w.includes('incomplete_coverage'))).toBe(true);

    db.evalRun.findMany.mockResolvedValueOnce([{ ...runMap.get('run-partial'), results: resultsByRun.get('run-partial') ?? [] }]);
    const lbLatestRes = await app.inject({ method: 'GET', url: '/api/leaderboard?scope=latest' });
    expect(lbLatestRes.statusCode).toBe(200);
    const entryLatestC = (lbLatestRes.json().data as any[]).find((r) => r.modelId === modelC.id);
    expect(entryLatestC).toBeDefined();
    expect(entryLatestC.coverageStatus).toBe('incomplete_coverage');
    expect(entryLatestC.penalizedScore).toBeLessThan(10);
    expect(entryLatestC.averageScore).toBeLessThan(10);
    expect(entryLatestC.comparison.rank).toBeNull();
    expect(entryLatestC.comparison.status).not.toBe('comparable');
    expect(entryLatestC.comparison.warnings.some((w: string) => w.includes('incomplete_coverage'))).toBe(true);
  });

  it('computes paired bootstrap significance, pass^k, and reliability metrics via /api/compare/stats', async () => {
    const cmpRes = await app.inject({ method: 'GET', url: '/api/compare/stats?runIds=run-a,run-b' });
    expect(cmpRes.statusCode).toBe(200);
    const cmp = cmpRes.json().data;
    expect(cmp.runs).toHaveLength(2);
    expect(cmp.runs[0].coverageStatus).toBe('complete');
    expect(cmp.runs[0].passPowK.runsPerQuestion).toBe(3);
    expect(cmp.runs[0].passPowK.passPowK).toBe(1);
    expect(cmp.runs[0].reliabilityMetrics.retryCount).toBe(2);
    expect(cmp.runs[0].reliabilityMetrics.effectiveDeliveryRate).toBe(1);
    expect(cmp.primaryPair.matchedCount).toBe(973);
    expect(cmp.primaryPair.overall.significance).toBe('Significant');
    expect(cmp.primaryPair.overall.pValue).toBeLessThan(0.05);
    expect(cmp.primaryPair.overall.diffMean).toBeGreaterThan(25);
  });

  it('attaches 973-item psychometrics overlay to GET /api/scenarios', async () => {
    const resList = await app.inject({ method: 'GET', url: '/api/scenarios?view=list' });
    expect(resList.statusCode).toBe(200);
    const listData = resList.json().data as any[];
    expect(listData.length).toBeGreaterThan(0);
    expect(listData[0].psychometrics).toBeDefined();
    expect(typeof listData[0].psychometrics.mean).toBe('number');
    expect(typeof listData[0].psychometrics.gap).toBe('number');
    expect(typeof listData[0].psychometrics.discriminationTier).toBe('string');
  });

  it('centers stratified bootstrap CI on difficulty/long-task weighted official score and exports v3 assessment schema', async () => {
    const scenarios = [
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `EASY-${i}`,
        dimension: 'program',
        category: 'unit_fix',
        difficulty: 'easy',
        language: 'python',
        locale: 'zh-CN',
        status: 'valid',
        tier: 'public_dev',
        grader: 'code_repair',
        graderVersion: '4.17.0',
        scenarioVersion: '1.0.0',
        scenarioHash: `easyhash0000000${i}`,
        promptTemplate: `easy ${i}`,
        scoring: { type: 'code_repair' },
        requirements: {},
      })),
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `LONG-${i}`,
        dimension: 'program',
        category: 'long_task_repo',
        difficulty: 'hard',
        language: 'python',
        locale: 'zh-CN',
        status: 'valid',
        tier: 'public_dev',
        grader: 'project_repair',
        graderVersion: '1.7.0',
        scenarioVersion: '1.0.0',
        scenarioHash: `longhash0000000${i}`,
        promptTemplate: `long ${i}`,
        scoring: { type: 'project_repair' },
        requirements: { files: [{ path: 'a.py', content: 'x=1' }] },
      })),
    ] as any[];
    const rows = scenarios.map((s) => makeResultRow('run-w', s, s.id.startsWith('EASY-') ? 100 : 0));
    const assessment = completeAssessment(rows, scenarios);
    // 10 * 1.0 * 100 + 10 * 3.0 * 0 = 1000 / 40 = 25.0 (unweighted would have been 50.0)
    expect(assessment.penalizedScore).toBeCloseTo(25, 4);
    const stats = computeRunSummaryStats({ runId: 'run-w', results: rows, scenarios, assessment });
    expect(stats.bootstrapCi95.mean).toBeCloseTo(25, 4);
    expect(stats.bootstrapCi95.lower).toBeLessThanOrEqual(25);
    expect(stats.bootstrapCi95.upper).toBeGreaterThanOrEqual(25);

    const exportRes = await app.inject({ method: 'GET', url: '/api/runs/run-a/report/export' });
    expect(exportRes.statusCode).toBe(200);
    const exportedPayload = JSON.parse(exportRes.json().payloadJson);
    expect(exportedPayload.schema).toBe('zxbench-public-aggregate-report-v2');
    expect(exportedPayload.assessment.version).toBe('complete-fixed-denominator-v3');
    expect(exportedPayload.assessment.coverageStatus).toBe('complete');
  });
});
