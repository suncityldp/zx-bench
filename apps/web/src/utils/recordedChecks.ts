import type { CriterionResult } from '@zxbench/types';

// IDs of the checks added by the orchestrator, not inferred from score or answer text.
const runtimeIds = new Set(['answer_first', 'hard_time_limit', 'token_budget']);

export function groupRecordedChecks(criteria: readonly CriterionResult[] | undefined) {
  const groups = [
    { kind: 'runtime' as const, checks: [] as CriterionResult[] },
    { kind: 'other' as const, checks: [] as CriterionResult[] },
  ];
  for (const check of criteria ?? []) {
    groups[runtimeIds.has(check.id) ? 0 : 1].checks.push(check);
  }
  return groups.filter(group => group.checks.length > 0).map(group => {
    const passed = group.checks.filter(check => check.status === 'pass').length;
    const failed = group.checks.filter(check => check.status === 'fail').length;
    const unmeasured = group.checks.length - passed - failed;
    return {
      ...group,
      passed,
      failed,
      unmeasured,
      color: failed > 0 ? 'red' : passed === group.checks.length ? 'green' : passed > 0 ? 'gold' : 'default',
    };
  });
}
