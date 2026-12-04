/** One generation at a time; finished candidates may wait for grading concurrently. */
export async function runJudgePipeline<T>(options: {
  items: readonly T[];
  maxInFlight: number;
  beforeStart: () => Promise<boolean>;
  groupKey: (item: T) => string | undefined;
  process: (item: T, releaseGeneration: () => void) => Promise<void>;
}): Promise<void> {
  if (!Number.isInteger(options.maxInFlight) || options.maxInFlight < 1) {
    throw new Error('Invalid judge pipeline capacity');
  }
  const pending = new Set<Promise<void>>();
  const groups = new Map<string, Promise<void>>();
  let failure: unknown;
  try {
    for (const item of options.items) {
      while (pending.size >= options.maxInFlight) await Promise.race(pending);
      if (failure) throw failure;
      const group = options.groupKey(item);
      if (group) await groups.get(group);
      if (failure) throw failure;
      if (!(await options.beforeStart())) break;
      let release!: () => void;
      const generationFinished = new Promise<void>(resolve => { release = resolve; });
      let task!: Promise<void>;
      task = Promise.resolve().then(() => options.process(item, release))
        .catch(error => { failure ??= error; })
        .finally(() => { release(); pending.delete(task); });
      pending.add(task);
      if (group) groups.set(group, task);
      // The owning evaluator releases only once no candidate calls remain.
      await generationFinished;
    }
  } finally {
    await Promise.all(pending);
  }
  if (failure) throw failure;
}
