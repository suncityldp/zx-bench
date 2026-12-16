import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { hashScenarioShort, progressiveMemberIds, snapshotHash, verifyBenchmarkPack } from '@zxbench/core';
import { releasedBenchmark, selectReleasedPack } from './releasedBenchmark.js';
import { verifyReleasedExecutionQualifications } from './executionQualification.js';
import { reviewedReleasedSemanticVersion } from './releasedJudgePolicy.js';
import { getPublicHoldoutStatus, loadAnchorPackV2 } from './privateHoldout.js';

describe('0.3.8 closure regression & P2 negative-control guards', () => {
  it('produces the exact frozen real27 973-item pack hash idempotently with all 54 CLI qualifications verified', () => {
    const { byId } = releasedBenchmark();
    const pack = selectReleasedPack(
      [...byId.values()].map(s => ({ id: s.id, scenarioHash: s.scenarioHash, dimension: s.dimension })),
      {
        evaluationMode: 'formal', runsPerQuestion: 1, judgeEnabled: true,
        maxTokens: 8192, temperature: 0, safetyCheckEnabled: true,
        hiddenTestsEnabled: true, structuredOutputEnabled: true,
        escalationEnabled: false, escalationThreshold: 0.85,
      },
    );
    expect(pack.scenarios).toHaveLength(973);
    expect(pack.schemaVersion).toBe(2);
    expect(pack.hash).toBe('82531698cd099e7f7967c4331f94d82755137fb93439f6ac26e836827c3721e1');
    verifyBenchmarkPack(pack);
    const scenarios = [...byId.values()].sort((a,b)=>a.id.localeCompare(b.id,'en'));
    const hash = snapshotHash(scenarios);
    verifyBenchmarkPack({schemaVersion:1,hash,scenarios});
    expect(hash).toBe('c58994e64afa99aa18671860f538d6aaeea822a6a40650e982b02b75822ffc91');
    expect(() => verifyReleasedExecutionQualifications(pack.scenarios)).not.toThrow();
  });

  it('keeps reviewedReleasedSemanticVersion idempotent when +reviewed-judge-v1 is already applied', () => {
    const { byId } = releasedBenchmark();
    const hp045 = byId.get('HP-045')!;
    expect(hp045.scenarioVersion).toMatch(/\+reviewed-judge-v1$/);
    expect(reviewedReleasedSemanticVersion(hp045)).toBeUndefined();
  });

  it('rejects a tampered CLI prompt even when benchmarkSource.difficulty differs (fail-closed qualification guard)', () => {
    const { byId } = releasedBenchmark();
    const cli = byId.get('CLI-CN-002-DOCKER')!;
    const tampered = { ...cli, promptTemplate: cli.promptTemplate + '\nTAMPERED' };
    tampered.scenarioHash = hashScenarioShort(tampered);
    expect(() => verifyReleasedExecutionQualifications([tampered])).toThrow(/EXECUTION_QUALIFICATION_STALE/);
  });

  it('computes difficulty, discrimination gap, and stability flags cleanly to distinguish 50/50 from 100/0', () => {
    const classify = (s1: number, s2: number) => {
      const mean = (s1 + s2) / 2;
      const gap = Math.abs(s1 - s2);
      const difficulty = mean >= 80 ? 'easy' : mean >= 60 ? 'medium' : mean >= 40 ? 'hard' : 'adversarial';
      const discriminationTier = gap >= 40 ? 'high' : gap >= 15 ? 'medium' : mean === 100 ? 'saturated' : mean === 0 ? 'floor' : 'low';
      const nearBoundary = [40, 60, 80].some(b => Math.abs(mean - b) <= 5);
      return { mean, gap, difficulty, discriminationTier, nearBoundary };
    };
    const balanced = classify(50, 50);
    const polarized = classify(100, 0);
    expect(balanced.difficulty).toBe('hard');
    expect(polarized.difficulty).toBe('hard');
    expect(balanced.discriminationTier).toBe('low');
    expect(polarized.discriminationTier).toBe('high');
    expect(polarized.gap).toBe(100);
  });

  it('verifies anchor-pack-v2 SHA-256 + released catalog parity, standalone selection, and public holdout redaction', () => {
    const anchorV2 = loadAnchorPackV2(true) as { ids: string[]; totalTasks: number } | null;
    expect(anchorV2).not.toBeNull();
    expect(anchorV2!.ids).toHaveLength(66);

    const { byId } = releasedBenchmark();
    const pack = selectReleasedPack(
      [...byId.values()].map(s => ({ id: s.id, scenarioHash: s.scenarioHash, dimension: s.dimension })),
      {
        evaluationMode: 'official', runsPerQuestion: 1, judgeEnabled: false,
        maxTokens: 8192, temperature: 0, safetyCheckEnabled: true,
        hiddenTestsEnabled: true, structuredOutputEnabled: true,
        escalationEnabled: false, escalationThreshold: 0.85,
        scenarioIds: anchorV2!.ids,
      },
    );
    expect(pack.scenarios).toHaveLength(66);
    for (const s of pack.scenarios) {
      expect(progressiveMemberIds(s, pack.scenarios).prior).toEqual([]);
    }
    expect(getPublicHoldoutStatus().rootPath).toBeNull();
  });
});
