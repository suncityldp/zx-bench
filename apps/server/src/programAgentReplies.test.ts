import { it, expect, vi } from 'vitest';
import { hashScenarioShort, verifyBenchmarkPack } from '@zxbench/core';
import { nativeReplyLimit, programLogRuntime } from '../../../packages/core/src/evaluationLab/programAgentReplies.js';
import type { EvalRunConfig } from '@zxbench/types';

it('removes the 28-reply budget only for newly selected engineering tasks after fixture fixes', async () => {
  vi.stubEnv('ZXBENCH_EDITION', '040');
  try {
    const { releasedBenchmark, selectReleasedPack } = await import('./releasedBenchmark.js');
    const bank = releasedBenchmark().byId;
    const pack = selectReleasedPack([...bank.values()], { runsPerQuestion: 1 } as EvalRunConfig);
    verifyBenchmarkPack(pack);
    const revised = pack.scenarios.filter(s => s.scenarioVersion.endsWith('+program-deadline-only-v1'));
    expect(revised).toHaveLength(60);
    for (const s of revised) {
      expect(s.id).toMatch(/^NEXT-PR-AGENT-/);
      expect(hashScenarioShort(s)).toBe(s.scenarioHash);
      const frozen = bank.get(s.id)!;
      expect(programLogRuntime(s)?.path).toBe('data/execution/program-engineering/runtime-v4.mjs');
      expect(programLogRuntime(frozen)).toBeUndefined();
      const prompt = JSON.parse(s.promptTemplate);
      expect(prompt.delivery.maximumRepliesPerProfile).toBeNull();
      expect(prompt.delivery.trajectoryAllowanceMilliseconds).toBeUndefined();
      expect(prompt.task.sourceId).toBe(s.id);
      expect(nativeReplyLimit(frozen, 28, 3600000)).toBe(28);
      expect(nativeReplyLimit(s, 28, 3600000)).toBeNull();
      expect(() => nativeReplyLimit(s, 28, 0)).toThrow('INVALID_PROGRAM_AGENT_REPLY_POLICY');
      expect(() => nativeReplyLimit(s, 12, 3600000)).toThrow('INVALID_PROGRAM_AGENT_REPLY_POLICY');
    }
    const membership = revised.find(s => s.id === 'NEXT-PR-AGENT-040')!;
    expect(membership.scenarioVersion).toContain('+membership-fixture-v1');
    expect(membership.requirements).toMatchObject({
      nativeSource: { binding: { path: 'data/execution/program-native-membership-v1.json' } },
    });
  } finally {
    vi.unstubAllEnvs();
  }
});
