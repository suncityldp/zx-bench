/** Requirements, not assertion counts. This sidecar never overwrites a historical score. */
export interface PilotRequirement {
  id: string;
  category: 'core' | 'boundary' | 'regression' | 'safety' | 'evidence' | 'state';
  critical: boolean;
  weight: number;
}
export interface PilotRequirementCheck {
  requirementId: string;
  result: 'pass' | 'fail' | 'unknown';
  evidence: string[];
  checkerVersion: string;
  basis: 'verified' | 'semantic_certificate' | 'declaration';
  failureKind?: 'model' | 'environment' | 'scoring' | 'unknown';
}
export function summarizePilotRequirements(requirements: PilotRequirement[], checks: PilotRequirementCheck[]) {
  if (!requirements.length || new Set(requirements.map(r => r.id)).size !== requirements.length) throw Error('Unique nonempty requirement plan required');
  if (requirements.some(r => !r.id || !Number.isFinite(r.weight) || r.weight <= 0)) throw Error('Positive predeclared requirement weights required');
  if (new Set(checks.map(c => c.requirementId)).size !== checks.length || checks.some(c => !requirements.some(r => r.id === c.requirementId))) throw Error('Exactly one check per known requirement; do not count repeated assertions');
  const rows = requirements.map(r => {
    const c = checks.find(c => c.requirementId === r.id);
    const measured = !!c && ['pass', 'fail'].includes(c.result) && c.basis !== 'declaration' && !!c.checkerVersion && c.evidence.length > 0 && !['environment', 'scoring', 'unknown'].includes(c.failureKind ?? '');
    return { ...r, result: measured ? c!.result : 'unknown' as const, check: c ?? null };
  });
  const critical = rows.filter(r => r.critical);
  const strictPass = critical.some(r => r.result === 'fail') ? false : critical.length && critical.every(r => r.result === 'pass') ? true : null;
  const total = rows.reduce((s, r) => s + r.weight, 0);
  const lower = 100 * rows.filter(r => r.result === 'pass').reduce((s, r) => s + r.weight, 0) / total;
  const upper = lower + 100 * rows.filter(r => r.result === 'unknown').reduce((s, r) => s + r.weight, 0) / total;
  return { version: 'pilot-requirements-v1', strictPass, score: rows.every(r => r.result !== 'unknown') ? lower : null,
    scoreBounds: { lower, upper }, rows,
    categories: [...new Set(rows.map(r => r.category))].map(category => ({ category, planned: rows.filter(r => r.category === category).length, passed: rows.filter(r => r.category === category && r.result === 'pass').length, unknown: rows.filter(r => r.category === category && r.result === 'unknown').length })),
    historicalScoreChanged: false,
  };
}

/** An evidence receipt is not a security certificate. Applies only to new pilot admission. */
export interface PilotBoundary {
  execution: 'quickjs-sync-host-verdict' | 'node-rpc-host-verdict' | 'node-shared-tests' | 'tool-api-only';
  implementationEvidence: string[];
  expectedValuesCandidateReachable: boolean | null;
  verifierStateCandidateWritable: boolean | null;
  nativeGeneralProjectRequired: boolean;
}
export function inspectPilotBoundary(b: PilotBoundary) {
  const reasons: string[] = [];
  if (!b.implementationEvidence.length) reasons.push('implementation_evidence_missing');
  if (b.expectedValuesCandidateReachable !== false) reasons.push('expected_value_boundary_unproved');
  if (b.verifierStateCandidateWritable !== false) reasons.push('verifier_write_boundary_unproved');
  if (b.execution === 'node-shared-tests') reasons.push('shared_workspace_tests_not_an_independent_verifier');
  if (b.execution === 'quickjs-sync-host-verdict' && b.nativeGeneralProjectRequired) reasons.push('restricted_runtime_does_not_qualify_general_node_project');
  if (b.execution === 'node-rpc-host-verdict' && b.nativeGeneralProjectRequired) reasons.push('json_api_contract_does_not_qualify_arbitrary_in_process_tests');
  return { version: 'pilot-boundary-admission-v1', qualifiedForDeclaredScope: reasons.length === 0, reasons,
    limit: 'Declared implementation receipts must be reviewed for the exact source. This function does not certify absence of sandbox vulnerabilities or alter old grades.' };
}
