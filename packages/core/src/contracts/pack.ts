import { createHash } from 'node:crypto';
import type { BenchmarkPack, Scenario } from '@zxbench/types';
import { checkScenarioEligibility } from './eligibility.js';

const compareLegacyKeys = (a: string, b: string) => a.localeCompare(b, 'en');
const compareCanonicalKeys = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function sorted(value: unknown, compare: (a: string, b: string) => number, observe?: (keys: string[]) => void): unknown {
  if (Array.isArray(value)) return value.map(item => sorted(item, compare, observe));
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object).sort(compare);
    observe?.(keys);
    return Object.fromEntries(keys.map(key => [key, sorted(object[key], compare, observe)]));
  }
  return value;
}

/** Persisted v1 identifiers use the original locale collation. */
export function snapshotHash(value: unknown): string {
  return digest(sorted(JSON.parse(JSON.stringify(value)), compareLegacyKeys));
}

/** Stable key ordering for new fingerprints that must distinguish every JSON key. */
export function canonicalSnapshotHash(value: unknown): string {
  return digest(['zxbench-snapshot-v2', sorted(JSON.parse(JSON.stringify(value)), compareCanonicalKeys)]);
}

export function createBenchmarkPack(scenarios: Scenario[], mode: 'development' | 'official' = 'development', now = Date.now()): BenchmarkPack {
  if (!scenarios.length) throw new Error('Benchmark pack is empty');
  if (new Set(scenarios.map(s => s.id)).size !== scenarios.length) throw new Error('Duplicate scenario IDs in benchmark pack');
  if (mode === 'official') {
    const rejected = scenarios.flatMap(s => {
      const reasons = checkScenarioEligibility(s).reasons;
      const until = (s.requirements as unknown as { validUntil?: string })?.validUntil;
      if (until && (!Number.isFinite(Date.parse(until)) || Date.parse(until) < now)) reasons.push('gold 已过期或有效期非法');
      return reasons.length ? [`${s.id}: ${reasons.join('; ')}`] : [];
    });
    if (rejected.length) throw new Error(`Official eligibility rejected (${rejected.length}): ${rejected.slice(0, 20).join('\n')}`);
  }
  const frozen: Scenario[] = JSON.parse(JSON.stringify([...scenarios].sort((a, b) => compareLegacyKeys(a.id, b.id))));
  let ambiguous = false;
  const observeOrder = (keys: string[]) => {
    ambiguous ||= keys.some((key, i) => i > 0 && compareLegacyKeys(keys[i - 1], key) === 0);
  };
  observeOrder(frozen.map(scenario => scenario.id));
  const legacyOrdered = sorted(frozen, compareLegacyKeys, observeOrder);
  if (!ambiguous) return { schemaVersion: 1, hash: digest(legacyOrdered), scenarios: frozen };

  const canonical = sorted(frozen.sort((a, b) => compareCanonicalKeys(a.id, b.id)), compareCanonicalKeys) as Scenario[];
  return { schemaVersion: 2, hash: canonicalSnapshotHash(canonical), scenarios: canonical };
}

export function verifyBenchmarkPack(pack: BenchmarkPack): void {
  if ((pack.schemaVersion !== 1 && pack.schemaVersion !== 2) || !Array.isArray(pack.scenarios) || !pack.scenarios.length ||
      new Set(pack.scenarios.map(s => s.id)).size !== pack.scenarios.length ||
      (pack.schemaVersion === 1 ? snapshotHash(pack.scenarios) : canonicalSnapshotHash(pack.scenarios)) !== pack.hash) {
    throw new Error('Benchmark snapshot integrity check failed');
  }
}
