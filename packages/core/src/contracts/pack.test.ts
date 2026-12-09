import { describe, expect, it } from 'vitest';
import type { BenchmarkPack, Scenario } from '@zxbench/types';
import { canonicalSnapshotHash, createBenchmarkPack, snapshotHash, verifyBenchmarkPack } from './pack.js';

const keys = ['\u00e9', 'e\u0301', 'tag'] as const;
const payload = (positions: readonly number[]) => Object.fromEntries(positions.map(index => [keys[index], index + 1]));
const scenario = (id: string, properties: ReturnType<typeof payload>) =>
  ({ id, promptTemplate: 'saved prompt', requirements: { toolSchema: { properties } } }) as unknown as Scenario;

describe('benchmark fingerprint compatibility', () => {
  it('retains both original fingerprints, including the legacy key-order distinction', () => {
    const historical = Object.fromEntries([[keys[0], 1], [keys[1], 2]]);
    const reordered = Object.fromEntries([[keys[1], 2], [keys[0], 1]]);
    expect(snapshotHash(historical)).toBe('f126472a603049b5f986bb8f35ba8b5fbace9e37c2d5b2abf5ad131a166835b6');
    expect(snapshotHash(reordered)).toBe('a7962fb10dc1255be368ece9c22b2256605921dc6d0a8c9409d3ee406bcb86e5');
    const scenarios = [scenario('legacy', historical)];
    const legacy = { schemaVersion: 1, hash: snapshotHash(scenarios), scenarios } as const satisfies BenchmarkPack;
    const saved = JSON.parse(JSON.stringify(legacy));
    verifyBenchmarkPack(saved);
    expect(saved).toEqual(legacy);
    expect(() => verifyBenchmarkPack({ ...saved, scenarios: [scenario('legacy', reordered)] })).toThrow('integrity');
    expect(() => verifyBenchmarkPack({ ...saved, schemaVersion: 2 })).toThrow('integrity');
  });

  it('canonicalizes nested keys and scenario order for every permutation with collation ties', () => {
    const permutations = [[0,1,2], [0,2,1], [1,0,2], [1,2,0], [2,0,1], [2,1,0]];
    const expected = createBenchmarkPack([scenario(keys[0], payload([0,1,2])), scenario(keys[1], payload([0,1,2]))]);
    for (const permutation of permutations) {
      const properties = payload(permutation);
      const rows = [scenario(keys[0], properties), scenario(keys[1], properties)];
      expect(canonicalSnapshotHash(properties)).toBe(canonicalSnapshotHash(payload([0,1,2])));
      for (const input of [rows, [...rows].reverse()]) {
        const actual = createBenchmarkPack(input);
        expect(actual.schemaVersion).toBe(2);
        expect(actual).toEqual(expected);
        expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
        verifyBenchmarkPack(actual);
        expect(() => verifyBenchmarkPack({ ...actual, scenarios: [...actual.scenarios].reverse() })).toThrow('integrity');
      }
      const different = createBenchmarkPack([scenario(keys[0], { ...properties, [keys[1]]: 777 }), rows[1]]);
      expect(different.hash).not.toBe(expected.hash);
    }
    expect(canonicalSnapshotHash([1, 2])).not.toBe(canonicalSnapshotHash([2, 1]));
  });

  it('keeps ordinary packs at their legacy version and chooses v2 for either conflict alone', () => {
    const ordinary = [scenario('B', { a: 1 }), scenario('A', { z: 2 })];
    const original = { schemaVersion: 1, scenarios: [...ordinary].reverse(), hash: snapshotHash([...ordinary].reverse()) };
    expect(createBenchmarkPack(ordinary)).toEqual(original);
    expect(createBenchmarkPack([scenario('A', payload([0,1,2]))]).schemaVersion).toBe(2);
    expect(createBenchmarkPack([scenario(keys[0], {}), scenario(keys[1], {})]).schemaVersion).toBe(2);
  });
});
