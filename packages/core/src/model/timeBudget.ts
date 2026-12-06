import type { EvalConstraints, ModelParams, GenerationDiagnostics } from '@zxbench/types';

export const DEFAULT_EVALUATION_TIME_LIMIT_MS = 3_600_000;

/** Preserve existing timer precedence. A hard call limit may be a scenario limit OR remaining loop time. */
export function resolveCallTimeBudget(
  constraints: EvalConstraints | undefined, params: ModelParams, external = false,
): NonNullable<GenerationDiagnostics['timeBudget']> {
  const run = constraints?.hardTimeLimitMs ?? null;
  const hard = params.hardTimeoutMs ?? null;
  const model = params.timeout ?? null;
  const base = hard ?? run ?? model ?? DEFAULT_EVALUATION_TIME_LIMIT_MS;
  return {
    declaredRunLimitMs: run, hardCallLimitMs: hard, modelDefaultLimitMs: model,
    effectiveLimitMs: external ? null : run == null ? base : Math.min(base, run),
    timerOwner: external ? 'external' : 'caller',
  };
}
