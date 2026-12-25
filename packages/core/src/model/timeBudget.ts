import type { EvalConstraints, ModelParams, GenerationDiagnostics } from '@zxbench/types';

export const DEFAULT_EVALUATION_TIME_LIMIT_MS = 3_600_000;

/** Preserve existing timer precedence. A hard call limit may be a scenario limit OR remaining loop time. */
export function resolveCallTimeBudget(
  constraints: EvalConstraints | undefined, params: ModelParams, external = false,
): NonNullable<GenerationDiagnostics['timeBudget']> {
  const run = constraints?.hardTimeLimitMs ?? null;
  const hard = params.hardTimeoutMs ?? null;
  const model = params.timeout ?? null;
  const base = hard ?? run ?? model ?? 600_000;
  return {
    declaredRunLimitMs: run, hardCallLimitMs: hard, modelDefaultLimitMs: model,
    effectiveLimitMs: external ? null : run == null ? base : Math.min(base, run),
    timerOwner: external ? 'external' : 'caller',
  };
}

export interface QuotaWait {
  callId: string;
  kind: 'cooldown' | 'probe';
  start: number;
  end: number;
  waitMs: number;
}

export interface TaskTiming {
  wallElapsedMs?: number;
  quotaWaitMs?: number;
  quotaWaits?: QuotaWait[];
}

/** Created once after fixture setup. Only the provider gate can credit a wait. */
export class TaskBudget {
  private readonly waits: QuotaWait[] = [];
  private credited = 0;

  constructor(readonly limitMs: number, readonly signal?: AbortSignal, private readonly started = Date.now()) {}

  get deadlineAt(): number { return this.started + this.limitMs + this.credited; }

  readonly onQuotaWait = (ms: number, receipt: QuotaWait) => {
    this.credited += ms;
    this.waits.push(receipt);
  };

  remaining(): number {
    this.signal?.throwIfAborted();
    return this.deadlineAt - Date.now();
  }

  timing() {
    const wallElapsedMs = Date.now() - this.started;
    return { elapsedMs: wallElapsedMs - this.credited, wallElapsedMs,
      quotaWaitMs: this.credited, quotaWaits: this.waits };
  }
}

export class TaskDeadlineError extends Error {
  constructor() { super('Task time budget exhausted'); }
}
