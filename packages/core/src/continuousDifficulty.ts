import type { Scenario } from '@zxbench/types';
import { difficultyTable } from './continuousTable.js';

import { D1_VERSION } from '@zxbench/types';
export { D1_VERSION };
type Source = NonNullable<Scenario['benchmarkSource']>;
export type ContinuousDifficulty = NonNullable<Source['continuousDifficulty']>;

const catalogue = new Map<string, { difficulty: ContinuousDifficulty; bindings: Map<string, string> }>();
for (const [id, value, calibrated, bindings] of difficultyTable) {
  if (catalogue.has(id) || !Number.isFinite(value) || value < 0 || value > 1 ||
      !bindings.length || new Map(bindings).size !== bindings.length) {
    throw new Error('Invalid D1 calibration for ' + id);
  }
  catalogue.set(id, { difficulty: Object.freeze({ version: D1_VERSION, value, calibrated }), bindings: new Map(bindings) });
}

function lookup(sourceId: string, id: string, digest: string | undefined): ContinuousDifficulty {
  const row = catalogue.get(sourceId);
  if (!row || !digest || row.bindings.get(id) !== digest) throw new Error('D1 binding mismatch for ' + id);
  return row.difficulty;
}

/** Only called when selecting a new published pack. Historical packs are self-contained. */
export function freezeContinuousDifficulty(s: Scenario): Scenario {
  const source = s.benchmarkSource;
  if (!source) throw new Error('Missing published source for ' + s.id);
  return { ...s, benchmarkSource: { ...source, continuousDifficulty: lookup(source.id, s.id, s.scenarioHash) } };
}

export function continuousWeight(d: ContinuousDifficulty): number | undefined {
  if (!d || d.version !== D1_VERSION || typeof d.calibrated !== 'boolean' ||
      !Number.isFinite(d.value) || d.value < 0 || d.value > 1) throw new Error('Invalid frozen D1 difficulty');
  return d.calibrated ? 1 + d.value : undefined;
}

export function officeDifficultyOverrides(version: string | undefined, cases: Array<{id: string; manifestSha256: string}>) {
  if (version === undefined) return undefined;
  if (version !== D1_VERSION) throw new Error('Unknown office difficulty version');
  const weights = new Map<string, number>();
  for (const item of cases) {
    const weight = continuousWeight(lookup(item.id, item.id, item.manifestSha256));
    if (weight !== undefined) weights.set(item.id, weight);
  }
  return weights;
}
