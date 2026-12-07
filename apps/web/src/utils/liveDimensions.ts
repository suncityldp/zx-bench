import type { DimensionProgress } from '@zxbench/types';

export function liveDisplayDimension(dimension: string): string {
  return dimension === 'agent_workflow' || dimension === 'agent_loop' ? 'agent_execution' : dimension;
}

export function mergeLiveDimensionProgress(progress: DimensionProgress[]): DimensionProgress[] {
  const rows = new Map<string, DimensionProgress>();
  for (const row of progress) {
    const dimension = liveDisplayDimension(row.dimension);
    const previous = rows.get(dimension);
    if (!previous) {
      rows.set(dimension, { ...row, dimension });
      continue;
    }
    const scores = [...previous.scores, ...row.scores];
    rows.set(dimension, {
      dimension,
      total: previous.total + row.total,
      completed: previous.completed + row.completed,
      passed: previous.passed + row.passed,
      failed: previous.failed + row.failed,
      redLine: previous.redLine + row.redLine,
      avgScore: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : 0,
      scores,
    });
  }
  return [...rows.values()];
}

export function mergeLiveDimensionAverages(averages: Record<string, number | null> | undefined) {
  if (!averages) return undefined;
  const { agent_workflow: workflow, agent_loop: loop, ...display } = averages;
  if (display.agent_execution === undefined && (workflow !== undefined || loop !== undefined)) {
    display.agent_execution = workflow != null && loop != null ? (workflow * 8 + loop * 3) / 11 : workflow ?? loop ?? null;
  }
  return display;
}
