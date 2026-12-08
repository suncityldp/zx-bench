/**
 * Select the authoritative result row for each question.
 *
 * A retry, resume, or Judge-only rescore supersedes the earlier row. Scores are
 * deliberately not considered: choosing the highest score would bias reruns and
 * make a failed corrective rerun disappear from the aggregate.
 */
export function selectLatestScenarioResults<
  T extends { scenarioId: string; finishedAt: Date | string; startedAt?: Date | string; id?: string },
>(results: readonly T[]): T[] {
  return selectLatestResultsByKey(results, (result) => result.scenarioId);
}

/** Same replacement policy for composite scopes such as run + scenario. */
export function selectLatestResultsByKey<
  T extends { finishedAt: Date | string; startedAt?: Date | string; id?: string },
>(results: readonly T[], keyOf: (result: T) => string): T[] {
  const selected = new Map<string, T>();

  for (const result of results) {
    const key = keyOf(result);
    const previous = selected.get(key);
    if (!previous || compareResultOrder(result, previous) > 0) {
      selected.set(key, result);
    }
  }

  return Array.from(selected.values());
}

function compareResultOrder(
  left: { finishedAt: Date | string; startedAt?: Date | string; id?: string },
  right: { finishedAt: Date | string; startedAt?: Date | string; id?: string },
): number {
  const leftFinished = timestamp(left.finishedAt);
  const rightFinished = timestamp(right.finishedAt);
  if (leftFinished !== rightFinished) return leftFinished - rightFinished;

  const leftStarted = timestamp(left.startedAt);
  const rightStarted = timestamp(right.startedAt);
  if (leftStarted !== rightStarted) return leftStarted - rightStarted;

  const leftId = left.id ?? '';
  const rightId = right.id ?? '';
  return leftId.localeCompare(rightId) || (leftId === rightId ? 0 : leftId < rightId ? -1 : 1);
}

function timestamp(value: Date | string | undefined): number {
  if (value === undefined) return Number.NEGATIVE_INFINITY;
  const parsed = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}
