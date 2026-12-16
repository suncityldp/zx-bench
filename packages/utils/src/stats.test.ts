import { describe, expect, it } from 'vitest';
import {
  clusterRobustPairedStats,
  computePassPowK,
  createSeededRng,
  multiRunStats,
  pairedBootstrapTest,
  stratifiedBootstrapCI,
} from './index.js';

describe('stats bootstrap, paired test, and pass^k', () => {
  it('createSeededRng is deterministic for string and numeric seeds', () => {
    const a = createSeededRng('zxbench-2026');
    const b = createSeededRng('zxbench-2026');
    const c = createSeededRng('zxbench-2027');
    const seqA = Array.from({ length: 8 }, () => a());
    const seqB = Array.from({ length: 8 }, () => b());
    const seqC = Array.from({ length: 8 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('stratifiedBootstrapCI preserves stratum weights and determinism with 2000 iterations', () => {
    const items = [
      ...Array.from({ length: 12 }, (_, i) => ({ stratum: 'program', score: 70 + (i % 5) * 5, weight: 2 })),
      ...Array.from({ length: 12 }, (_, i) => ({ stratum: 'reasoning_math', score: 40 + (i % 4) * 10, weight: 1 })),
    ];
    const ci1 = stratifiedBootstrapCI(items, { iterations: 2000, seed: 'run-alpha' });
    const ci2 = stratifiedBootstrapCI(items, { iterations: 2000, seed: 'run-alpha' });
    expect(ci1).toEqual(ci2);
    expect(ci1.iterations).toBe(2000);
    expect(ci1.lower).toBeLessThanOrEqual(ci1.mean);
    expect(ci1.mean).toBeLessThanOrEqual(ci1.upper);
    expect(ci1.upper - ci1.lower).toBeGreaterThan(0);
  });

  it('pairedBootstrapTest distinguishes Significant separation vs Tie', () => {
    const clearGap = Array.from({ length: 24 }, (_, i) => ({
      id: `q-${i}`,
      stratum: i % 2 === 0 ? 'program' : 'agent_workflow',
      scoreA: 90 + (i % 3) * 5,
      scoreB: 55 + (i % 4) * 5,
    }));
    const sig = pairedBootstrapTest(clearGap, { iterations: 2000, seed: 'pair-gap' });
    expect(sig.significance).toBe('Significant');
    expect(sig.pValue).toBeLessThan(0.05);
    expect(sig.ciLower).toBeGreaterThan(0);
    expect(sig.diffMean).toBeGreaterThan(20);

    const noDiff = Array.from({ length: 24 }, (_, i) => ({
      id: `t-${i}`,
      stratum: i % 2 === 0 ? 'program' : 'agent_workflow',
      scoreA: 75 + (i % 2 === 0 ? 5 : -5),
      scoreB: 75 + (i % 2 === 0 ? -5 : 5),
    }));
    const tie = pairedBootstrapTest(noDiff, { iterations: 2000, seed: 'pair-tie' });
    expect(tie.significance).toBe('Tie');
    expect(tie.pValue).toBeGreaterThanOrEqual(0.05);
  });

  it('computePassPowK computes exact combinatorial C(c,k)/C(n,k) and wires into multiRunStats', () => {
    expect(computePassPowK(3, 5, 1)).toBeCloseTo(0.6, 10);
    expect(computePassPowK(2, 3, 2)).toBeCloseTo(1 / 3, 10);
    expect(computePassPowK(4, 5, 5)).toBe(0);
    expect(computePassPowK(5, 5, 5)).toBe(1);

    const stats = multiRunStats([100, 80, 40, 90, 70], ['correct', 'correct', 'incorrect', 'correct', 'correct']);
    expect(stats.runsPerQuestion).toBe(5);
    expect(stats.passRate).toBeCloseTo(0.8, 10);
    expect(stats.passPowK?.[1]).toBeCloseTo(0.8, 10);
    expect(stats.passPowK?.[2]).toBeCloseTo((4 * 3) / (5 * 4), 10);
    expect(stats.passPowK?.[5]).toBe(0);
    expect(stats.passPowKValue).toBe(0);
  });

  it('clusterRobustPairedStats matches IID when unclustered, penalizes heavy ICC clusters, and aggregates multi-run reliability', () => {
    const unclustered = Array.from({ length: 24 }, (_, i) => ({
      id: `u-${i}`,
      cluster: `u-${i}`,
      scoreA: i % 2 === 0 ? 90 : 60,
      scoreB: i % 3 === 0 ? 75 : 55,
    }));
    const uStats = clusterRobustPairedStats(unclustered, { iterations: 1000, seed: 'unclustered' });
    expect(uStats.clusterCount).toBe(24);
    expect(uStats.seCluster).toBeCloseTo(uStats.seIid, 6);
    expect(uStats.deff).toBeCloseTo(1, 6);
    expect(uStats.nEffective).toBeCloseTo(24, 5);
    expect(uStats.mde80Cluster).toBeCloseTo(2.8 * uStats.seCluster, 6);
    expect(uStats.withinSdA).toBeNull();

    // 4 clusters x 6 near-identical items -> high ICC (> 0.5), seCluster >> seIid, Deff >> 1.5
    const clustered = Array.from({ length: 24 }, (_, i) => {
      const c = Math.floor(i / 6);
      const baseDiff = [40, -35, 30, -25][c];
      const jitter = (i % 6) - 2.5;
      return {
        id: `c-${i}`,
        cluster: `fam-${c}`,
        scoreA: 55 + baseDiff / 2 + jitter,
        scoreB: 55 - baseDiff / 2,
      };
    });
    const cStats = clusterRobustPairedStats(clustered, { iterations: 1000, seed: 'clustered' });
    expect(cStats.clusterCount).toBe(4);
    expect(cStats.icc).toBeGreaterThan(0.5);
    expect(cStats.seCluster).toBeGreaterThan(cStats.seIid * 1.5);
    expect(cStats.deff).toBeGreaterThan(2.25);
    expect(cStats.nEffective).toBeLessThan(12);
    expect(cStats.ci95Cluster[1] - cStats.ci95Cluster[0]).toBeGreaterThan(cStats.ci95Iid[1] - cStats.ci95Iid[0]);

    // Multi-run reliability: k=3 repeats
    const multi = Array.from({ length: 6 }, (_, i) => ({
      id: `m-${i}`,
      cluster: `m-${i}`,
      scoreA: i < 4 ? 100 : (100 + 80 + 40) / 3,
      scoreB: (100 + 60 + 20) / 3,
      runsA: i < 4 ? [100, 100, 100] : [100, 80, 40],
      runsB: [100, 60, 20],
    }));
    const mStats = clusterRobustPairedStats(multi, { passThreshold: 80 });
    expect(mStats.kMin).toBe(3);
    expect(mStats.kMax).toBe(3);
    expect(mStats.withinSdA).toBeGreaterThan(0);
    expect(mStats.withinSdB).toBeCloseTo(40, 6);
    expect(mStats.withinNoiseSe).toBeGreaterThan(0);
    expect(mStats.avgPassPowK_A).toBeCloseTo(4 / 6, 6);
    expect(mStats.avgPassPowK_B).toBe(0);
    expect(mStats.avgExact100PowK_A).toBeCloseTo(4 / 6, 6);
    expect(mStats.avgExact100PowK_B).toBe(0);
  });
});
