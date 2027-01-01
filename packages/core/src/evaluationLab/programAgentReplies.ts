import type { Scenario } from '@zxbench/types';
import { hashScenarioShort } from '../contracts/canonicalize.js';

const policy = 'deadline-only-v1';
const logPolicy = 'fold-tool-log-v1';
const logRuntime = {
  path: 'data/execution/program-engineering/runtime-v4.mjs',
  sha256: '2f6a0dfed022ab49ad37901c82002ca93d5d08899fb17a9d0ad9a8aea02b3e84',
};

// Only new packs opt in. Retain the exact base fixture, including membership
// fixes, and pin the model-visible transformation separately in the pack.
export function programLogRuntime(s: Scenario) {
  const spec = (s.requirements as { programToolLog?: { policy?: string; runtime?: typeof logRuntime } })?.programToolLog;
  if (spec === undefined && !s.scenarioVersion.includes('+' + logPolicy)) return undefined;
  if (!engineeringTask(s) || spec?.policy !== logPolicy ||
      !s.scenarioVersion.endsWith('+' + logPolicy + '+program-' + policy) ||
      spec.runtime?.path !== logRuntime.path || spec.runtime?.sha256 !== logRuntime.sha256) {
    throw Error('INVALID_PROGRAM_TOOL_LOG_POLICY');
  }
  return logRuntime;
}

function engineeringTask(s: Scenario) {
  return s.grader === 'qualified_native_artifact' && s.dimension === 'program'
    && /^NEXT-PR-AGENT-(00[1-9]|0[1-5][0-9]|060)$/.test(s.id);
}

// Apply at selection only. Saved packs retain their own version and reply budget.
export function withProgramAgentDeadline(s: Scenario): Scenario {
  if (!engineeringTask(s)) return s;
  const prompt = JSON.parse(s.promptTemplate);
  if (prompt.task?.sourceId !== s.id || prompt.delivery?.maximumRepliesPerProfile !== 28) {
    throw Error('UNEXPECTED_PROGRAM_AGENT_DELIVERY');
  }
  // Time is set per run, not by the old 900s fixture. Tools return the live remaining time.
  delete prompt.delivery.trajectoryAllowanceMilliseconds;
  prompt.delivery.maximumRepliesPerProfile = null;
  prompt.delivery.replyPolicy = 'No fixed reply count. Complete the task within the run time limit.';
  const revised = { ...s, promptTemplate: JSON.stringify(prompt), scenarioVersion: s.scenarioVersion + '+' + logPolicy + '+program-' + policy,
    requirements: { ...s.requirements, programAgentReplyPolicy: policy,
      programToolLog: { policy: logPolicy, runtime: { ...logRuntime } } } };
  return { ...revised, scenarioHash: hashScenarioShort(revised) };
}

export function nativeReplyLimit(s: Scenario, bound: number, allowance: number): number | null {
  const revision = (s.requirements as {programAgentReplyPolicy?: unknown} | undefined)?.programAgentReplyPolicy;
  if (revision === undefined) return bound;
  if (revision !== policy || !engineeringTask(s) || bound !== 28 ||
      !s.scenarioVersion.endsWith('+program-' + policy) || !Number.isSafeInteger(allowance) || allowance <= 0) {
    throw Error('INVALID_PROGRAM_AGENT_REPLY_POLICY');
  }
  return null;
}
