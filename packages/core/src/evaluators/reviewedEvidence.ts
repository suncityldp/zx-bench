import type { Scenario, ScenarioResult } from '@zxbench/types';
import type { Evaluator } from './index.js';
import { snapshotHash } from '../contracts/pack.js';
import { buildChallengePack, candidateQuestion, gradeChallenge } from '../evaluationLab/challengePack.js';
import { buildChallengeExtension } from '../evaluationLab/challengeExtension.js';
import type { EvidenceCase } from '../evaluationLab/challengeTypes.js';

/** Prospective, explicit successor. The old packs and evaluators stay immutable. */
export const REVIEWED_EVIDENCE_REVISION = 'codex-reviewed-evidence-20261023-v1';
export const REVIEWED_EVIDENCE_IDS = ['HC2-008', 'HC3-001', 'HC3-003', 'HC3-007'] as const;
export const REVIEWED_EVIDENCE_POLICY = {
  revision: REVIEWED_EVIDENCE_REVISION,
  semanticReviewSha256: '52ed1475bd0ebe2b9b572880f44347a09cec40dab3f6d23f56ea8f6909d46fff',
  publicAdjudicationSha256: '74fef9077b9d7ed330613ef95a8a4388e897084ed544f539079ea9d3353f4366',
  changes: {
    'HC2-008': { s_eligible: { additionalContext: ['D2'] } },
    'HC3-001': { lumen_result_supported: { additionalContext: ['D1'] } },
    'HC3-003': { pilot_approved: { additionalSufficientChains: [['D1']] },
      announcement_proves_national: { additionalSufficientChains: [['D5']] } },
    'HC3-007': { changed_between_dates: { additionalStatuses: ['conflict'] } },
  },
} as const;
export const REVIEWED_EVIDENCE_POLICY_HASH = snapshotHash(REVIEWED_EVIDENCE_POLICY);
type Binding = {
  revision: string; policyHash: string; sourceId: string; baseGrader: string;
  baseCaseHash: string; reviewedCaseHash: string;
};

function sourceAndSuccessor(scenario: Scenario, baseGrader: string) {
  if (!(REVIEWED_EVIDENCE_IDS as readonly string[]).includes(scenario.id)) throw Error('source_not_reviewed');
  const req = scenario.requirements as unknown as Record<string, unknown>;
  let source: EvidenceCase | undefined;
  let prompt: string | undefined;
  let pack: { hash: string; version: string };
  if (baseGrader === 'challenge_extension' && scenario.id !== 'HC3-007') {
    const extension = buildChallengeExtension(); pack = extension;
    const item = extension.cases.find(c => c.id === scenario.id);
    if (item?.kind === 'coverage' && item.source.dimension === 'hallucination_resistance') {
      source = item.source; prompt = item.prompt;
    }
  } else if (baseGrader === 'challenge_supplement' && scenario.id === 'HC3-007') {
    const original = buildChallengePack(); pack = original;
    const item = original.cases.find(c => c.id === scenario.id);
    if (item?.dimension === 'hallucination_resistance') {
      source = item; prompt = candidateQuestion(item).messages[1].content;
    }
  } else throw Error('wrong_base_grader');
  if (!source || req.challengeId !== scenario.id || req.sourcePackHash !== pack.hash ||
      req.sourcePackVersion !== pack.version || scenario.promptTemplate !== prompt ||
      scenario.dimension !== source.dimension) throw Error('base_contract_drift');
  const reviewed = structuredClone(source);
  const field = (id: string) => {
    const value = reviewed.fields.find(f => f.id === id);
    if (!value) throw Error('missing_reviewed_field');
    return value;
  };
  // Keep the original preferred chain and add only individually reviewed context
  // or sufficient alternatives. Invented IDs and unrelated dumps still fail.
  if (scenario.id === 'HC2-008') field('s_eligible').allowedSources!.push('D2');
  if (scenario.id === 'HC3-001') field('lumen_result_supported').allowedSources!.push('D1');
  if (scenario.id === 'HC3-003') {
    field('pilot_approved').sourceAlternatives = [['D1']];
    field('announcement_proves_national').sourceAlternatives = [['D5']];
  }
  if (scenario.id === 'HC3-007') field('changed_between_dates').statusAlternatives = ['conflict'];
  return { source, reviewed };
}

/** Authoring helper: binding proves declared source/policy consistency, not gold. */
export function makeReviewedEvidenceBinding(original: Scenario): Binding {
  const { source, reviewed } = sourceAndSuccessor(original, original.grader);
  return { revision: REVIEWED_EVIDENCE_REVISION, policyHash: REVIEWED_EVIDENCE_POLICY_HASH,
    sourceId: original.id, baseGrader: original.grader,
    baseCaseHash: snapshotHash(source), reviewedCaseHash: snapshotHash(reviewed) };
}

function resolveReviewedCase(scenario: Scenario) {
  const req = scenario.requirements as unknown as Record<string, unknown>;
  const binding = req?.reviewedEvidenceRevision as Binding | undefined;
  if (scenario.grader !== 'reviewed_evidence_v1' || scenario.graderVersion !== '1.0.0' ||
      !binding || typeof binding.baseGrader !== 'string') throw Error('missing_revision_binding');
  const base = { ...scenario, grader: binding.baseGrader };
  const expected = makeReviewedEvidenceBinding(base);
  if (snapshotHash(binding) !== snapshotHash(expected)) throw Error('revision_binding_drift');
  return { ...sourceAndSuccessor(base, binding.baseGrader), binding };
}

function unavailable(reason: string): Partial<ScenarioResult> {
  return { totalScore: 0, deterministicScore: 0, axisCoverage: 0, axisScores: {}, axisEvidence: {},
    environmentError: true, humanReviewRequired: false, evidence: [`GRADING_UNAVAILABLE: reviewed_evidence:${reason}`] };
}

export const reviewedEvidenceEvaluator: Evaluator = {
  name: 'reviewed_evidence_v1', version: '1.0.0', scoringAuthority: 'deterministic',
  preflight(scenario) {
    try { resolveReviewedCase(scenario); return null; }
    catch (error) { return `reviewed_evidence:${error instanceof Error ? error.message : String(error)}`; }
  },
  async evaluate(scenario, output, metadata) {
    let contract: ReturnType<typeof resolveReviewedCase>;
    try { contract = resolveReviewedCase(scenario); }
    catch (error) { return unavailable(error instanceof Error ? error.message : String(error)); }
    const complete = !metadata.truncated && !metadata.incomplete && !['length', 'error'].includes(metadata.finishReason ?? '');
    const grade = gradeChallenge(contract.reviewed, output, complete);
    const score = contract.binding.baseGrader === 'challenge_supplement'
      ? grade.strictPass ? 100 : 0
      : complete && grade.formatValid && grade.accuracy !== null ? Math.round(grade.accuracy * 100) : 0;
    const answerChecks = grade.checks.filter(c => c.id.endsWith('.answer'));
    const sourceChecks = grade.checks.filter(c => c.id.endsWith('.sources'));
    return { totalScore: score, deterministicScore: score, axisCoverage: 1,
      axisScores: { challenge_answer: answerChecks.length ? Math.round(100 * answerChecks.filter(c => c.pass).length / answerChecks.length) : 0,
        evidence_attribution: sourceChecks.length ? Math.round(100 * sourceChecks.filter(c => c.pass).length / sourceChecks.length) : 0,
        challenge_strict: grade.strictPass ? 100 : 0, format_compliance: grade.formatValid ? 100 : 0 },
      axisEvidence: { challenge_answer: 'verified', evidence_attribution: 'verified', challenge_strict: 'verified', format_compliance: 'rule' },
      environmentError: false, humanReviewRequired: false, formatParseSuccess: grade.formatValid, safetyLevel: 'safe',
      evidence: [`REVIEWED_EVIDENCE: ${contract.binding.revision} policy=${contract.binding.policyHash} strict=${grade.strictPass}`,
        ...grade.checks.filter(c => !c.pass).map(c => `FAILED_CHECK:${c.id}`),
        'SCOPE: reviewed structured fields/citations only; not formal calibration gold or empirical difficulty'] };
  },
};
