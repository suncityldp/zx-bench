import { createHash } from 'node:crypto';
import Ajv from 'ajv';

export interface ArchiveRegisterItem {
  reviewId: string; orderId: string; lineId: number | string; product: string; rating: number;
  comment: string | null; hasText: boolean; status: 'approved' | 'rejected' | 'unruled';
  selectedReviewSource: string; selectedRuleSource: string | null; support: string[];
}
export interface ArchiveRegisterAnswer {
  queries: { id: string; items: ArchiveRegisterItem[]; excludedReviewIds: string[] }[];
}
export interface ArchiveRegisterReference {
  sourceId: string; sourceVersion: string; publicTaskSha256: string;
  verification: { publicAReferenceSha256: string; publicAFreezeSha256: string; publicBReviewSha256: string };
  queries: { id: string; items: (ArchiveRegisterItem & { supportAlternatives: string[][] })[]; excludedReviewIds: string[] }[];
}
export const archiveRegisterCheckerVersion = 'review-register-archive-v3.1.0';
export const archiveRegisterWeights = Object.freeze({ selection: 35, entity: 20, status: 20, source: 10, literal: 10, support: 5 });
// Candidate-visible delivery schema contains no selected source, expected set, outcome or weights.
// Harmless additional fields are ignored; object/array order is not a scoring signal.
export const archiveRegisterAnswerSchema = {
  type: 'object', required: ['queries'], additionalProperties: true, properties: {
    queries: { type: 'array', items: { type: 'object', required: ['id', 'items', 'excludedReviewIds'], additionalProperties: true, properties: {
      id: { type: 'string' }, excludedReviewIds: { type: 'array', uniqueItems: true, items: { type: 'string' } },
      items: { type: 'array', items: { type: 'object', additionalProperties: true,
        required: ['reviewId', 'orderId', 'lineId', 'product', 'rating', 'comment', 'hasText', 'status', 'selectedReviewSource', 'selectedRuleSource', 'support'],
        properties: { reviewId: { type: 'string' }, orderId: { type: 'string' },
          lineId: { anyOf: [{ type: 'integer' }, { type: 'string', pattern: '^[+]?[0-9]+(?:\\.0+)?$' }] },
          product: { type: 'string' }, rating: { type: 'number' }, comment: { type: ['string', 'null'] }, hasText: { type: 'boolean' },
          status: { type: 'string', enum: ['approved', 'rejected', 'unruled'] }, selectedReviewSource: { type: 'string' },
          selectedRuleSource: { type: ['string', 'null'] }, support: { type: 'array', uniqueItems: true, items: { type: 'string' } },
        } },
      },
    } } },
  },
};
const ajv = new Ajv({ allErrors: true, coerceTypes: false, useDefaults: false, removeAdditional: false, strict: false });
const validate = ajv.compile<ArchiveRegisterAnswer>(archiveRegisterAnswerSchema);
export function checkArchiveRegisterSubmission(value: unknown) {
  return validate(value) ? { valid: true as const } : { valid: false as const,
    issues: (validate.errors ?? []).map(e => ({ path: e.instancePath, keyword: e.keyword, message: e.message })) };
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
const mean = (xs: boolean[]) => xs.length ? xs.filter(Boolean).length / xs.length : 1;

/** Host-only. A raw score never overrides separate protocol/environment eligibility or strict pass. */
export function evaluateArchiveRegister(publicTaskText: string, reference: ArchiveRegisterReference, answer: unknown,
  execution: { protocolErrors?: unknown[]; environmentErrors?: unknown[] } = {}) {
  const task = JSON.parse(publicTaskText);
  if (reference.publicTaskSha256 !== sha(publicTaskText) || reference.sourceId !== task.sourceId || reference.sourceVersion !== task.sourceVersion
    || Object.values(reference.verification).length !== 3 || Object.values(reference.verification).some(v => !/^[a-f0-9]{64}$/.test(v))
    || !sameSet(reference.queries.map(q => q.id), task.queries.map((q: { id: string }) => q.id))
    || new Set(reference.queries.map(q => q.id)).size !== reference.queries.length)
    throw Error('SOURCE_BOUND_REVIEWED_REFERENCE_REQUIRED');
  for (const q of reference.queries) {
    if (new Set(q.items.map(i => i.reviewId)).size !== q.items.length || new Set(q.excludedReviewIds).size !== q.excludedReviewIds.length
      || q.items.some(i => q.excludedReviewIds.includes(i.reviewId) || !i.supportAlternatives.length
        || i.supportAlternatives.some(s => new Set(s).size !== s.length))) throw Error('REFERENCE_IDENTITY_OR_SUPPORT_INVALID');
  }
  const protocolConfounded = !!execution.protocolErrors?.length, environmentConfounded = !!execution.environmentErrors?.length;
  const unknown = (reason: string) => ({ state: 'schema_unknown' as const, score: null, strictPass: null, businessCorePass: null,
    businessComparisonEligible: false, protocolConfounded, environmentConfounded, reason, checkerVersion: archiveRegisterCheckerVersion });
  if (!validate(answer)) return { ...unknown('Submission shape unmeasured; not a cognitive failure.'),
    issues: (validate.errors ?? []).map(e => ({ path: e.instancePath, keyword: e.keyword, message: e.message })) };
  if (new Set(answer.queries.map(q => q.id)).size !== answer.queries.length || answer.queries.some(q => !reference.queries.some(g => g.id === q.id)
    || new Set(q.items.map(i => i.reviewId)).size !== q.items.length)) return unknown('Duplicate or unknown query / duplicate item identity.');
  const answerSha256 = sha(JSON.stringify(answer));
  const requirements: { id: string; category: string; critical: true; pass: boolean | null; weight: number; evidence: string[]; checkerVersion: string }[] = [];
  const queryDiagnostics = reference.queries.map(gold => {
    const row = answer.queries.find(q => q.id === gold.id);
    if (!row) {
      for (const [category, weight] of Object.entries(archiveRegisterWeights)) requirements.push({ id: gold.id + '/' + category,
        category, critical: true, pass: null, weight: weight / reference.queries.length,
        evidence: ['answer-sha256:' + answerSha256], checkerVersion: archiveRegisterCheckerVersion });
      return { id: gold.id, measured: false, selectionCorrect: null, items: [], extraReviewIds: [] as string[] };
    }
    const selectionCorrect = sameSet(row.items.map(i => i.reviewId), gold.items.map(i => i.reviewId)) && sameSet(row.excludedReviewIds, gold.excludedReviewIds);
    const items = gold.items.map(expected => {
      const actual = row.items.find(i => i.reviewId === expected.reviewId);
      return { reviewId: expected.reviewId, present: !!actual,
        entityCorrect: !!actual && actual.orderId === expected.orderId && Number(actual.lineId) === Number(expected.lineId) && actual.product === expected.product,
        statusCorrect: !!actual && actual.status === expected.status,
        sourceCorrect: !!actual && actual.selectedReviewSource === expected.selectedReviewSource && actual.selectedRuleSource === expected.selectedRuleSource,
        literalCorrect: !!actual && actual.rating === expected.rating && actual.comment === expected.comment && actual.hasText === expected.hasText,
        supportCorrect: !!actual && expected.supportAlternatives.some(s => sameSet(actual.support, s)),
      };
    });
    const groups = { selection: selectionCorrect, entity: items.every(i => i.entityCorrect), status: items.every(i => i.statusCorrect),
      source: items.every(i => i.sourceCorrect), literal: items.every(i => i.literalCorrect), support: items.every(i => i.supportCorrect) };
    const rates = { selection: +selectionCorrect, entity: mean(items.map(i => i.entityCorrect)), status: mean(items.map(i => i.statusCorrect)),
      source: mean(items.map(i => i.sourceCorrect)), literal: mean(items.map(i => i.literalCorrect)), support: mean(items.map(i => i.supportCorrect)) };
    for (const category of Object.keys(groups) as (keyof typeof groups)[]) requirements.push({ id: gold.id + '/' + category,
      category, critical: true, pass: groups[category], weight: archiveRegisterWeights[category] / reference.queries.length,
      evidence: ['answer-sha256:' + answerSha256], checkerVersion: archiveRegisterCheckerVersion });
    return { id: gold.id, measured: true, selectionCorrect, items, rates,
      extraReviewIds: row.items.filter(i => !gold.items.some(g => g.reviewId === i.reviewId)).map(i => i.reviewId) };
  });
  const complete = queryDiagnostics.every(q => q.measured);
  const score = complete ? queryDiagnostics.reduce((sum, q) => sum + Object.entries(q.rates!).reduce((s, [k, rate]) => s + rate * archiveRegisterWeights[k as keyof typeof archiveRegisterWeights], 0), 0) / reference.queries.length : null;
  const core = requirements.filter(r => ['selection', 'entity', 'status'].includes(r.category));
  const strictPass = requirements.some(r => r.pass === false) ? false : complete ? true : null;
  const businessCorePass = !complete ? null : core.every(r => r.pass === true);
  return { state: complete ? 'normal_scored' as const : 'model_incomplete' as const, score, strictPass, businessCorePass,
    businessComparisonEligible: complete && !protocolConfounded && !environmentConfounded,
    protocolConfounded, environmentConfounded, requirements, queryDiagnostics, checkerVersion: archiveRegisterCheckerVersion,
    answerSha256, publicTaskSha256: reference.publicTaskSha256,
    distinctConstructErrors: requirements.filter(r => r.pass === false).map(r => ({ id: r.id, category: r.category })),
    limitations: ['One source / one original mother group; four queries are related, not four independent families.',
      'Source identity, literal and minimal-support errors remain strict failures but alone do not establish a business outcome gap.',
      'Public business rules are supplied for fairness; qualification does not establish difficulty or a model ranking.',
      'Reviewed bindings are evidence receipts, not cryptographic proof of reviewer independence or sandbox isolation.'],
    historicalScoreChanged: false, formalDiscriminationPassed: false };
}
