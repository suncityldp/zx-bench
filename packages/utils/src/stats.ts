import type { BootstrapCI, MultiRunStats, PairedSignificanceResult } from '@zxbench/types';

export interface StratifiedBootstrapItem {
  stratum: string;
  score: number;
  weight?: number;
}

export interface PairedBootstrapItem {
  id: string;
  stratum?: string;
  scoreA: number;
  scoreB: number;
  weight?: number;
}

export interface ClusterPairedItem extends PairedBootstrapItem {
  cluster: string;
  runsA?: number[];
  runsB?: number[];
}

export interface ClusterRobustStats {
  sampleSize: number;
  clusterCount: number;
  meanA: number;
  meanB: number;
  diffMean: number;
  sdDiff: number;
  seIid: number;
  seCluster: number;
  icc: number;
  deff: number;
  nEffective: number;
  mde80Iid: number;
  mde80Cluster: number;
  ci95Iid: [number, number];
  ci95Cluster: [number, number];
  pValueIid: number;
  pValueCluster: number;
  kMin: number;
  kMax: number;
  withinSdA: number | null;
  withinSdB: number | null;
  withinNoiseSe: number | null;
  avgPassPowK_A: number | null;
  avgPassPowK_B: number | null;
  avgExact100PowK_A: number | null;
  avgExact100PowK_B: number | null;
}

/** Deterministic PRNG (FNV-1a seed + Mulberry32) so bootstrap & sampling are reproducible. */
export function createSeededRng(seed: string | number): () => number {
  const input = String(seed);
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let state = (hash >>> 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 均值 */
export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** 中位数 */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 标准差 */
export function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  const squaredDiffs = values.map((v) => (v - avg) ** 2);
  return Math.sqrt(squaredDiffs.reduce((a, b) => a + b, 0) / (values.length - 1));
}

/** 95% 置信区间（正态近似） */
export function confidenceInterval95(values: number[]): [number, number] {
  if (values.length < 2) return [mean(values), mean(values)];
  const avg = mean(values);
  const sd = stdDev(values);
  const n = values.length;
  const margin = 1.96 * (sd / Math.sqrt(n));
  return [avg - margin, avg + margin];
}

/** Exact unbiased pass^k estimator C(c, k) / C(n, k). */
export function computePassPowK(passCount: number, totalRuns: number, k: number): number {
  if (!Number.isInteger(k) || k < 1 || totalRuns < k || passCount < k) return 0;
  let prob = 1;
  for (let i = 0; i < k; i++) {
    prob *= (passCount - i) / (totalRuns - i);
  }
  return Math.max(0, Math.min(1, prob));
}

function groupByStratum<T extends { stratum?: string }>(items: T[]): T[][] {
  const strata = new Map<string, T[]>();
  for (const item of items) {
    const key = item.stratum || 'default';
    const bucket = strata.get(key);
    if (bucket) bucket.push(item);
    else strata.set(key, [item]);
  }
  return [...strata.keys()].sort().map((key) => strata.get(key)!);
}

function weightedMean(items: Array<{ value: number; weight?: number }>): number {
  let num = 0;
  let den = 0;
  for (const item of items) {
    const w = item.weight != null && item.weight > 0 ? item.weight : 1;
    num += item.value * w;
    den += w;
  }
  return den > 0 ? num / den : 0;
}

function quantileIndex(length: number, q: number): number {
  return Math.max(0, Math.min(length - 1, Math.floor(length * q)));
}

/** Stratified seeded bootstrap confidence interval preserving stratum counts. */
export function stratifiedBootstrapCI(
  items: StratifiedBootstrapItem[],
  options: { iterations?: number; seed?: string | number; alpha?: number } = {},
): BootstrapCI {
  const iterations = Math.max(100, options.iterations ?? 2000);
  const alpha = options.alpha ?? 0.05;
  const seed = String(options.seed ?? 'zxbench-bootstrap-v1');
  if (items.length === 0) {
    return { mean: 0, lower: 0, upper: 0, iterations, seed };
  }
  const observedMean = weightedMean(items.map((item) => ({ value: item.score, weight: item.weight })));
  if (items.length < 2) {
    return { mean: observedMean, lower: observedMean, upper: observedMean, iterations, seed };
  }
  const rng = createSeededRng(seed);
  const buckets = groupByStratum(items);
  const bucketTotals = buckets.map((bucket) =>
    bucket.reduce((sum, item) => sum + (item.weight != null && item.weight > 0 ? item.weight : 1), 0),
  );
  const totalBucketWeight = bucketTotals.reduce((sum, w) => sum + w, 0);
  const stats: number[] = new Array(iterations);

  for (let b = 0; b < iterations; b++) {
    let weightedStrataSum = 0;
    for (let s = 0; s < buckets.length; s++) {
      const bucket = buckets[s];
      const m = bucket.length;
      let bNum = 0;
      let bDen = 0;
      for (let i = 0; i < m; i++) {
        const picked = bucket[Math.floor(rng() * m)];
        const w = picked.weight != null && picked.weight > 0 ? picked.weight : 1;
        bNum += picked.score * w;
        bDen += w;
      }
      if (bDen > 0) {
        weightedStrataSum += bucketTotals[s] * (bNum / bDen);
      }
    }
    stats[b] = totalBucketWeight > 0 ? weightedStrataSum / totalBucketWeight : 0;
  }

  stats.sort((a, b) => a - b);
  return {
    mean: observedMean,
    lower: stats[quantileIndex(iterations, alpha / 2)],
    upper: stats[quantileIndex(iterations, 1 - alpha / 2)],
    iterations,
    seed,
  };
}

/** Deterministic paired stratified bootstrap significance test for two runs over matched scenarios. */
export function pairedBootstrapTest(
  pairs: PairedBootstrapItem[],
  options: { iterations?: number; seed?: string | number; alpha?: number } = {},
): PairedSignificanceResult {
  const iterations = Math.max(100, options.iterations ?? 2000);
  const alpha = options.alpha ?? 0.05;
  const seed = String(options.seed ?? 'zxbench-paired-bootstrap-v1');
  if (pairs.length === 0) {
    return { diffMean: 0, ciLower: 0, ciUpper: 0, pValue: 1, significance: 'Tie', sampleSize: 0, iterations, seed };
  }
  const diffMean = weightedMean(pairs.map((p) => ({ value: p.scoreA - p.scoreB, weight: p.weight })));
  if (pairs.length < 2) {
    return {
      diffMean,
      ciLower: diffMean,
      ciUpper: diffMean,
      pValue: 1,
      significance: 'Tie',
      sampleSize: pairs.length,
      iterations,
      seed,
    };
  }
  const allZeroDiff = pairs.every((p) => Math.abs(p.scoreA - p.scoreB) < 1e-12);
  if (allZeroDiff) {
    return {
      diffMean: 0,
      ciLower: 0,
      ciUpper: 0,
      pValue: 1,
      significance: 'Tie',
      sampleSize: pairs.length,
      iterations,
      seed,
    };
  }

  const rng = createSeededRng(seed);
  const sorted = [...pairs].sort((a, b) => a.id.localeCompare(b.id));
  const buckets = groupByStratum(sorted);
  const bucketTotals = buckets.map((bucket) =>
    bucket.reduce((sum, item) => sum + (item.weight != null && item.weight > 0 ? item.weight : 1), 0),
  );
  const totalBucketWeight = bucketTotals.reduce((sum, w) => sum + w, 0);
  const diffs: number[] = new Array(iterations);
  let leZero = 0;
  let geZero = 0;

  for (let b = 0; b < iterations; b++) {
    let weightedDiffSum = 0;
    for (let s = 0; s < buckets.length; s++) {
      const bucket = buckets[s];
      const m = bucket.length;
      let bNum = 0;
      let bDen = 0;
      for (let i = 0; i < m; i++) {
        const picked = bucket[Math.floor(rng() * m)];
        const w = picked.weight != null && picked.weight > 0 ? picked.weight : 1;
        bNum += (picked.scoreA - picked.scoreB) * w;
        bDen += w;
      }
      if (bDen > 0) {
        weightedDiffSum += bucketTotals[s] * (bNum / bDen);
      }
    }
    const d = totalBucketWeight > 0 ? weightedDiffSum / totalBucketWeight : 0;
    diffs[b] = d;
    if (d <= 0) leZero++;
    if (d >= 0) geZero++;
  }

  diffs.sort((a, b) => a - b);
  const ciLower = diffs[quantileIndex(iterations, alpha / 2)];
  const ciUpper = diffs[quantileIndex(iterations, 1 - alpha / 2)];
  const pValue = Math.min(1, (2 * Math.min(leZero, geZero)) / iterations);
  const significance = (ciLower > 0 || ciUpper < 0) && pValue < alpha ? 'Significant' : 'Tie';
  return {
    diffMean,
    ciLower,
    ciUpper,
    pValue,
    significance,
    sampleSize: pairs.length,
    iterations,
    seed,
  };
}

/** Bootstrap 95% 置信区间 */
export function bootstrapCI(
  values: number[],
  iterations = 1000,
  statistic: (arr: number[]) => number = mean,
  seed: string | number = 'zxbench-legacy-bootstrap-v1',
): [number, number] {
  if (values.length < 2) return [statistic(values), statistic(values)];
  const rng = createSeededRng(seed);
  const bootstrapStats: number[] = [];
  const n = values.length;

  for (let i = 0; i < iterations; i++) {
    const sample: number[] = [];
    for (let j = 0; j < n; j++) {
      sample.push(values[Math.floor(rng() * n)]);
    }
    bootstrapStats.push(statistic(sample));
  }

  bootstrapStats.sort((a, b) => a - b);
  const lo = bootstrapStats[quantileIndex(iterations, 0.025)];
  const hi = bootstrapStats[quantileIndex(iterations, 0.975)];
  return [lo, hi];
}

/** 多轮统计（GPT5.6 P1-5 / P3-4） */
export function multiRunStats(
  scores: number[],
  verdicts: string[] = [],
  passThreshold = 60,
): MultiRunStats {
  const runs = scores.length;
  const truncatedCount = verdicts.filter((v) => v === 'truncated').length;
  const passCount = scores.filter((s) => s >= passThreshold).length;
  const passPowK: Record<number, number> = {};
  for (let k = 1; k <= runs; k++) {
    passPowK[k] = computePassPowK(passCount, runs, k);
  }

  return {
    scores,
    mean: mean(scores),
    median: median(scores),
    stdDev: stdDev(scores),
    ci95: confidenceInterval95(scores),
    min: scores.length > 0 ? Math.min(...scores) : 0,
    max: scores.length > 0 ? Math.max(...scores) : 0,
    verdictStability: runs > 0
      ? verdicts.filter((v, _i, arr) => v === arr[0]).length / runs
      : 0,
    truncationRate: runs > 0 ? truncatedCount / runs : 0,
    runsPerQuestion: runs,
    passRate: runs > 0 ? passCount / runs : 0,
    passPowK,
    passPowKValue: runs > 0 ? passPowK[runs] : 0,
  };
}

function summarizeRepeatedSide(
  sideRuns: Array<number[] | undefined>,
  passThreshold: number,
  kTarget: number,
): {
  withinSd: number | null;
  varMeanSum: number;
  avgPassPowK: number | null;
  avgExact100PowK: number | null;
} {
  let ssWithin = 0;
  let dfWithin = 0;
  let varMeanSum = 0;
  let multiCount = 0;
  let passPowSum = 0;
  let exact100Sum = 0;

  for (const runs of sideRuns) {
    if (!runs || runs.length < 2) continue;
    multiCount++;
    const k = runs.length;
    const m = mean(runs);
    const s2 = runs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (k - 1);
    ssWithin += (k - 1) * s2;
    dfWithin += k - 1;
    varMeanSum += s2 / k;

    const effK = Math.min(k, Math.max(1, kTarget));
    passPowSum += computePassPowK(runs.filter((s) => s >= passThreshold).length, k, effK);
    exact100Sum += computePassPowK(runs.filter((s) => s >= 100 - 1e-9).length, k, effK);
  }

  return {
    withinSd: dfWithin > 0 ? Math.sqrt(ssWithin / dfWithin) : null,
    varMeanSum,
    avgPassPowK: multiCount > 0 ? passPowSum / multiCount : null,
    avgExact100PowK: multiCount > 0 ? exact100Sum / multiCount : null,
  };
}

/** Cluster-robust SE, ANOVA ICC, design effect (Deff), cluster block bootstrap, and multi-run pass^k reliability. */
export function clusterRobustPairedStats(
  items: ClusterPairedItem[],
  options: { iterations?: number; seed?: string | number; alpha?: number; passThreshold?: number } = {},
): ClusterRobustStats {
  const iterations = Math.max(100, options.iterations ?? 2000);
  const alpha = options.alpha ?? 0.05;
  const seed = String(options.seed ?? 'zxbench-cluster-bootstrap-v1');
  const passThreshold = options.passThreshold ?? 80;

  const n = items.length;
  if (n === 0) {
    return {
      sampleSize: 0,
      clusterCount: 0,
      meanA: 0,
      meanB: 0,
      diffMean: 0,
      sdDiff: 0,
      seIid: 0,
      seCluster: 0,
      icc: 0,
      deff: 1,
      nEffective: 0,
      mde80Iid: 0,
      mde80Cluster: 0,
      ci95Iid: [0, 0],
      ci95Cluster: [0, 0],
      pValueIid: 1,
      pValueCluster: 1,
      kMin: 1,
      kMax: 1,
      withinSdA: null,
      withinSdB: null,
      withinNoiseSe: null,
      avgPassPowK_A: null,
      avgPassPowK_B: null,
      avgExact100PowK_A: null,
      avgExact100PowK_B: null,
    };
  }

  const meanA = weightedMean(items.map((p) => ({ value: p.scoreA, weight: p.weight })));
  const meanB = weightedMean(items.map((p) => ({ value: p.scoreB, weight: p.weight })));
  const diffMean = meanA - meanB;
  const diffs = items.map((p) => p.scoreA - p.scoreB);
  const sdDiff = stdDev(diffs);
  const seIid = n > 1 ? sdDiff / Math.sqrt(n) : 0;

  const clusterMap = new Map<string, ClusterPairedItem[]>();
  for (const item of items) {
    const cKey = item.cluster || item.id;
    const arr = clusterMap.get(cKey);
    if (arr) arr.push(item);
    else clusterMap.set(cKey, [item]);
  }
  const clusterEntries = [...clusterMap.keys()].sort().map((k) => clusterMap.get(k)!);
  const gCount = clusterEntries.length;

  const totalWeight = items.reduce((acc, p) => acc + (p.weight != null && p.weight > 0 ? p.weight : 1), 0);
  let seCluster = seIid;
  if (gCount >= 2 && totalWeight > 0) {
    let sumSqT = 0;
    for (const cItems of clusterEntries) {
      let tc = 0;
      for (const it of cItems) {
        const w = it.weight != null && it.weight > 0 ? it.weight : 1;
        tc += w * (it.scoreA - it.scoreB - diffMean);
      }
      sumSqT += tc * tc;
    }
    seCluster = Math.sqrt((gCount / (gCount - 1)) * (sumSqT / (totalWeight * totalWeight)));
  }

  let icc = 0;
  if (gCount >= 2 && n > gCount) {
    const grandUnw = mean(diffs);
    let ssBetween = 0;
    let ssWithin = 0;
    let sumNcSq = 0;
    for (const cItems of clusterEntries) {
      const nc = cItems.length;
      const cDiffs = cItems.map((x) => x.scoreA - x.scoreB);
      const mc = mean(cDiffs);
      ssBetween += nc * (mc - grandUnw) ** 2;
      ssWithin += cDiffs.reduce((acc, d) => acc + (d - mc) ** 2, 0);
      sumNcSq += nc * nc;
    }
    const msB = ssBetween / (gCount - 1);
    const msW = ssWithin / (n - gCount);
    const n0 = (n - sumNcSq / n) / (gCount - 1);
    const denom = msB + (n0 - 1) * msW;
    if (denom > 0) {
      icc = (msB - msW) / denom;
    }
  }

  const deff = seIid > 0 ? Math.max(1, (seCluster / seIid) ** 2) : 1;
  const nEffective = n / deff;
  const mde80Iid = 2.8 * seIid;
  const mde80Cluster = 2.8 * seCluster;

  const iidBoot = pairedBootstrapTest(items, { iterations, seed: `${seed}:iid`, alpha });
  const ci95Iid: [number, number] = [iidBoot.ciLower, iidBoot.ciUpper];

  let ci95Cluster: [number, number] = [diffMean, diffMean];
  let pValueCluster = 1;
  const allZeroDiff = diffs.every((d) => Math.abs(d) < 1e-12);
  if (gCount >= 2 && !allZeroDiff) {
    const clusterAgg = clusterEntries.map((cItems) => {
      let cNum = 0;
      let cDen = 0;
      for (const it of cItems) {
        const w = it.weight != null && it.weight > 0 ? it.weight : 1;
        cNum += (it.scoreA - it.scoreB) * w;
        cDen += w;
      }
      return { cNum, cDen };
    });
    const rng = createSeededRng(seed);
    const bootDiffs: number[] = new Array(iterations);
    let leZero = 0;
    let geZero = 0;
    for (let b = 0; b < iterations; b++) {
      let bNum = 0;
      let bDen = 0;
      for (let j = 0; j < gCount; j++) {
        const picked = clusterAgg[Math.floor(rng() * gCount)];
        bNum += picked.cNum;
        bDen += picked.cDen;
      }
      const d = bDen > 0 ? bNum / bDen : 0;
      bootDiffs[b] = d;
      if (d <= 0) leZero++;
      if (d >= 0) geZero++;
    }
    bootDiffs.sort((a, b) => a - b);
    ci95Cluster = [
      bootDiffs[quantileIndex(iterations, alpha / 2)],
      bootDiffs[quantileIndex(iterations, 1 - alpha / 2)],
    ];
    pValueCluster = Math.min(1, (2 * Math.min(leZero, geZero)) / iterations);
  } else if (gCount === 1) {
    ci95Cluster = ci95Iid;
    pValueCluster = iidBoot.pValue;
  }

  const allLengths = items.flatMap((it) => [it.runsA?.length ?? 1, it.runsB?.length ?? 1]);
  const multiLengths = allLengths.filter((k) => k >= 2);
  const kMin = multiLengths.length > 0 ? Math.min(...multiLengths) : 1;
  const kMax = allLengths.length > 0 ? Math.max(...allLengths) : 1;

  const sideA = summarizeRepeatedSide(items.map((it) => it.runsA), passThreshold, kMin);
  const sideB = summarizeRepeatedSide(items.map((it) => it.runsB), passThreshold, kMin);
  const hasWithin = sideA.withinSd !== null || sideB.withinSd !== null;
  const withinNoiseSe = hasWithin ? Math.sqrt((sideA.varMeanSum + sideB.varMeanSum) / (n * n)) : null;

  return {
    sampleSize: n,
    clusterCount: gCount,
    meanA,
    meanB,
    diffMean,
    sdDiff,
    seIid,
    seCluster,
    icc,
    deff,
    nEffective,
    mde80Iid,
    mde80Cluster,
    ci95Iid,
    ci95Cluster,
    pValueIid: iidBoot.pValue,
    pValueCluster,
    kMin,
    kMax,
    withinSdA: sideA.withinSd,
    withinSdB: sideB.withinSd,
    withinNoiseSe,
    avgPassPowK_A: sideA.avgPassPowK,
    avgPassPowK_B: sideB.avgPassPowK,
    avgExact100PowK_A: sideA.avgExact100PowK,
    avgExact100PowK_B: sideB.avgExact100PowK,
  };
}
