import type { Scenario } from '@zxbench/types';
import { scoringVersionFor, normalizeDimension, buildDimAvgWeightLookups, classifyEngineeringFailure, computeDifficultyWeightedDimAvgs } from './scoring.js';
import type { DimAvgExclusionStats, EngineeringFailureInput } from './scoring.js';

type ScoreRow = EngineeringFailureInput & { scenarioId: string; dimension: string; totalScore: number };

/** Source weights and completeness are resolved from this frozen selection. */
export function computeSourceQuestionDimAvgs(results: ScoreRow[], scenarios: Scenario[], statsOut?: DimAvgExclusionStats): Map<string, number> {
  scoringVersionFor(scenarios);
  const byId = new Map(scenarios.map(s => [s.id,s]));
  const seen = new Set<string>();
  if (byId.size !== scenarios.length) throw new Error('Duplicate scenario in frozen selection');
  const weights: Parameters<typeof buildDimAvgWeightLookups>[0] = [...scenarios];
  const projected: ScoreRow[] = [];
  const groups = new Map<string, { scenario: Scenario; expected: Set<string>; rows: ScoreRow[] }>();
  for (const scenario of scenarios) {
    const source = scenario.benchmarkSource;
    if (!source) continue;
    const key = `${source.releaseId}/${source.id}`;
    const group = groups.get(key) ?? { scenario, expected: new Set<string>(), rows: [] };
    const first = group.scenario.benchmarkSource?.continuousDifficulty;
    if (first?.value !== source.continuousDifficulty?.value || first?.calibrated !== source.continuousDifficulty?.calibrated) {
      throw new Error('Inconsistent source weights for ' + key);
    }
    group.expected.add(scenario.id);
    groups.set(key, group);
  }
  for (const row of results) {
    const scenario = byId.get(row.scenarioId);
    if (!scenario) continue;
    if (seen.has(row.scenarioId)) throw new Error('Duplicate result for ' + row.scenarioId);
    seen.add(row.scenarioId);
    const source = scenario.benchmarkSource;
    if (!source) { projected.push(row); continue; }
    const key = `${source.releaseId}/${source.id}`;
    const group = groups.get(key);
    if (!group) continue;
    group.rows.push(row);
  }
  for (const [key,{ scenario,expected,rows }] of groups) {
    const source = scenario.benchmarkSource!;
    const dimension = normalizeDimension(source.dimension ?? scenario.dimension);
    weights.push({ id: key, continuousDifficulty: source.continuousDifficulty, difficulty: source.difficulty ?? scenario.difficulty,
      category: source.category ?? scenario.category, requirements: source.requirements ?? scenario.requirements });
    // Exclude invalid source groups; averaging only successful
    // instances would improve a source score when its harder instance failed.
    const failed = rows.filter(r => classifyEngineeringFailure(r));
    if (failed.length) {
      const lookup = buildDimAvgWeightLookups(scenarios);
      computeDifficultyWeightedDimAvgs(failed,lookup.difficultyLookup,lookup.attackLookup,lookup.weightOverrideLookup,statsOut);
      continue;
    }
    const missing = expected.size - new Set(rows.map(r => r.scenarioId)).size;
    if (missing > 0) {
      if (statsOut) {
        statsOut.excludedTotal += expected.size;
        statsOut.excludedByDimension.set(dimension, (statsOut.excludedByDimension.get(dimension) ?? 0) + expected.size);
        statsOut.excludedByKind.set('incomplete_source', (statsOut.excludedByKind.get('incomplete_source') ?? 0) + expected.size);
      }
      continue;
    }
    projected.push({ scenarioId:key, dimension,
      totalScore:rows.reduce((sum,r) => sum+r.totalScore,0)/rows.length });
  }
  const lookup = buildDimAvgWeightLookups(weights);
  return computeDifficultyWeightedDimAvgs(projected,lookup.difficultyLookup,lookup.attackLookup,lookup.weightOverrideLookup,statsOut);
}
