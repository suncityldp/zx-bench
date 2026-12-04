import { runQuickJsScoringSuite, validQuickJsObservationContract, type QuickJsObservationContract } from '../execution/quickJsObservation.js';
import { summarizePilotRequirements, type PilotRequirement } from './pilotRequirements.js';
import { runProjectRpcPilot, type ProjectRpcPilotContract } from '../execution/projectRpcPilot.js';
import { isDeepStrictEqual } from 'node:util';

export interface RepairPilotContract {
  runtime: 'quickjs-sync-host-verdict' | 'general-node-project';
  language: 'javascript' | 'typescript';
  observation: QuickJsObservationContract;
  requirements: (PilotRequirement & { caseIds: string[] })[];
}
/** New opt-in pilot only. Does not replace the legacy project_repair grader. */
export async function runRepairPilot(code: string, c: RepairPilotContract) {
  if (c.runtime !== 'quickjs-sync-host-verdict') return {
    state: 'scoring_unmeasured', strictPass: null, score: null,
    reason: 'General Node projects still need a candidate/verifier boundary; shared hidden tests are not an independent verifier.',
  };
  if (!validQuickJsObservationContract(c.observation)) throw Error('Invalid source observation contract');
  const ids = new Set(c.observation.cases.map(x => x.id));
  if (!c.requirements.length || c.requirements.some(r => !r.caseIds.length || r.caseIds.some(id => !ids.has(id)))) throw Error('Every requirement must bind actual source case IDs');
  // Validate weights/identity BEFORE invoking a candidate runtime.
  summarizePilotRequirements(c.requirements, []);
  const result = await runQuickJsScoringSuite(code, c.language, c.observation);
  if (result.infrastructureError) return { state: 'environment_error', strictPass: null, score: null, reason: result.infrastructureError, runtime: result };
  const checks = c.requirements.map(r => {
    const actual = r.caseIds.map(id => result.details.find(x => x.testId === id));
    const complete = actual.every(Boolean);
    return { requirementId: r.id, result: !complete ? 'unknown' as const : actual.every(x => x!.passed) ? 'pass' as const : 'fail' as const,
      basis: 'verified' as const, checkerVersion: 'repair-pilot-quickjs-v1',
      evidence: actual.filter(Boolean).map(x => `source-case:${x!.testId};exit:${x!.exitCode};passed:${x!.passed}`) };
  });
  return { ...summarizePilotRequirements(c.requirements, checks), state: 'restricted_runtime_measured', runtime: result,
    boundary: 'Expected values stay in host comparison; candidate executes in the existing synchronous WASM observer. No full Node/filesystem/async compatibility claim.' };
}

export interface ProjectRepairApiPilotContract {
  execution: ProjectRpcPilotContract;
  requirements: (PilotRequirement & { callIndexes: number[] })[];
}
export async function runProjectRepairApiPilot(files: { path: string; content: string }[], c: ProjectRepairApiPilotContract) {
  summarizePilotRequirements(c.requirements, []);
  if (c.requirements.some(r => !r.callIndexes.length || r.callIndexes.some(i => !Number.isInteger(i) || i < 0 || i >= c.execution.calls.length))
    || c.execution.calls.some((_, i) => !c.requirements.some(r => r.callIndexes.includes(i)))) throw Error('Source requirements must cover the declared API calls');
  const raw = await runProjectRpcPilot(files, c.execution);
  if (raw.strictPass === null) return { state: 'execution_unmeasured', score: null, strictPass: null, raw };
  let values: any[] = [];
  try { const report = JSON.parse(raw.result.stdout); if (report.protocol === c.execution.protocol && Array.isArray(report.observations)) values = report.observations; } catch { /* Retain the actual failed delivery, never reconstruct it. */ }
  const check = (i: number) => raw.result.success && values[i]?.kind === 'return' && isDeepStrictEqual(values[i].value, c.execution.expected[i]);
  const summary = summarizePilotRequirements(c.requirements, c.requirements.map(r => ({ requirementId: r.id,
    result: r.callIndexes.every(check) ? 'pass' : 'fail', basis: 'verified', checkerVersion: 'node-project-api-requirements-v1',
    evidence: r.callIndexes.map(i => `api-call:${i};matched:${check(i)};container-exit:${raw.result.exitCode}`) })));
  return { ...summary, state: values.length === c.execution.calls.length ? 'api_requirements_measured' : 'required_output_incomplete', raw };
}
