/** Prospective gate for the three objective pilot directions, not authority to call a model. */
export interface ObjectiveTrialMaterial {
  id: string;
  familyId: string | null;
  dimension: 'repair' | 'evidence' | 'workflow';
  kind: 'software_control' | 'benchmark_material';
  split: 'development' | 'confirmation';
  publicInputHash: string | null;
  scorerHash: string | null;
  referenceEvidence: string[];
  softwareControlsEvidence: string[];
  candidateBoundaryEvidence: string[];
  familyIsolationEvidence: string[];
  accessControlEvidence: string[];
  previousFirstClosed: boolean;
}
export interface ObjectiveTrialBudget {
  profiles: string[];
  repeats: number;
  maxReplies: number;
  secondsPerTrajectory: number;
  maxTransportRetries: number;
  judgeAttemptsPerOutput: number;
  moneyLimit: { amount: number; currency: string } | null;
  explicitBudgetApprovalEvidence: string | null;
}
export function inspectObjectiveTrial(materials: ObjectiveTrialMaterial[], budget: ObjectiveTrialBudget) {
  if (!budget.profiles.length || new Set(budget.profiles).size !== budget.profiles.length || !Number.isInteger(budget.repeats) || budget.repeats < 1
    || !Number.isInteger(budget.maxReplies) || budget.maxReplies < 1 || !Number.isFinite(budget.secondsPerTrajectory) || budget.secondsPerTrajectory <= 0
    || !Number.isInteger(budget.maxTransportRetries) || budget.maxTransportRetries < 0 || !Number.isInteger(budget.judgeAttemptsPerOutput) || budget.judgeAttemptsPerOutput < 0) throw Error('Explicit finite trial budget required');
  if (new Set(materials.map(x => x.id)).size !== materials.length) throw Error('Duplicate material identity');
  const items = materials.map(m => {
    const reasons: string[] = [];
    if (m.kind !== 'benchmark_material') reasons.push('software_control_is_not_a_benchmark_question');
    if (!m.familyId) reasons.push('family_unknown');
    if (!m.publicInputHash || !m.scorerHash) reasons.push('version_identity_unknown');
    if (!m.referenceEvidence.length || !m.softwareControlsEvidence.length || !m.candidateBoundaryEvidence.length) reasons.push('source_qualification_incomplete');
    if (m.previousFirstClosed) reasons.push('closed_first_no_replay');
    if (m.split === 'confirmation' && (!m.familyIsolationEvidence.length || !m.accessControlEvidence.length)) reasons.push('confirmation_identity_is_not_isolation');
    const familyOverlap = m.familyId && materials.some(x => x.familyId === m.familyId && x.split !== m.split);
    if (familyOverlap) reasons.push('development_confirmation_family_overlap');
    return { id: m.id, eligible: reasons.length === 0, reasons };
  });
  const reasons: string[] = [];
  if (!materials.length || items.some(x => !x.eligible)) reasons.push('no_complete_qualified_source_scope');
  if (!budget.explicitBudgetApprovalEvidence) reasons.push('explicit_budget_approval_missing');
  if (!budget.moneyLimit || !Number.isFinite(budget.moneyLimit.amount) || budget.moneyLimit.amount < 0 || !budget.moneyLimit.currency) reasons.push('monetary_limit_unconfirmed');
  const trajectories = materials.length * budget.profiles.length * budget.repeats;
  const candidateHttpUpper = trajectories * budget.maxReplies + budget.maxTransportRetries;
  const judgeHttpUpper = trajectories * budget.judgeAttemptsPerOutput;
  return { version: 'objective-trial-admission-v1', readyToRequestExecution: reasons.length === 0, reasons, items,
    counts: { sourceUnits: materials.filter(m => m.kind === 'benchmark_material').length,
      declaredFamilies: new Set(materials.filter(m => m.kind === 'benchmark_material' && m.familyId).map(m => m.familyId)).size,
      trajectories, eligibleTrajectories: items.filter(x => x.eligible).length * budget.profiles.length * budget.repeats,
      calculationIncludesIneligibleMaterials: items.some(x => !x.eligible), candidateHttpUpper, judgeHttpUpper, allHttpUpper: candidateHttpUpper + judgeHttpUpper },
    independentConfirmationExecuted: false, conclusion: 'insufficient_evidence',
    limit: 'Counts and referenced declarations are not independent source certification or permission to dispatch. Tool-internal model/API calls need an additional explicit allowance.' };
}
