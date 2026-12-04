import { createHash } from 'node:crypto';

/** Optional audit sidecar. It does not change ScenarioResult or historical scores. */
export interface AuditQuestion {
  id: string;
  version: string | null;
  inputHash: string | null;
  /** Full scenario/package identity, including rubric/weights; distinct from candidate input. */
  packageHash: string | null;
  dimension: string | null;
  capabilityTags: string[];
  family: { id: string; evidence: string } | null;
  source: unknown;
  variantOf: string | null;
  role: 'anchor' | 'representative' | 'challenge' | null;
  usage: 'development' | 'confirmation' | 'regression' | null;
  experimentalArm: string | null;
  confirmation: { isolationEvidence: string | null; accessEvidence: string | null } | null;
  scorer: { id: string | null; version: string | null; artifactHash: string | null };
  requirements: unknown;
  acceptableAlternatives: unknown;
  reference: { state: string | null; validators: string[]; evidence: string[] };
  dependencies: unknown;
}
export type AuditState = 'valid' | 'model_incomplete' | 'environment_error' | 'scoring_error' | 'timeout' | 'review_required' | 'unknown';
export interface AuditRun {
  id: string;
  questionId: string;
  questionVersion: string | null;
  inputHash: string | null;
  packageHash: string | null;
  scorer: AuditQuestion['scorer'];
  modelId: string;
  modelVersion: string | null;
  modelFamily: string | null;
  configuration?: { id: string; evidence: string; executionClass: string } | null;
  repetition: number | null;
  state: AuditState;
  timeoutKind: 'capability_budget' | 'infrastructure' | 'unknown' | null;
  /** Only an explicit adjudication can admit a budget exhaustion as a measured failure. */
  failureAdjudicated: boolean;
  score: number | null;
  strictPass: boolean | null;
  conditions: {
    promptHash: string | null;
    budgetHash: string | null;
    toolsHash: string | null;
    environmentHash: string | null;
    samplingHash: string | null;
    details: unknown;
  };
  seed: string | number | null;
  output: unknown;
  evidence: unknown;
  elapsedMs: number | null;
  cost: { amount: number; currency: string } | null;
  provenance: { source: string; index: number; rawHash: string; raw: unknown };
}
export interface AuditDataset {
  schemaVersion: 1;
  questions: AuditQuestion[];
  runs: AuditRun[];
}
export const auditHash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const str = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const obj = (x: unknown): Record<string, any> => x !== null && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, any> : {};
const text = (x: unknown) => str(x) ? x : null;
const finite = (x: unknown) => typeof x === 'number' && Number.isFinite(x) ? x : null;
const list = (x: unknown): string[] => Array.isArray(x) ? x.filter(str) : [];
const scorer = (x: unknown): AuditQuestion['scorer'] => {
  const v = obj(x); return { id: text(v.id), version: text(v.version), artifactHash: text(v.artifactHash) };
};

/** Explicit flags/stored measurement only. Never infer causation from low scores or filenames. */
export function legacyAuditState(value: unknown): AuditState {
  const r = obj(value), m = obj(r.measurement);
  if (r.environmentError === true || m.state === 'environment_error') return 'environment_error';
  if (r.scoringError === true || m.state === 'scoring_error' || m.state === 'scoring_unmeasured') return 'scoring_error';
  if (r.humanReviewRequired === true) return 'review_required';
  if (r.state === 'timeout' || m.kind === 'timeout') return 'timeout';
  if (r.state === 'model_incomplete' || m.state === 'invalid_submission') return 'model_incomplete';
  if (m.measured === true && ['complete', 'task_failed'].includes(m.state)) return 'valid';
  if (['valid', 'model_incomplete', 'scoring_error', 'environment_error', 'timeout', 'review_required'].includes(r.state)) return r.state;
  return 'unknown';
}

/** Non-destructive migration of flat Scenario/ScenarioResult rows. No guessed family/model identities. */
export function migrateDiscriminationData(input: { questions: unknown[]; runs: unknown[] }, source: string) {
  if (!Array.isArray(input.questions) || !Array.isArray(input.runs) || !str(source)) throw Error('Explicit questions/runs arrays and source required');
  const questions: AuditQuestion[] = input.questions.map(value => {
    const q = obj(value), a = obj(q.auditMetadata), f = obj(a.family), ref = obj(a.reference);
    return {
      id: q.id, version: text(q.scenarioVersion ?? q.version), inputHash: text(a.inputHash ?? q.inputHash), packageHash: text(a.packageHash ?? q.scenarioHash),
      dimension: text(q.dimension), capabilityTags: list(a.capabilityTags),
      family: str(f.id) && str(f.evidence) ? { id: f.id, evidence: f.evidence } : null,
      source: a.source ?? q.benchmarkSource ?? null, variantOf: text(a.variantOf),
      role: ['anchor', 'representative', 'challenge'].includes(a.role) ? a.role : null,
      usage: ['development', 'confirmation', 'regression'].includes(a.usage) ? a.usage : null,
      experimentalArm: text(a.experimentalArm), confirmation: a.confirmation ? {
        isolationEvidence: text(a.confirmation.isolationEvidence), accessEvidence: text(a.confirmation.accessEvidence),
      } : null,
      scorer: scorer(a.scorer ?? { id: q.grader, version: q.graderVersion }),
      requirements: q.requirements ?? null, acceptableAlternatives: a.acceptableAlternatives ?? q.acceptablePatches ?? null,
      reference: { state: text(ref.state), validators: list(ref.validators), evidence: list(ref.evidence) },
      dependencies: a.dependencies ?? null,
    };
  });
  const runs: AuditRun[] = input.runs.map((value, index) => {
    const r = obj(value), a = obj(r.auditMetadata), l = obj(r.lineage), c = obj(a.conditions), m = obj(r.measurement);
    return {
      id: text(r.id) ?? `${source}#${index}`, questionId: r.scenarioId ?? r.questionId,
      questionVersion: text(r.scenarioVersion ?? r.questionVersion), inputHash: text(a.inputHash ?? l.generationInputHash ?? r.inputHash), packageHash: text(a.packageHash ?? r.scenarioHash),
      scorer: scorer(a.scorer ?? { id: r.grader, version: r.graderVersion, artifactHash: l.scorerArtifactHash }),
      modelId: r.modelId ?? l.modelId, modelVersion: text(a.modelVersion ?? r.modelVersion), modelFamily: text(a.modelFamily ?? r.modelFamily),
      configuration: a.configuration && str(a.configuration.id) && str(a.configuration.evidence) && str(a.configuration.executionClass)
        ? { id: a.configuration.id, evidence: a.configuration.evidence, executionClass: a.configuration.executionClass } : null,
      repetition: Number.isInteger(a.repetition ?? r.repetition) ? a.repetition ?? r.repetition : null,
      state: legacyAuditState(r), timeoutKind: ['capability_budget', 'infrastructure', 'unknown'].includes(a.timeoutKind) ? a.timeoutKind : null,
      failureAdjudicated: a.failureAdjudicated === true,
      score: finite(r.totalScore ?? r.score), strictPass: typeof r.full === 'boolean' ? r.full : typeof m.fullSuccess === 'boolean' ? m.fullSuccess : typeof r.strictPass === 'boolean' ? r.strictPass : null,
      conditions: { promptHash: text(c.promptHash), budgetHash: text(c.budgetHash), toolsHash: text(c.toolsHash), environmentHash: text(c.environmentHash), samplingHash: text(c.samplingHash), details: c.details ?? null },
      seed: typeof r.seed === 'number' || typeof r.seed === 'string' ? r.seed : null,
      output: r.modelOutput ?? r.output ?? null, evidence: r.evidence ?? null, elapsedMs: finite(r.elapsedMs),
      cost: r.cost && finite(r.cost.amount) !== null && str(r.cost.currency) ? r.cost : null,
      provenance: { source, index, rawHash: auditHash(value), raw: value },
    };
  });
  const dataset: AuditDataset = { schemaVersion: 1, questions, runs };
  const validation = validateDiscriminationData(dataset);
  return { dataset, receipt: { version: 'audit-migration-v1', source, inputHash: auditHash(input), before: { questions: input.questions.length, runs: input.runs.length }, after: { questions: questions.length, runs: runs.length }, historicalScoresRewritten: false, rawQuestions: input.questions, validation } };
}

export function validateDiscriminationData(data: AuditDataset) {
  const errors: string[] = [], warnings: string[] = [];
  if (data.schemaVersion !== 1 || !Array.isArray(data.questions) || !Array.isArray(data.runs)) return { errors: ['Invalid schemaVersion/questions/runs'], warnings };
  const seen = new Set<string>(), ids = new Set<string>();
  for (const q of data.questions) {
    if (!q || typeof q !== 'object') { errors.push('Invalid question object'); continue; }
    if (!str(q.id)) errors.push('Question ID missing');
    const key = JSON.stringify([q.id, q.version, q.inputHash, q.packageHash, q.scorer]);
    if (seen.has(key)) errors.push(`Duplicate question identity: ${q.id}`); seen.add(key);
    if (!q.family || !str(q.family.id) || !str(q.family.evidence)) warnings.push(`Unknown evidenced family: ${q.id}`);
    if (!q.version || !q.inputHash || !q.packageHash || !q.scorer?.id || !q.scorer.version || !q.scorer.artifactHash) warnings.push(`Incomplete question identity: ${q.id}`);
    if (q.usage === 'confirmation' && (!q.confirmation?.isolationEvidence || !q.confirmation.accessEvidence)) warnings.push(`Unproven confirmation isolation/access: ${q.id}`);
  }
  const families = new Set(data.questions.filter(q => q?.family?.id).map(q => q.family!.id));
  for (const family of families) {
    const usages = new Set(data.questions.filter(q => q?.family?.id === family).map(q => q.usage).filter(Boolean));
    if (usages.has('confirmation') && usages.has('development')) warnings.push(`Development/confirmation family overlap: ${family}`);
  }
  for (const r of data.runs) {
    if (!r || typeof r !== 'object') { errors.push('Invalid run object'); continue; }
    if (!str(r.id) || !str(r.modelId) || !str(r.questionId)) errors.push('Run/model/question ID missing');
    if (ids.has(r.id)) errors.push(`Duplicate run ID: ${r.id}`); ids.add(r.id);
    if (r.score !== null && (typeof r.score !== 'number' || !Number.isFinite(r.score) || r.score < 0 || r.score > 100)) errors.push(`Invalid 0..100 score: ${r.id}`);
    if (r.strictPass !== null && typeof r.strictPass !== 'boolean') errors.push(`Invalid strictPass: ${r.id}`);
    if (r.repetition !== null && (!Number.isInteger(r.repetition) || r.repetition < 0)) errors.push(`Invalid repetition: ${r.id}`);
    if (!['valid', 'model_incomplete', 'environment_error', 'scoring_error', 'timeout', 'review_required', 'unknown'].includes(r.state)) errors.push(`Invalid state: ${r.id}`);
    if (r.timeoutKind !== null && !['capability_budget', 'infrastructure', 'unknown'].includes(r.timeoutKind)) errors.push(`Invalid timeoutKind: ${r.id}`);
    if (r.configuration != null && (!str(r.configuration.id) || !str(r.configuration.evidence) || !str(r.configuration.executionClass))) errors.push(`Invalid configuration declaration: ${r.id}`);
    if (!r.provenance || r.provenance.rawHash !== auditHash(r.provenance.raw)) errors.push(`Raw provenance mismatch: ${r.id}`);
  }
  return { errors, warnings };
}

export function auditRunEligibility(r: AuditRun): { valid: boolean; reason: string } {
  if (r.state === 'valid') return { valid: r.score !== null && r.strictPass !== null, reason: r.score !== null && r.strictPass !== null ? 'valid' : 'scoring_incomplete' };
  if ((r.state === 'model_incomplete' || r.state === 'timeout' && r.timeoutKind === 'capability_budget') && r.failureAdjudicated && r.score !== null && r.strictPass === false) return { valid: true, reason: 'adjudicated_budget_or_incompletion' };
  return { valid: false, reason: r.state === 'timeout' ? `timeout_${r.timeoutKind ?? 'unknown'}` : r.state };
}
