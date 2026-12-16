import { expect, it } from 'vitest';
import { hashScenarioShort, verifyBenchmarkPack } from '@zxbench/core';
import { releasedBenchmark, selectReleasedPack } from './releasedBenchmark.js';

it('binds verified project, recovery and repair contracts only on new runs', () => {
  const expected = {
    'CP-L4-JV-002': 'c6e06de237f0f600',
    'CP-L4-TS-003': '0746fff980e4c2d8',
    'CP-L4-PY-004': '60e8e21b08dff503',
    'CP-L4-TS-002': '13b8dc338678e7fd',
    'CP-L3-JV-005': '978e1690d4da8822',
    'HA-CN-031-RECOVERY-1': '8a2929b83d9680e0',
  };
  const scenarioIds = Object.keys(expected);
  const { byId } = releasedBenchmark();
  const rows = scenarioIds.map(id => byId.get(id)!);
  const original = structuredClone(rows);
  const select = () => selectReleasedPack(rows, { scenarioIds, runsPerQuestion: 1 });
  const pack = select();
  verifyBenchmarkPack(pack);
  expect(Object.fromEntries(pack.scenarios.map(s => [s.id, hashScenarioShort(s)]))).toEqual(expected);
  expect(select().scenarios).toEqual(pack.scenarios);
  expect(rows).toEqual(original);
  expect(() => selectReleasedPack(pack.scenarios.map(s => ({ ...s, scenarioHash: 'stale-hash' })), { scenarioIds, runsPerQuestion: 1 })).toThrow(/out of sync/);
});
