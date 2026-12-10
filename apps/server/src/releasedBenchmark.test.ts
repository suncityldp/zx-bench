import { describe, expect, it } from 'vitest';
import { hasReleasedMaterial, releasedBenchmark, releasedDatabaseStatus, selectReleasedPack } from './releasedBenchmark.js';
import { buildProgressiveHistory, verifyBenchmarkPack } from '@zxbench/core';
import type { EvalRunConfig } from '@zxbench/types';

const config = { runsPerQuestion:1 } as EvalRunConfig;
const bank = [...releasedBenchmark().byId.values()];

describe('public default benchmark selection', () => {
  it('freezes all 973 publicly runnable instances representing 908 sources', () => {
    const rows = [...bank,{ ...bank[0],id:'CLI-CN-002' },{ ...bank[0],id:'unrelated-development' }];
    const pack = selectReleasedPack(rows,config);
    verifyBenchmarkPack(pack);
    expect(pack.scenarios).toHaveLength(973);
    expect(pack.scenarios.filter(s => !hasReleasedMaterial(s))).toEqual([]);
    const localOnly = bank.filter(s => !hasReleasedMaterial(s));
    expect(localOnly).toHaveLength(0);
    expect(new Set(pack.scenarios.map(s => s.benchmarkSource?.id ?? s.id)).size).toBe(908);
    expect(pack.scenarios.map(s => s.id)).not.toContain('CLI-CN-002');
    expect(pack.scenarios.map(s => s.id)).not.toContain('unrelated-development');
  });
  it('binds only new HX3-03-P3 runs to the clarified prompt and leaves the frozen bank untouched', () => {
    const group = bank.filter(s => /^HX3-03-P[1-4]$/.test(s.id));
    const pack = selectReleasedPack(group, { ...config, scenarioIds: group.map(s => s.id) });
    verifyBenchmarkPack(pack);
    const prior = group.find(s => s.id === 'HX3-03-P3')!;
    const revised = pack.scenarios.find(s => s.id === prior.id)!;
    expect(prior.scenarioVersion).toBe('1.1.0');
    expect(revised.scenarioVersion).toBe('1.2.0');
    expect(revised.scenarioHash).not.toBe(prior.scenarioHash);
    expect(revised.requirements).not.toEqual(prior.requirements);
    expect(revised.promptTemplate).toContain('不是问名册当前是否列了戊');
    expect(revised.promptTemplate).toContain('不是对当前名单已列齐的证明');
    expect(revised.promptTemplate).toContain('如"S01"，不要改写成数字1');
    expect(pack.scenarios.filter(s => s.id !== prior.id)).toEqual(group.filter(s => s.id !== prior.id));
    expect(releasedBenchmark().byId.get(prior.id)).toEqual(prior);
    const ref = '{"item":"result","answer":{"丁属于A":{"status":"insufficient","value":null,"sources":["S04"]},"戊应列入联合名册":{"status":"insufficient","value":null,"sources":["S03","S04"]}}}';
    expect(buildProgressiveHistory(group.find(s => s.id === 'HX3-03-P4')!, pack.scenarios,
      new Map(group.slice(0, 3).map(s => [s.id, { modelOutput: ref }]))).filter(m => m.role === 'user').at(-1)?.content)
      .toContain('不是问名册当前是否列了戊');
  });
  it('rejects obsolete source IDs even with explicit development mode', () => {
    expect(() => selectReleasedPack(bank,{ ...config,evaluationMode:'development',scenarioIds:['CLI-CN-002'] }))
      .toThrow(/outside released benchmark/);
  });
  it('rejects incomplete imports before inference instead of silently shrinking the pack', () => {
    expect(() => selectReleasedPack(bank.slice(1),config)).toThrow(/database incomplete/);
    expect(() => selectReleasedPack(bank.slice(1),config)).toThrow(/node scripts\/seed-benchmark\.mjs/);
  });
  it('rejects hash drift and retains the adopted frozen execution content', () => {
    const item = bank.find(s => s.benchmarkSource && hasReleasedMaterial(s))!;
    expect(() => selectReleasedPack([{ ...item,scenarioHash:'new-unapproved-version' }],
      { ...config,scenarioIds:[item.id] })).toThrow(/out of sync/);
    const pack = selectReleasedPack([item],{ ...config,evaluationMode:'official',scenarioIds:[item.id] });
    expect(pack.scenarios[0]).toEqual(item);
  });
});

describe('startup bank readiness', () => {
  it('reports an empty install and the missing migration definitions from an upgrade', () => {
    const empty = releasedDatabaseStatus([]);
    expect(empty.ready).toBe(false);
    expect(empty.missingIds).toHaveLength(973);
    const { migrationIds } = releasedBenchmark();
    const previous = bank.filter(s => !migrationIds.has(s.id));
    const result = releasedDatabaseStatus(previous);
    expect(result.ready).toBe(false);
    expect(result.missingIds).toHaveLength(190);
    expect(new Set(result.missingIds)).toEqual(migrationIds);
    expect(result.driftedIds).toEqual([]);
  });
  it('detects same-ID hash drift and accepts complete imports with unrelated rows', () => {
    const changed = bank.map((s, i) => i === 0 ? { ...s, scenarioHash:'stale' } : s);
    const result = releasedDatabaseStatus(changed);
    expect(result.ready).toBe(false);
    expect(result.missingIds).toEqual([]);
    expect(result.driftedIds).toEqual([bank[0].id]);
    expect(releasedDatabaseStatus([...bank,{ id:'custom',scenarioHash:'custom' }]).ready).toBe(true);
  });
});
