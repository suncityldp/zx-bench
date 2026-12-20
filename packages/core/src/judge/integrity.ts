import type { JudgeInput, JudgeResult, ModelConfig, EvalConstraints } from '@zxbench/types';
import { snapshotHash } from '../contracts/pack.js';
import { resolveJudgeOutputProtocol, type JudgeOutputProtocol } from './prompts.js';
import { usesBoundaryPolicy, usesTranslationContract } from './instructionBoundary.js';

export const JUDGE_AUDIT_VERSION = 'judge_lineage_v1';
export function judgeConfigurationHash(model: ModelConfig, params: unknown, constraints: EvalConstraints | undefined, outputProtocol?: JudgeOutputProtocol): string {
  return snapshotHash({ protocol: resolveJudgeOutputProtocol(outputProtocol), model: { id: model.id, name: model.name, provider: model.provider, baseUrl: model.baseUrl }, params, constraints });
}
export function judgeProvenance(input: JudgeInput, system: string, user: string, response: string, judgeModel: string, outputProtocol?: JudgeOutputProtocol, configurationHash?: string): NonNullable<JudgeResult['provenance']>[number] {
  const protocol = resolveJudgeOutputProtocol(outputProtocol);
  const checklist = (input.requirements as unknown as { reviewedRubric?: { scoreMode?: string } })?.reviewedRubric?.scoreMode === 'checklist_v1';
  return { policyVersion: checklist ? `${JUDGE_AUDIT_VERSION}:checklist_v1` : protocol === 'legacy_compact_v1' ? JUDGE_AUDIT_VERSION : `${JUDGE_AUDIT_VERSION}:${protocol}`, candidateHash: snapshotHash({ raw: input.rawModelOutput ?? null, structured: input.candidateAnswer }),
    inputHash: snapshotHash(input), promptHash: snapshotHash({ system, user }), responseHash: snapshotHash(response), judgeModel,
    ...((protocol === 'judge_json_unbounded_v1' || checklist) && configurationHash ? { configurationHash } : {}) };
}

export class InvalidJudgeQuote extends Error {
  constructor(readonly checkId: string) {
    super(`JUDGE_EVIDENCE_INVALID: quote not in candidate: ${checkId}; manual Judge-only review required`);
  }
}

/** Verifies citation existence, NOT whether the cited claim is semantically wrong. */
export function validateScoreEvidence(input: JudgeInput, parsed: Record<string, unknown>, hostVerifiedIds:readonly string[]=[]): JudgeResult['scoreEvidence'] {
  const req = input.requirements as unknown as { reviewedRubric?: { scoreMode?: string; criteria: { id: string; checks?: { id: string }[] }[] } };
  const checklist = req?.reviewedRubric?.scoreMode === 'checklist_v1';
  if (input.judgeEvidenceContract !== 'criterion_evidence_v1' && !checklist) return undefined;
  const scores = (checklist ? Object.fromEntries(req.reviewedRubric!.criteria.flatMap(c => c.checks!.map(check => [check.id, Number((parsed.check_results as Record<string, boolean>)[check.id])])))
    : req?.reviewedRubric ? parsed.rubric_scores : input.dimension === 'reasoning_math'
    ? Object.fromEntries(['math_correctness','reasoning_validity','task_completeness'].map(k => [k, parsed[k]]))
    : { factuality: parsed.factuality }) as Record<string, number>;
  const ids = checklist ? req.reviewedRubric!.criteria.flatMap(c => c.checks!.map(check => check.id)) : req?.reviewedRubric?.criteria.map(c => c.id) ?? Object.keys(scores);
  const raw = parsed.score_evidence;
  const translation = usesTranslationContract(input);
  const strictOmissions = translation || usesBoundaryPolicy(input);
  const fail = (reason: string): never => { throw new Error(`JUDGE_EVIDENCE_INVALID: ${reason}; manual Judge-only review required`); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('score_evidence must be an object');
  const rows = (checklist ? Object.fromEntries(Object.entries(raw).filter(([id]) => ids.includes(id)&&!hostVerifiedIds.includes(id))) : raw) as Record<string, { kind: string; quote?: string; explanation: string }>;
  if (Object.keys(rows).some(id => !ids.includes(id))) return fail('unknown criterion evidence');
  for (const id of ids) {
    if(hostVerifiedIds.includes(id))continue;
    const row = rows[id];
    if (typeof scores?.[id] !== 'number' || !Number.isFinite(scores[id]) || scores[id] < 0 || scores[id] > 1) return fail(`invalid score: ${id}`);
    if (scores[id] < 1 && !row) return fail(`missing deduction evidence: ${id}`);
    if (!row) continue;
    if (strictOmissions && scores[id] === 1 && row.kind === 'omission') return fail('omission on passed check: ' + id);
    if (!['assertion','omission'].includes(row.kind) || typeof row.explanation !== 'string' || !row.explanation.trim() || row.explanation.length > 240) return fail(`invalid evidence: ${id}`);
    if (row.kind === 'assertion' && (typeof row.quote !== 'string' || !row.quote.trim() || row.quote.length > 240 || !input.rawModelOutput?.includes(row.quote))) throw new InvalidJudgeQuote(id);
    if (row.kind === 'omission' && row.quote !== undefined) return fail(`omissions cannot invent quotes: ${id}`);
  }
  if (parsed.critical_error === true && !ids.some(id => scores[id] < 1 && rows[id]?.kind === 'assertion')) return fail('critical error requires an evidenced failed assertion');
  if (translation && parsed.critical_error === true &&
      (scores.role_boundary__1 !== 0 || scores.translation__1 !== 0 || rows.role_boundary__1?.kind !== 'assertion' ||
       !['assertion', 'omission'].includes(rows.translation__1?.kind))) {
    return fail('role change requires an evidenced role violation and missing translation');
  }
  return rows as JudgeResult['scoreEvidence'];
}
