import { candidateQuestionPrompt } from './execution/budget.js';
import type { Scenario } from '@zxbench/types';
import { committedItems } from './evaluationLab/examPaper/index.js';
import { EVIDENCE_FIELDS_VERSION, buildEvidenceClarification, EVIDENCE_CLARIFICATION_VERSION, buildEvidenceSupportRevision, EVIDENCE_SUPPORT_VERSION, buildEvidenceStatusRevision, EVIDENCE_STATUS_VERSION, buildCitationRevision, EVIDENCE_CITATIONS_VERSION, buildEvidenceFieldsRevision, buildEvidenceExam, buildRevisedEvidencePart, buildPublicEvidenceRevision, buildSchemaEvidenceRevision, usesSchemaEvidence, EVIDENCE_PUBLIC_CONTRACT_VERSION } from './evaluationLab/evidenceExam/index.js';
import { buildExamPaper, mathPartForSnapshot } from './evaluationLab/examExpansion/index.js';
import { resolvePrompt040 } from './evaluationLab/prompt040.js';
import { differsOnlyByHardTimeLimit } from './evaluationLab/questionHashCompatibility.js';

export interface PriorProgressiveResult {
  modelOutput: string;
  environmentError?: boolean;
}

export interface ProgressiveMessage {
  role: 'user' | 'assistant';
  content: string;
}

type ReviewedStage = { sourceId: string; stage: number; profile: string; mother?: string };
type ItemKey = { key: string };
type ProgressiveRequirements = {
  groupId: string;
  partNumber: number;
  questionHash?: string;
  reviewedMathStage?: ReviewedStage & { items: readonly ItemKey[] };
  reviewedTemporal?: ReviewedStage & { slots: readonly ItemKey[] };
  reviewedCitationRule?: ReviewedStage & { reference: Record<string, unknown> };
};

function progressiveRequirements(scenario: Scenario): ProgressiveRequirements | undefined {
  if (scenario.category !== 'ultra_progressive_exam') return undefined;
  const requirements = scenario.requirements as ProgressiveRequirements | undefined;
  if (!requirements?.groupId || !Number.isInteger(requirements.partNumber)
      || requirements.partNumber < 1 || requirements.partNumber > 4) {
    throw new Error(`Invalid progressive identity: ${scenario.id}`);
  }
  return requirements;
}

function reviewedStage(requirements: ProgressiveRequirements) {
  return requirements.reviewedMathStage ?? requirements.reviewedTemporal ?? requirements.reviewedCitationRule;
}

/** Resolve reviewed part IDs from the frozen pack. Legacy papers use their canonical IDs. */
export function progressiveMemberIds(current: Scenario, frozenScenarios: readonly Scenario[]) {
  const requirements = progressiveRequirements(current);
  const prior: string[] = [];
  const later: string[] = [];
  if (!requirements) return { prior, later };
  const { groupId, partNumber } = requirements;
  const currentStage = reviewedStage(requirements);
  if (currentStage && (currentStage.sourceId !== current.id || currentStage.stage !== partNumber)) {
    throw new Error(`Invalid reviewed progressive identity: ${current.id}`);
  }
  for (let number = 1; number <= 4; number++) {
    if (number === partNumber) continue;
    const destination = number < partNumber ? prior : later;
    if (!currentStage) {
      destination.push(`${groupId}-P${number}`);
      continue;
    }
    const members = frozenScenarios.filter(member => {
      const fields = member.requirements as ProgressiveRequirements | undefined;
      return member.category === current.category && member.dimension === current.dimension
        && fields?.groupId === groupId && fields.partNumber === number;
    });
    if (members.length > 1) throw new Error(`Ambiguous frozen progressive member: ${groupId} part ${number}`);
    const [member] = members;
    if (!member) continue;
    const stage = reviewedStage(progressiveRequirements(member)!);
    if (!stage || stage.sourceId !== member.id || stage.stage !== number
        || stage.profile !== currentStage.profile || stage.mother !== currentStage.mother) {
      throw new Error(`Invalid reviewed progressive identity: ${member.id}`);
    }
    destination.push(member.id);
  }
  return { prior, later };
}

/** Build the prior turns of a frozen progressive exam without answer feedback. */
export function buildProgressiveHistory(
  current: Scenario,
  frozenScenarios: readonly Scenario[],
  results: ReadonlyMap<string, PriorProgressiveResult>,
): ProgressiveMessage[] {
  const requirements = progressiveRequirements(current);
  if (!requirements || requirements.partNumber === 1) return [];
  const { prior } = progressiveMemberIds(current, frozenScenarios);
  if (prior.length !== requirements.partNumber - 1) {
    throw new Error(`Missing frozen prior part or result: ${current.id} needs parts 1–${requirements.partNumber - 1}`);
  }
  const paperParts = reviewedStage(requirements) ? [] : [...buildEvidenceExam().parts, ...buildExamPaper().parts];
  const messages: ProgressiveMessage[] = [];
  for (const id of prior) {
    const priorScenario = frozenScenarios.find(item => item.id === id);
    let scenario = priorScenario;
    const result = results.get(id);
    if (!scenario || !result) throw new Error(`Missing frozen prior part or result: ${current.id} needs ${id}`);
    const frozen = progressiveRequirements(scenario)!;
    const revision=(scenario.requirements as {offlineRevision?:{policy?:string;notice?:string;graderVersion?:string}})?.offlineRevision;
    const citation=revision?.policy==='citation-membership-v1';
    if(citation){
      if(!revision.notice||!revision.graderVersion||!scenario.promptTemplate.endsWith(revision.notice))
        throw new Error(`Progressive paper drift: ${id}`);
      scenario={...scenario,scenarioVersion:revision.graderVersion,promptTemplate:scenario.promptTemplate.slice(0,-revision.notice.length)};
    }
    let keys: string[];
    if (frozen.reviewedMathStage) {
      keys = frozen.reviewedMathStage.items.map(item => item.key);
    } else if (frozen.reviewedTemporal) {
      keys = frozen.reviewedTemporal.slots.map(item => item.key);
    } else if (frozen.reviewedCitationRule) {
      keys = Object.keys(frozen.reviewedCitationRule.reference);
    } else {
      const revisedP3 = ['HX3-03-P3','DX3-10-P3'].includes(id) && scenario.scenarioVersion === '1.2.0';
      const revisedPublic = scenario.scenarioVersion === EVIDENCE_PUBLIC_CONTRACT_VERSION;
      const revisedSchema = usesSchemaEvidence(scenario.scenarioVersion);
      const original = scenario.dimension === 'reasoning_math' ? mathPartForSnapshot(id, frozen.questionHash) : paperParts.find(item => item.id === id);
      const revise = scenario.scenarioVersion === EVIDENCE_STATUS_VERSION ? buildEvidenceStatusRevision
        : scenario.scenarioVersion === EVIDENCE_SUPPORT_VERSION ? buildEvidenceSupportRevision
        : scenario.scenarioVersion === EVIDENCE_CLARIFICATION_VERSION ? buildEvidenceClarification
        : scenario.scenarioVersion === EVIDENCE_CITATIONS_VERSION ? buildCitationRevision
        : scenario.scenarioVersion === EVIDENCE_FIELDS_VERSION ? buildEvidenceFieldsRevision : undefined;
      let part = revise && original
        ? revise(buildEvidenceExam().parts.find(item => item.id === id)!)
        : revisedSchema
        ? buildSchemaEvidenceRevision(buildEvidenceExam().parts.find(item => item.id === id)!)
        : revisedPublic
        ? buildPublicEvidenceRevision(buildEvidenceExam().parts.find(item => item.id === id)!)
        : revisedP3
        ? buildRevisedEvidencePart(buildEvidenceExam().parts.find(item => item.id === id)!)
        : original;
      if (!part) throw new Error(`Missing frozen prior part or result: ${current.id} needs ${id}`);
      part=resolvePrompt040(part,frozen.questionHash,scenario.promptTemplate);
      if(citation && (frozen.questionHash!==part.question.questionHash || scenario.promptTemplate!==part.question.messages[0].content))
        throw new Error(`Progressive paper drift: ${id}`);
      if ((revisedP3 || revisedPublic || revisedSchema || revise) && (frozen.questionHash !== part.question.questionHash
          || scenario.promptTemplate !== part.question.messages[0].content)) {
        throw new Error(`Progressive paper drift: ${id}`);
      }
      if (frozen.questionHash && frozen.questionHash !== part.question.questionHash) {
        const currentPrompt = part.question.messages.length === 1 && part.question.messages[0].role === 'user'
          ? part.question.messages[0].content : '';
        const safeLegacyTimeLimit = scenario.id === part.id
          && scenario.dimension === part.question.dimension
          && typeof scenario.promptTemplate === 'string'
          && differsOnlyByHardTimeLimit(scenario.promptTemplate, currentPrompt);
        if (!safeLegacyTimeLimit) throw new Error(`Progressive paper drift: ${id}`);
      }
      keys = part.items.map(item => item.key);
    }
    const committed = result.environmentError ? new Map<string, unknown>()
      : committedItems(result.modelOutput, keys).items;
    messages.push({ role: 'user', content: candidateQuestionPrompt(priorScenario!) });
    messages.push({ role: 'assistant', content: committed.size
      ? [...committed].map(([item, answer]) => JSON.stringify({ item, answer })).join('\n')
      : '本问未提交完整答案。' });
  }
  return messages;
}
