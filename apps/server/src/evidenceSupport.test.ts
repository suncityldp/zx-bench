import { it, expect } from 'vitest';
import { buildProgressiveHistory, EVIDENCE_SUPPORT_VERSION, EVIDENCE_STATUS_VERSION, ultraBatchPartEvaluator, verifyBenchmarkPack } from '@zxbench/core';
import { releasedBenchmark, selectReleasedPack } from './releasedBenchmark.js';

it('binds the evidence revisions and rebuilds licence history without leaking later documents', async () => {
  const pack = selectReleasedPack([...releasedBenchmark().byId.values()], { runsPerQuestion: 1 });
  verifyBenchmarkPack(pack);
  const updated = pack.scenarios.filter(s => s.scenarioVersion === EVIDENCE_SUPPORT_VERSION);
  expect(updated.map(s => s.id).sort()).toEqual(['HX3-05-P4','HX3-09-P3','HX3-10-P2']);
  expect(pack.scenarios.filter(s => s.scenarioVersion === EVIDENCE_STATUS_VERSION).map(s => s.id).sort())
    .toEqual([
      'DX3-01-P4', 'HX3-02-P1', 'HX3-03-P1', 'HX3-03-P2', 'HX3-03-P4',
      'HX3-04-P4', 'HX3-05-P3', 'HX3-10-P3', 'HX3-10-P4',
    ]);
  const group = pack.scenarios.filter(s => s.id.startsWith('HX3-10-'));
  const last = group.find(s => s.id === 'HX3-10-P4')!;
  const history = buildProgressiveHistory(last, group, new Map(group.slice(0,3).map(s =>
    [s.id, {modelOutput:'{"item":"result","answer":{}}'}]))).filter(m => m.role === 'user');
  expect(history).toHaveLength(3);
  expect(history[1].content).toContain('指定日期提供有效授权');
  expect(history[1].content).not.toContain('日9签发');
  expect(history[2].content).not.toContain('补交费用');
  const drift = {...last, promptTemplate:last.promptTemplate + ' changed'};
  expect((await ultraBatchPartEvaluator.evaluate(drift, '{}', {} as never)).environmentError).toBe(true);
});
