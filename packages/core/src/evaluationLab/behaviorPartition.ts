import type { familyPairedDiscrimination } from './familyPairedDiscrimination.js';

type Report = ReturnType<typeof familyPairedDiscrimination>;
export interface PartitionPlan {
  evidenceLayer: 'strict_pairs' | 'recorded_outcomes';
  alpha: number;
  seed: number;
  minItemsPerGroup: number;
  minFamiliesPerGroup: number;
  candidates: { id: string; dimension: string; definition: string; evidence: string; groups: string[]; routes: Record<string, string> }[];
}
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const variance = (a: number[]) => { const m = mean(a); return mean(a.map(x => (x - m) ** 2)); };

/** Development-only, one-level diagnostic. No model calls, score changes or inference claims. */
export function behaviorPartition(report: Report, plan: PartitionPlan) {
  if (report.items.some(x => x.usage === 'confirmation')) throw Error('CONFIRMATION_RESULTS_FORBIDDEN_IN_SPLIT_SELECTION');
  if (!['strict_pairs', 'recorded_outcomes'].includes(plan.evidenceLayer) || !(plan.alpha >= 0 && plan.alpha <= 1) || !Number.isInteger(plan.seed) || plan.seed < 0 || plan.seed > 0xffffffff
    || !Number.isInteger(plan.minItemsPerGroup) || plan.minItemsPerGroup < 1
    || !Number.isInteger(plan.minFamiliesPerGroup) || plan.minFamiliesPerGroup < 1
    || plan.candidates.length > 6 || new Set(plan.candidates.map(c => c.id)).size !== plan.candidates.length) throw Error('Invalid development partition plan');
  const metrics = (items: Report['items']) => {
    const left = items.map(x => x.left.meanScore! / 100), right = items.map(x => x.right.meanScore! / 100);
    return { within: (variance(left) + variance(right)) / 2, separation: variance([mean(left), mean(right)]),
      acrossMean: (mean(left) + mean(right)) / 2, left: mean(left), right: mean(right) };
  };
  const candidates = plan.candidates.map(rule => {
    if (!rule.id || !rule.definition || !rule.evidence || rule.groups.length < 2 || rule.groups.length > 3 || new Set(rule.groups).size !== rule.groups.length) throw Error('Explicit semantic rule and 2–3 distinct groups required');
    const declared = report.items.filter(x => x.dimension === rule.dimension);
    const routes = rule.routes;
    if (Object.entries(routes).some(([id, group]) => !declared.some(x => x.questionId === id) || !rule.groups.includes(group))) throw Error('Unknown item or group in semantic routes');
    const unrouted = declared.filter(x => !Object.hasOwn(routes, x.questionId)).map(x => x.questionId);
    const admit = (x: Report['items'][number]) => plan.evidenceLayer === 'strict_pairs' ? x.paired : x.observedPair;
    const eligible = declared.filter(admit);
    const excluded = declared.filter(x => !admit(x)).map(x => ({ questionId: x.questionId, reasons: x.exclusions }));
    const groups = rule.groups.map(label => ({ label, items: eligible.filter(x => routes[x.questionId] === label) }));
    const coverage = { declaredItems: declared.length, pairedItems: eligible.length, excluded, unrouted,
      groups: groups.map(g => ({ label: g.label, items: g.items.length, families: new Set(g.items.map(x => x.familyId).filter(Boolean)).size,
        unknownFamilyItems: g.items.filter(x => !x.familyId).length })) };
    if (unrouted.length || groups.some(g => !g.items.length)) {
      return { id: rule.id, dimension: rule.dimension, definition: rule.definition, evidence: rule.evidence, coverage, state: 'insufficient_evidence' as const, gains: null };
    }
    const root = metrics(eligible);
    const children = groups.map(g => ({ label: g.label, weight: g.items.length / eligible.length, ...metrics(g.items) }));
    const intra = root.within - children.reduce((s, g) => s + g.weight * g.within, 0);
    const inter = children.reduce((s, g) => s + g.weight * g.separation, 0) - root.separation;
    const common = children.reduce((s, g) => s + g.weight * (g.acrossMean - root.acrossMean) ** 2, 0);
    const sufficient = groups.every(g => g.items.length >= plan.minItemsPerGroup && new Set(g.items.map(x => x.familyId).filter(Boolean)).size >= plan.minFamiliesPerGroup);
    return { id: rule.id, dimension: rule.dimension, definition: rule.definition, evidence: rule.evidence, coverage, state: sufficient ? 'exploratory' as const : 'insufficient_evidence' as const,
      gains: { intra, inter, commonDifficulty: common, identityResidual: intra - inter - common, objective: plan.alpha * intra + (1 - plan.alpha) * inter }, root, children };
  });
  let seed = plan.seed >>> 0;
  const random = () => { seed += 0x6d2b79f5; let t = seed; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const dimensions = [...new Set(plan.candidates.map(c => c.dimension))].map(dimension => {
    const feasible = candidates.filter(c => c.dimension === dimension && c.state === 'exploratory' && c.gains);
    // All rules in a dimension see exactly the same complete paired parent matrix.
    const best = [...feasible].sort((a, b) => b.gains!.objective - a.gains!.objective || a.id.localeCompare(b.id))[0];
    return { dimension, semanticBaseline: feasible[0]?.id ?? null,
      seededRandomBaseline: feasible.length ? feasible[Math.floor(random() * feasible.length)].id : null,
      behaviorSelected: best && best.gains!.objective > 1e-12 ? best.id : null,
      sameCandidatePoolAndConstraints: true, feasibleCandidates: feasible.length };
  });
  return { version: 'development-behavior-partition-v1', state: 'exploratory_not_confirmed', scoreScale: '0..1',
    weighting: 'equal items and equal models; population variance; one level within each dimension', plan,
    candidates, dimensions, modelCalls: 0, changedHistoricalScores: 0, diagnosticConfirmation: 'not_run', generationGain: 'not_run',
    limits: ['Rules supplied offline; no claim of blind authoring without access evidence.', 'Explicit evidence layer; recorded outcomes may differ in budget/backend conditions and never establish a controlled effect.',
      'Candidate selection is adaptive development analysis, not confirmatory inference or causal attribution.', 'No new sample-size gate or grouping objective replaces original120/67/119 and70/10.'] };
}
