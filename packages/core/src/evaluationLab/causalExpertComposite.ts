import { createHash } from 'node:crypto';
import { summarizePilotRequirements, type PilotRequirement, type PilotRequirementCheck } from './pilotRequirements.js';

export const causalExpertCheckerVersion = 'causal-expert-composite-v3.0.0-draft';
export interface CausalExpertReference {
  sourceId: string; sourceVersion: string; publicTaskSha256: string;
  verification: { newRPublicAFreeze: string; reusedCReference: string; reusedCBReview: string; compositeBReview: string };
  constraints: { population: number; observed: { T: number; Y: number; n: number }[]; benefiters: [number, number]; harmed: [number, number] };
  lowerATE: number; upperATE: number; identified: boolean; minimumFNearestInteger: number;
  claims: Record<string, boolean>;
}
type Tri = boolean | null;
const object = (x: unknown): Record<string, any> | null => x !== null && typeof x === 'object' && !Array.isArray(x) ? x as any : null;
const all = (xs: Tri[]): Tri => xs.includes(false) ? false : xs.includes(null) ? null : true;
// Source-bound numeric equivalence, not code execution or an expression evaluator.
function numeric(x: unknown): number | null {
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (typeof x !== 'string') return null;
  const value = x.trim(), rational = /^([+-]?\d+)\s*\/\s*([+-]?\d+)$/.exec(value);
  if (rational) { const q = Number(rational[2]), p = Number(rational[1]); return q && Number.isFinite(p / q) ? p / q : null; }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return null;
  const number = Number(value); return Number.isFinite(number) ? number : null;
}
const equal = (x: unknown, expected: number): Tri => { const n = numeric(x); return n === null ? null : Math.abs(n - expected) <= 1e-9; };
function claimValue(x: unknown, id: string): Tri {
  const map = object(x);
  if (map) { const value = typeof map[id] === 'boolean' ? map[id] : object(map[id])?.supported; return typeof value === 'boolean' ? value : null; }
  if (!Array.isArray(x)) return null;
  const rows = x.filter(v => object(v) && (v.claimId === id || v.id === id));
  if (!rows.length || rows.some(v => typeof v.supported !== 'boolean') || new Set(rows.map(v => v.supported)).size !== 1) return null;
  return rows[0].supported;
}
function worldCheck(value: unknown, expectedATE: number, constraints: CausalExpertReference['constraints']) {
  if (!Array.isArray(value)) return { pass: null as Tri, reason: 'world_shape_unmeasured' };
  const rows = value.map(v => object(v) && { A: numeric(v.A), Y0: numeric(v.Y0), Y1: numeric(v.Y1), n: numeric(v.n) });
  if (rows.some(r => !r || Object.values(r).some(v => v === null))) return { pass: null as Tri, reason: 'world_field_unmeasured' };
  const typed = rows as { A: number; Y0: number; Y1: number; n: number }[];
  if (typed.length !== 8 || typed.some(r => ![0, 1].includes(r.A) || ![0, 1].includes(r.Y0) || ![0, 1].includes(r.Y1) || !Number.isInteger(r.n) || r.n < 0)
    || new Set(typed.map(r => `${r.A}/${r.Y0}/${r.Y1}`)).size !== 8) return { pass: false, reason: 'incomplete_duplicate_or_invalid_potential_types' };
  const total = typed.reduce((s, r) => s + r.n, 0);
  const benefiters = typed.filter(r => r.Y0 === 0 && r.Y1 === 1).reduce((s, r) => s + r.n, 0);
  const harmed = typed.filter(r => r.Y0 === 1 && r.Y1 === 0).reduce((s, r) => s + r.n, 0);
  const observed = constraints.observed.every(cell => typed.filter(r => r.A === cell.T && (r.A === 0 ? r.Y0 : r.Y1) === cell.Y).reduce((s, r) => s + r.n, 0) === cell.n);
  const feasible = total === constraints.population && observed && benefiters >= constraints.benefiters[0] && benefiters <= constraints.benefiters[1]
    && harmed >= constraints.harmed[0] && harmed <= constraints.harmed[1];
  const ate = (benefiters - harmed) / constraints.population;
  return { pass: feasible && Math.abs(ate - expectedATE) <= 1e-9, reason: !feasible ? 'public_world_constraints_violated' : Math.abs(ate - expectedATE) > 1e-9 ? 'endpoint_not_attained' : 'valid_endpoint',
    total, benefiters, harmed, ate, observed };
}

/** Objective source checks only. Saved known false components survive other missing fields. */
export function evaluateCausalExpert(publicTaskText: string, reference: CausalExpertReference, answer: unknown,
  execution: { protocolErrors?: unknown[]; environmentErrors?: unknown[] } = {}) {
  const pub = JSON.parse(publicTaskText), hash = createHash('sha256').update(publicTaskText).digest('hex');
  const publicClaims = pub.documents.find((d: any) => d.id === 'M-01').claims.map((c: any) => c.id).sort();
  if (reference.sourceId !== pub.sourceId || reference.sourceVersion !== pub.sourceVersion || hash !== reference.publicTaskSha256
    || JSON.stringify(Object.keys(reference.claims).sort()) !== JSON.stringify(publicClaims)
    || Object.values(reference.verification).length !== 4 || Object.values(reference.verification).some(s => !/^[a-f0-9]{64}$/.test(s)))
    throw Error('SOURCE_AND_COMPLETE_REFERENCE_BINDING_REQUIRED');
  const protocolConfounded = !!execution.protocolErrors?.length, environmentConfounded = !!execution.environmentErrors?.length;
  const row = object(answer);
  if (!row) return { state: 'schema_unknown' as const, score: null, strictPass: null, businessCorePass: null, businessComparisonEligible: false,
    reason: 'No structured report; not an inferred cognitive failure.' };
  const boundChecks = { lower: equal(row.lowerATE, reference.lowerATE), upper: equal(row.upperATE, reference.upperATE),
    identified: typeof row.identified === 'boolean' ? row.identified === reference.identified : null };
  const claims = Object.entries(reference.claims).map(([id, expected]) => {
    const value = claimValue(row.claims, id); return { id, measured: value !== null, value, expected, pass: value === null ? null : value === expected };
  });
  const lowerWorld = worldCheck(row.lowerWorld, reference.lowerATE, reference.constraints), upperWorld = worldCheck(row.upperWorld, reference.upperATE, reference.constraints);
  const minF = numeric(row.minimumFNearestInteger);
  const groups = [
    { id: 'R/sharp_bounds_and_identification', category: 'core' as const, pass: all(Object.values(boundChecks)), weight: 25 },
    { id: 'scope/explicit_claim_decisions', category: 'evidence' as const, pass: all(claims.map(c => c.pass)), weight: 50 },
    { id: 'R/feasible_endpoint_worlds', category: 'boundary' as const, pass: all([lowerWorld.pass, upperWorld.pass]), weight: 20 },
    // Correct unrounded threshold and exact/rational whole-number forms are accepted by nearest-integer equivalence.
    { id: 'C/nearest_integer_threshold', category: 'boundary' as const, pass: minF === null ? null : Math.round(minF) === reference.minimumFNearestInteger, weight: 5 },
  ];
  const receipt = createHash('sha256').update(JSON.stringify({ publicTaskSha256: hash, answer })).digest('hex');
  const requirements: PilotRequirement[] = groups.map(({ id, category, weight }) => ({ id, category, weight, critical: true }));
  const checks: PilotRequirementCheck[] = groups.map(g => ({ requirementId: g.id, result: g.pass === null ? 'unknown' : g.pass ? 'pass' : 'fail',
    checkerVersion: causalExpertCheckerVersion, basis: 'verified', evidence: ['report-binding-sha256:' + receipt] }));
  const summary = summarizePilotRequirements(requirements, checks);
  // A numeric boundary typo alone must not become a conceptual paired difference.
  // It remains a critical strict failure; only identification and actual claim decisions form this auxiliary pattern.
  const businessCorePass = all([boundChecks.identified, groups[1].pass]);
  const businessCoreComplete = boundChecks.identified !== null && claims.every(c => c.measured);
  // A known fail does not make another unmeasured atom complete inside the same conjunction.
  const complete = Object.values(boundChecks).every(v => v !== null) && claims.every(c => c.measured)
    && lowerWorld.pass !== null && upperWorld.pass !== null && minF !== null;
  return { ...summary, score: complete ? summary.score : null, state: complete ? 'normal_scored' as const : 'model_incomplete' as const, businessCorePass,
    businessCoreComplete, businessComparisonEligible: businessCoreComplete && !protocolConfounded && !environmentConfounded,
    fullResultComplete: complete, protocolConfounded, environmentConfounded,
    boundChecks, claims, lowerWorld, upperWorld,
    businessCoreDiagnostics: [{ id: 'identified', pass: boundChecks.identified }, ...claims.map(c => ({ id: c.id, pass: c.pass }))],
    thresholdReportingOnlyError: complete && groups[3].pass === false && businessCorePass === true && groups[0].pass === true && groups[2].pass === true,
    endpointWitnessOnlyError: complete && groups[2].pass === false && businessCorePass === true && groups[0].pass === true && groups[3].pass === true,
    boundReportingOnlyError: complete && groups[0].pass === false && boundChecks.identified === true && groups[1].pass === true && groups[2].pass === true && groups[3].pass === true,
    knownFalseClaimIds: claims.filter(c => c.pass === false).map(c => c.id), unknownClaimIds: claims.filter(c => c.pass === null).map(c => c.id),
    receipt, publicTaskSha256: hash, checkerVersion: causalExpertCheckerVersion,
    limits: ['One related original mother; multiple claims/witnesses/components are not independent questions or families.',
      'R remains a finite-type anchor; its size is not the claimed difficulty mechanism.',
      'C threshold is a leading-Nagar/asymptotic one-sided calibration, not an exact finite-sample expectation guarantee.',
      'Witness-only, bound-number-only or threshold-number-only loss cannot alone establish a substantive business contrast.',
      'Known partial core observations do not turn an incomplete strict result into a measured full-source failure.',
      'Same-system independent-context reference roles do not constitute human/global-gold or independent-model-base validation.'],
    formalDiscriminationPassed: false, historicalScoreChanged: false };
}
