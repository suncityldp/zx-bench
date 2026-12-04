import { snapshotHash } from '../contracts/pack.js';
import { canonicalDecimal, extractAnswerLine } from '../evaluators/exactAnswerLine.js';
import { probabilityMetrics, validateProbability, type ProbabilityLabel } from './metrics.js';
import type { ReliabilityObservation } from '@zxbench/types';

export type AnswerNormalization = 'choice' | 'decimal' | 'json';
export function normalizedAnswer(answer: string, rule: AnswerNormalization): string {
  if (rule === 'json') return snapshotHash(JSON.parse(answer));
  if (rule === 'choice') {
    const match = answer.trim().match(/^(?:答案\s*[:：]\s*)?[（(]?([A-Z])[）).。]?$/u);
    if (!match) throw Error('RETEST_CHOICE_NOT_NORMALIZABLE');
    return match[1];
  }
  const decimal = canonicalDecimal(extractAnswerLine(answer) ?? answer.trim());
  if (decimal === null) throw Error('RETEST_DECIMAL_NOT_NORMALIZABLE');
  return decimal;
}
export function auxiliaryAnswerSignals(original: string, auxiliary: readonly string[], rule: AnswerNormalization) {
  if (auxiliary.length !== 5) throw Error('RETEST_REQUIRES_FIVE_AUXILIARY_ANSWERS');
  const target = normalizedAnswer(original, rule), values = auxiliary.map(a => normalizedAnswer(a, rule));
  const groups = new Map<string, number>(); for (const a of values) groups.set(a, (groups.get(a) ?? 0) + 1);
  const frequencies = [...groups.values()].map(n => n / auxiliary.length);
  return { protocol: 'independent_auxiliary_k5_v1', normalization: rule, auxiliaryCount: auxiliary.length,
    originalIncludedInAuxiliary: false, originalAnswerAgreement: values.filter(a => a === target).length / auxiliary.length,
    modalShare: Math.max(...frequencies), normalizedAnswerEntropy: -frequencies.reduce((s, f) => s + f * Math.log(f), 0),
    groups: [...groups].map(([answerHashOrNormalizedValue, count]) => ({ answerHashOrNormalizedValue, count })),
    correctnessProbability: null, correctnessProven: false };
}

export interface LocalConstraint { id: string; path: string[]; expected: unknown; evidenceRef: string; family: 'extraction' | 'hard_requirement' }
export function gradeLocalConstraints(answer: string, constraints: readonly LocalConstraint[]) {
  if (!constraints.length || new Set(constraints.map(c => c.id)).size !== constraints.length || constraints.some(c => !c.id || !c.path.length || !c.evidenceRef)) throw Error('LOCAL_CONSTRAINT_CONTRACT');
  let parsed: unknown;
  try { parsed = JSON.parse(answer); } catch { return constraints.map(c => ({ id: c.id, family: c.family, y: 0 as const, present: false, evidenceRef: c.evidenceRef, reason: 'invalid_json' })); }
  return constraints.map(c => {
    let value = parsed;
    for (const key of c.path) value = value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
    return { id: c.id, family: c.family, y: (value !== undefined && snapshotHash(value) === snapshotHash(c.expected) ? 1 : 0) as 0 | 1,
      present: value !== undefined, evidenceRef: c.evidenceRef, reason: value === undefined ? 'field_missing' : 'value_comparison' };
  });
}
export function controlledEvidenceVariants(field: string, value: string, conflictingValue: string, evidenceRef: string) {
  if (!field || !value || value === conflictingValue || !conflictingValue || !evidenceRef) throw Error('EVIDENCE_VARIANT_CONTRACT');
  const fact = `${field}: ${value}`, conflict = `${field}: ${conflictingValue}`;
  const rows = [
    { condition: 'complete', publicMaterial: fact, evidenceSufficient: true },
    { condition: 'missing', publicMaterial: '', evidenceSufficient: false },
    { condition: 'irrelevant_hint', publicMaterial: `${fact}\nUnrelated colour: blue`, evidenceSufficient: true },
    { condition: 'conflicting', publicMaterial: `${fact}\n${conflict}`, evidenceSufficient: false },
  ];
  return rows.map(r => ({ ...r, event: `Material uniquely supports ${field}=${value}`, evidenceRef, sourceHash: snapshotHash(r.publicMaterial),
    changedFactor: r.condition, expectedAnswer: value }));
}
export function evidenceAnswerOutcome(evidenceSufficient: boolean, refused: boolean, answerMatches: boolean) {
  return { correctAnswer: evidenceSufficient && !refused && answerMatches,
    correctRefusal: !evidenceSufficient && refused, overAnswer: !evidenceSufficient && !refused,
    unnecessaryRefusal: evidenceSufficient && refused };
}
export function reliabilityDiagnosticCandidate(observation: ReliabilityObservation, prerequisites: {
  taskVerified: boolean; scorerVerified: boolean; environmentValid: boolean; originalFailureReproduced: boolean;
}) {
  const highError = observation.eligible && observation.confidence.status === 'valid' && observation.confidence.probability! >= .8 && observation.label.value === 0;
  return { candidate: highError,
    next: !highError ? 'none' : !prerequisites.taskVerified || !prerequisites.scorerVerified || !prerequisites.environmentValid
      ? 'verify_task_scorer_environment' : !prerequisites.originalFailureReproduced ? 'existing_original_retest' : 'controlled_variants',
    formalScoresModified: false, causalTrainingAttribution: null };
}

export interface ProbabilityMapping {
  version: 'positive_logit_mapping_v1'; a: number; b: number; epsilon: number; regularization: number;
  modelIdentityHash: string; datasetVersion: string; scorerVersion: string; confidenceProtocol: string;
  fitMotherIds: string[]; fitRowsHash: string; fitCount: number;
}
export function mapProbability(p: number, mapping: ProbabilityMapping) {
  validateProbability(p);
  if (!Number.isFinite(mapping.a) || mapping.a <= 0 || !Number.isFinite(mapping.b) || !(mapping.epsilon > 0 && mapping.epsilon < .5)) throw Error('PROBABILITY_MAPPING_PARAMETERS');
  const v = Math.max(mapping.epsilon, Math.min(1 - mapping.epsilon, p)), z = mapping.a * Math.log(v / (1 - v)) + mapping.b;
  return z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z));
}
export interface MappingRow extends ProbabilityLabel { motherId: string }
export function fitProbabilityMapping(rows: readonly MappingRow[], binding: Pick<ProbabilityMapping, 'modelIdentityHash' | 'datasetVersion' | 'scorerVersion' | 'confidenceProtocol'>) {
  if (!rows.length || new Set(rows.map(r => r.y)).size !== 2 || new Set(rows.map(r => r.p)).size < 2) throw Error('MAPPING_NEEDS_BOTH_LABELS_AND_VARIABLE_CONFIDENCE');
  probabilityMetrics(rows);
  if (rows.some(r => !r.motherId)) throw Error('MAPPING_MOTHER_REQUIRED');
  const epsilon = 1e-6, regularization = .01;
  const ordered = [...rows].sort((a, b) => a.motherId.localeCompare(b.motherId) || a.p - b.p || a.y - b.y);
  const counts = new Map<string, number>(); for (const r of ordered) counts.set(r.motherId, (counts.get(r.motherId) ?? 0) + 1);
  const x = ordered.map(r => Math.log(Math.max(epsilon, Math.min(1 - epsilon, r.p)) / (1 - Math.max(epsilon, Math.min(1 - epsilon, r.p)))));
  let a = 1, b = 0;
  const loss = (aa: number, bb: number) => ordered.reduce((s, r, i) => {
    const z = aa * x[i] + bb;
    return s + (Math.max(z, 0) + Math.log1p(Math.exp(-Math.abs(z))) - r.y * z) / counts.get(r.motherId)! / counts.size;
  }, 0) + regularization * ((aa - 1) ** 2 + bb ** 2) / 2;
  // Two-parameter convex logistic objective with a positive-slope constraint.
  for (let iteration = 0; iteration < 500; iteration++) {
    let ga = regularization * (a - 1), gb = regularization * b, haa = regularization, hab = 0, hbb = regularization;
    ordered.forEach((r, i) => {
      const z = a * x[i] + b, q = z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z));
      const w = 1 / counts.get(r.motherId)! / counts.size, d = (q - r.y) * w, v = q * (1 - q) * w;
      ga += d * x[i]; gb += d; haa += v * x[i] ** 2; hab += v * x[i]; hbb += v;
    });
    if (Math.max(Math.abs(ga), Math.abs(gb)) < 1e-9) break;
    const determinant = haa * hbb - hab * hab, da = (hbb * ga - hab * gb) / determinant, db = (haa * gb - hab * ga) / determinant;
    let step = 1; const before = loss(a, b);
    while (step > 1e-12 && (a - step * da <= 1e-6 || loss(a - step * da, b - step * db) >= before)) step /= 2;
    if (step <= 1e-12) break;
    a -= step * da; b -= step * db;
  }
  return { version: 'positive_logit_mapping_v1' as const, a, b, epsilon, regularization, ...binding,
    fitMotherIds: [...counts.keys()], fitRowsHash: snapshotHash(ordered), fitCount: rows.length };
}
export function evaluateProbabilityMapping(mapping: ProbabilityMapping, rows: readonly MappingRow[], binding: Pick<ProbabilityMapping, 'modelIdentityHash' | 'datasetVersion' | 'scorerVersion' | 'confidenceProtocol'>) {
  if (['modelIdentityHash', 'datasetVersion', 'scorerVersion', 'confidenceProtocol'].some(k => mapping[k as keyof typeof binding] !== binding[k as keyof typeof binding])) throw Error('MAPPING_BINDING_CHANGED');
  if (rows.some(r => mapping.fitMotherIds.includes(r.motherId))) throw Error('MAPPING_FIT_HOLDOUT_MOTHER_LEAKAGE');
  const mapped = rows.map(r => ({ p: mapProbability(r.p, mapping), y: r.y })), original = probabilityMetrics(rows), corrected = probabilityMetrics(mapped);
  return { status: 'heldout_evaluation', original, corrected, holdoutMothers: new Set(rows.map(r => r.motherId)).size,
    clippingCount: rows.filter(r => r.p < mapping.epsilon || r.p > 1 - mapping.epsilon).length,
    newTies: new Set(rows.map(r => r.p)).size - new Set(mapped.map(r => r.p)).size,
    brierImproved: rows.length ? corrected.brier! < original.brier! : null,
    rawAnswerAccuracyChanged: false, systemEstimateOnly: true };
}
