import fs from 'node:fs';
import {
  ATTACK_WEIGHTS,
  DIFFICULTY_WEIGHTS,
  DIMENSION_WEIGHTS,
  buildDimAvgWeightLookups,
  classifyEngineeringFailure,
  computeDualCoverageSummary,
  inspectMeasurement,
  normalizeDimension,
} from '@zxbench/core';
import type { DualCoverageSummary } from '@zxbench/core';
import type {
  BootstrapCI,
  PairedSignificanceResult,
  PsychometricsMeta,
  Scenario,
} from '@zxbench/types';
import {
  computePassPowK,
  pairedBootstrapTest,
  stratifiedBootstrapCI,
  type PairedBootstrapItem,
  type StratifiedBootstrapItem,
} from '@zxbench/utils';
import type { completeAssessment } from './reportFinalization.js';
import { summarizeReportUsage } from './reportUsage.js';

export interface ResultStatsRow {
  scenarioId: string;
  dimension: string;
  totalScore: number;
  environmentError?: boolean | null;
  evidence?: string | null;
  outputMetadata?: unknown;
  startedAt?: Date | string | null;
  finishedAt?: Date | string | null;
  runCount?: number | null;
  scoreHistory?: string | number[] | null;
  judgeScore?: number | null;
}

export interface PassPowKSummary {
  runsPerQuestion: number;
  scenarioCount: number;
  byK: Record<number, number>;
  passPowK: number;
}

export interface ReliabilityMetricsSummary {
  totalDurationMs: number;
  activeDurationMs: number;
  effectiveTokens: number | null;
  retryCount: number;
  envErrorCount: number;
  envErrorRate: number;
  judgeErrorCount: number;
  judgeErrorRate: number;
  effectiveDeliveryRate: number;
}

export interface RunSummaryStats extends DualCoverageSummary {
  bootstrapCi95: BootstrapCI;
  passPowK: PassPowKSummary | null;
  reliabilityMetrics: ReliabilityMetricsSummary;
}

interface PsychometricsFile {
  schemaVersion: number;
  count: number;
  byScenarioId: Record<string, PsychometricsMeta>;
}

let cachedPsychometrics: { mtimeMs: number; data: Record<string, PsychometricsMeta> } | null = null;

/** Load cached 973-item psychometrics overlay from data/scenarios/psychometrics-index.json. */
export function loadPsychometricsIndex(forceReload = false): Record<string, PsychometricsMeta> {
  const candidates = [
    new URL('../../../data/scenarios/psychometrics-index.json', import.meta.url),
    new URL('../../data/scenarios/psychometrics-index.json', import.meta.url),
  ];
  for (const url of candidates) {
    try {
      const st = fs.statSync(url, { throwIfNoEntry: false });
      if (st) {
        if (!forceReload && cachedPsychometrics && cachedPsychometrics.mtimeMs === st.mtimeMs) {
          return cachedPsychometrics.data;
        }
        const parsed = JSON.parse(fs.readFileSync(url, 'utf8')) as PsychometricsFile;
        if (parsed?.byScenarioId && typeof parsed.byScenarioId === 'object') {
          cachedPsychometrics = { mtimeMs: st.mtimeMs, data: parsed.byScenarioId };
          return cachedPsychometrics.data;
        }
      }
    } catch {
      // Fallback to next candidate path
    }
  }
  return cachedPsychometrics?.data ?? {};
}

function parseMeta(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function parseScoreHistory(raw: string | number[] | null | undefined): number[] {
  if (Array.isArray(raw)) return raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (typeof raw === 'string') {
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return arr.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      }
    } catch {
      return [];
    }
  }
  return [];
}

function toMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : null;
  }
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

interface WeightedSourceUnit {
  id: string;
  dimension: string;
  intraWeight: number;
}

function buildWeightedUnitsFromSnapshot(scenarios: Scenario[]): {
  units: Array<WeightedSourceUnit & { memberIds: string[] }>;
} {
  const weightInputs: Parameters<typeof buildDimAvgWeightLookups>[0] = [];
  const groups = new Map<string, { scenario: Scenario; memberIds: string[] }>();
  const standalone: Scenario[] = [];
  for (const s of scenarios) {
    const src = (s as Scenario & { benchmarkSource?: { releaseId: string; id: string; dimension?: string; difficulty?: string; category?: string; requirements?: unknown } }).benchmarkSource;
    if (!src) {
      standalone.push(s);
      weightInputs.push(s);
      continue;
    }
    const key = `${src.releaseId}/${src.id}`;
    const existing = groups.get(key);
    if (existing) existing.memberIds.push(s.id);
    else groups.set(key, { scenario: s, memberIds: [s.id] });
  }
  for (const [key, { scenario }] of groups) {
    const src = (scenario as Scenario & { benchmarkSource?: { dimension?: string; difficulty?: string; category?: string; requirements?: unknown } }).benchmarkSource!;
    weightInputs.push({
      id: key,
      continuousDifficulty: scenario.benchmarkSource!.continuousDifficulty,
      difficulty: src.difficulty ?? scenario.difficulty,
      category: src.category ?? scenario.category,
      requirements: src.requirements ?? scenario.requirements,
    });
  }
  const lookups = buildDimAvgWeightLookups(weightInputs);
  const itemWeight = (id: string): number => {
    const diff = lookups.difficultyLookup.get(id) || 'medium';
    let w = lookups.weightOverrideLookup.get(id) ?? DIFFICULTY_WEIGHTS[diff] ?? 1;
    const atk = lookups.attackLookup.get(id);
    if (atk) w *= ATTACK_WEIGHTS[atk] ?? 1;
    return w;
  };
  const units: Array<WeightedSourceUnit & { memberIds: string[] }> = [];
  for (const s of standalone) {
    units.push({
      id: s.id,
      dimension: normalizeDimension(s.dimension),
      intraWeight: itemWeight(s.id),
      memberIds: [s.id],
    });
  }
  for (const [key, { scenario, memberIds }] of groups) {
    const src = (scenario as Scenario & { benchmarkSource?: { dimension?: string } }).benchmarkSource!;
    units.push({
      id: key,
      dimension: normalizeDimension(src.dimension ?? scenario.dimension),
      intraWeight: itemWeight(key),
      memberIds,
    });
  }
  return { units };
}

function attachOfficialBootstrapWeights<T extends { dimension: string; intraWeight?: number }>(
  rows: T[],
): Array<T & { effectiveWeight: number }> {
  const dimIntraTotals = new Map<string, number>();
  for (const r of rows) {
    const dim = normalizeDimension(r.dimension);
    const iw = r.intraWeight != null && r.intraWeight > 0 ? r.intraWeight : 1;
    dimIntraTotals.set(dim, (dimIntraTotals.get(dim) ?? 0) + iw);
  }
  const activeCount = Math.max(dimIntraTotals.size, 1);
  return rows.map((r) => {
    const dim = normalizeDimension(r.dimension);
    const iw = r.intraWeight != null && r.intraWeight > 0 ? r.intraWeight : 1;
    const dimTotal = dimIntraTotals.get(dim) || 1;
    const dimWeight = DIMENSION_WEIGHTS[dim] ?? (1 / activeCount);
    return { ...r, dimension: dim, effectiveWeight: dimWeight * (iw / dimTotal) };
  });
}

export function computePassPowKSummary(
  results: ResultStatsRow[],
  passThreshold = 60,
): PassPowKSummary | null {
  const histories = results
    .filter((r) => inspectMeasurement(r).measured)
    .map((r) => parseScoreHistory(r.scoreHistory))
    .filter((hist) => hist.length > 1);
  if (histories.length === 0) return null;

  const runsPerQuestion = Math.max(...histories.map((h) => h.length));
  const byK: Record<number, number> = {};
  for (let k = 1; k <= runsPerQuestion; k++) {
    let sum = 0;
    let eligible = 0;
    for (const hist of histories) {
      if (hist.length < k) continue;
      const passes = hist.filter((s) => s >= passThreshold).length;
      sum += computePassPowK(passes, hist.length, k);
      eligible++;
    }
    byK[k] = eligible > 0 ? Math.round((sum / eligible) * 10000) / 10000 : 0;
  }
  return {
    runsPerQuestion,
    scenarioCount: histories.length,
    byK,
    passPowK: byK[runsPerQuestion] ?? 0,
  };
}

export function computeReliabilityMetrics(params: {
  results: ResultStatsRow[];
  totalResultsCount?: number;
  expectedCount: number;
  measuredCount: number;
  summary?: Record<string, unknown> | null;
}): ReliabilityMetricsSummary {
  const { results, expectedCount, measuredCount, summary } = params;
  let minStart = Infinity;
  let maxEnd = -Infinity;
  let activeInferenceMs = 0;
  let retryCount = 0;
  let envErrorCount = 0;
  let judgeErrorCount = 0;

  for (const row of results) {
    const startMs = toMs(row.startedAt);
    const endMs = toMs(row.finishedAt);
    if (startMs !== null && startMs < minStart) minStart = startMs;
    if (endMs !== null && endMs > maxEnd) maxEnd = endMs;

    const meta = parseMeta(row.outputMetadata);
    if (typeof meta.inferenceMs === 'number' && Number.isFinite(meta.inferenceMs)) {
      activeInferenceMs += meta.inferenceMs;
    } else if (startMs !== null && endMs !== null && endMs >= startMs) {
      activeInferenceMs += endMs - startMs;
    }

    const diagnostics = Array.isArray(meta.generationDiagnostics) ? meta.generationDiagnostics : [];
    if (diagnostics.length > 1) {
      retryCount += diagnostics.length - 1;
    }

    const failureKind = classifyEngineeringFailure({
      environmentError: row.environmentError ?? undefined,
      evidence: row.evidence ?? undefined,
      measurement: inspectMeasurement(row),
    });
    if (failureKind === 'environment_error' || row.environmentError) envErrorCount++;
    if (
      failureKind === 'scoring_unmeasured'
      || failureKind === 'no_evaluator'
      || (typeof row.evidence === 'string'
        && /GRADING_UNAVAILABLE|JUDGE_ERROR|JUDGE_FAILED/i.test(row.evidence))
    ) {
      judgeErrorCount++;
    }
  }

  if (typeof params.totalResultsCount === 'number' && params.totalResultsCount > results.length) {
    retryCount += params.totalResultsCount - results.length;
  }

  const summaryDuration = typeof summary?.durationMs === 'number' && Number.isFinite(summary.durationMs)
    ? summary.durationMs
    : minStart < Infinity && maxEnd > minStart
      ? maxEnd - minStart
      : activeInferenceMs;
  const summaryActive = typeof summary?.activeMs === 'number' && Number.isFinite(summary.activeMs)
    ? summary.activeMs
    : activeInferenceMs;

  const usage = summarizeReportUsage(results);
  let effectiveTokens: number | null = usage.totalTokens;
  if (effectiveTokens === null && results.length > 0) {
    let fallbackTokens = 0;
    let sawAny = false;
    for (const row of results) {
      if (!inspectMeasurement(row).measured) continue;
      const meta = parseMeta(row.outputMetadata);
      const inp = typeof meta.inputTokens === 'number' && Number.isFinite(meta.inputTokens) ? meta.inputTokens : 0;
      const out = typeof meta.outputTokens === 'number' && Number.isFinite(meta.outputTokens) ? meta.outputTokens : 0;
      if (inp > 0 || out > 0) sawAny = true;
      fallbackTokens += inp + out;
    }
    effectiveTokens = sawAny ? fallbackTokens : null;
  }

  const denom = Math.max(expectedCount, results.length, 1);
  return {
    totalDurationMs: Math.max(0, Math.round(summaryDuration)),
    activeDurationMs: Math.max(0, Math.round(summaryActive)),
    effectiveTokens,
    retryCount,
    envErrorCount,
    envErrorRate: Math.round((envErrorCount / denom) * 10000) / 10000,
    judgeErrorCount,
    judgeErrorRate: Math.round((judgeErrorCount / denom) * 10000) / 10000,
    effectiveDeliveryRate: expectedCount > 0 ? Math.round((measuredCount / expectedCount) * 10000) / 10000 : 0,
  };
}

/** Compute dual coverage summary, stratified bootstrap 95% CI, pass^k, and reliability metrics for a run. */
export function computeRunSummaryStats(params: {
  runId?: string;
  results: ResultStatsRow[];
  totalResultsCount?: number;
  expectedCount?: number;
  scenarios?: Scenario[];
  assessment?: ReturnType<typeof completeAssessment> | null;
  fallbackAverageScore?: number | null;
  summary?: Record<string, unknown> | null;
  iterations?: number;
}): RunSummaryStats {
  const { results, scenarios, assessment } = params;
  const measuredRows = results.filter((r) => inspectMeasurement(r).measured);
  const expectedCount = assessment?.measurement.expected
    ?? scenarios?.length
    ?? (params.expectedCount && params.expectedCount > 0 ? params.expectedCount : results.length);
  const measuredCount = assessment?.measurement.measured ?? measuredRows.length;

  const measuredMean = measuredRows.length > 0
    ? measuredRows.reduce((s, r) => s + r.totalScore, 0) / measuredRows.length
    : null;
  const measuredScore = assessment ? assessment.measuredScore : (params.fallbackAverageScore ?? measuredMean);
  const penalizedScore = assessment
    ? assessment.penalizedScore
    : expectedCount > 0
      ? ((measuredScore ?? 0) * measuredCount) / expectedCount
      : 0;

  const coverage = computeDualCoverageSummary({
    measuredScore,
    penalizedScore,
    measuredCount,
    expectedCount,
  });

  // Penalized denominator rows collapse multi-part source questions and weight by official difficulty/attack/long-task rules
  const byId = new Map(results.map((r) => [r.scenarioId, r]));
  const rawUnits = scenarios?.length
    ? buildWeightedUnitsFromSnapshot(scenarios).units.map((u) => {
        const allMeasured = u.memberIds.every((mid) => {
          const row = byId.get(mid);
          return Boolean(row && inspectMeasurement(row).measured);
        });
        const score = allMeasured
          ? u.memberIds.reduce((sum, mid) => sum + (byId.get(mid)?.totalScore ?? 0), 0) / u.memberIds.length
          : 0;
        return { dimension: u.dimension, score, intraWeight: u.intraWeight };
      })
    : measuredRows.map((r) => ({ dimension: normalizeDimension(r.dimension), score: r.totalScore, intraWeight: 1 }));

  const weightedUnits = attachOfficialBootstrapWeights(rawUnits);
  const bootstrapItems: StratifiedBootstrapItem[] = weightedUnits.map((u) => ({
    stratum: u.dimension,
    score: u.score,
    weight: u.effectiveWeight,
  }));

  const bootstrapCi95 = stratifiedBootstrapCI(bootstrapItems, {
    iterations: params.iterations ?? 2000,
    seed: `run:${params.runId ?? 'anon'}:${expectedCount}:${measuredCount}`,
  });

  const passPowK = computePassPowKSummary(results);
  const reliabilityMetrics = computeReliabilityMetrics({
    results,
    totalResultsCount: params.totalResultsCount,
    expectedCount,
    measuredCount,
    summary: params.summary,
  });

  return {
    ...coverage,
    bootstrapCi95,
    passPowK,
    reliabilityMetrics,
  };
}

export interface PairedRunComparisonResult {
  runAId: string;
  runBId: string;
  matchedCount: number;
  overall: PairedSignificanceResult;
  byDimension: Array<{
    dimension: string;
    matchedCount: number;
    meanA: number;
    meanB: number;
    stats: PairedSignificanceResult;
  }>;
}

/** Compute paired stratified bootstrap significance comparison between two runs on matched scenarios. */
export function computePairedRunComparison(params: {
  runA: { id: string; results: ResultStatsRow[] };
  runB: { id: string; results: ResultStatsRow[] };
  scenarios?: Scenario[];
  iterations?: number;
  seed?: string;
}): PairedRunComparisonResult {
  const { runA, runB, scenarios } = params;
  const mapA = new Map(runA.results.map((r) => [r.scenarioId, r]));
  const mapB = new Map(runB.results.map((r) => [r.scenarioId, r]));
  const matched: Array<{ id: string; dimension: string; scoreA: number; scoreB: number; intraWeight: number }> = [];

  if (scenarios?.length) {
    for (const u of buildWeightedUnitsFromSnapshot(scenarios).units) {
      const okA = u.memberIds.every((mid) => {
        const row = mapA.get(mid);
        return Boolean(row && inspectMeasurement(row).measured);
      });
      const okB = u.memberIds.every((mid) => {
        const row = mapB.get(mid);
        return Boolean(row && inspectMeasurement(row).measured);
      });
      const scoreA = okA ? u.memberIds.reduce((s, mid) => s + (mapA.get(mid)?.totalScore ?? 0), 0) / u.memberIds.length : 0;
      const scoreB = okB ? u.memberIds.reduce((s, mid) => s + (mapB.get(mid)?.totalScore ?? 0), 0) / u.memberIds.length : 0;
      matched.push({ id: u.id, dimension: u.dimension, scoreA, scoreB, intraWeight: u.intraWeight });
    }
  } else {
    for (const rowA of runA.results) {
      const rowB = mapB.get(rowA.scenarioId);
      if (!rowB) continue;
      const scoreA = inspectMeasurement(rowA).measured ? rowA.totalScore : 0;
      const scoreB = inspectMeasurement(rowB).measured ? rowB.totalScore : 0;
      matched.push({
        id: rowA.scenarioId,
        dimension: normalizeDimension(rowA.dimension),
        scoreA,
        scoreB,
        intraWeight: 1,
      });
    }
  }

  const weightedMatched = attachOfficialBootstrapWeights(matched);
  const pairedItems: PairedBootstrapItem[] = weightedMatched.map((m) => ({
    id: m.id,
    stratum: m.dimension,
    scoreA: m.scoreA,
    scoreB: m.scoreB,
    weight: m.effectiveWeight,
  }));

  const iterations = params.iterations ?? 2000;
  const seed = params.seed ?? `pair:${runA.id}:${runB.id}:${matched.length}`;
  const overall = pairedBootstrapTest(pairedItems, { iterations, seed });

  const byDimMap = new Map<string, typeof matched>();
  for (const m of matched) {
    const arr = byDimMap.get(m.dimension) ?? [];
    arr.push(m);
    byDimMap.set(m.dimension, arr);
  }
  const byDimension = [...byDimMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dimension, rows]) => {
      const wTotal = rows.reduce((s, r) => s + r.intraWeight, 0) || rows.length;
      const meanA = rows.reduce((s, r) => s + r.scoreA * r.intraWeight, 0) / wTotal;
      const meanB = rows.reduce((s, r) => s + r.scoreB * r.intraWeight, 0) / wTotal;
      const stats = pairedBootstrapTest(
        rows.map((r) => ({ id: r.id, stratum: dimension, scoreA: r.scoreA, scoreB: r.scoreB, weight: r.intraWeight })),
        { iterations, seed: `${seed}:${dimension}` },
      );
      return {
        dimension,
        matchedCount: rows.length,
        meanA: Math.round(meanA * 100) / 100,
        meanB: Math.round(meanB * 100) / 100,
        stats,
      };
    });

  return {
    runAId: runA.id,
    runBId: runB.id,
    matchedCount: matched.length,
    overall,
    byDimension,
  };
}
