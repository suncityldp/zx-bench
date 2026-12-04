import { snapshotHash } from '../contracts/pack.js';
import { runInContainer, type ContainerFile } from './containerRunner.js';

/** Trusted author-supplied original project, with lockfiles and dependencies already in the pinned image. */
export interface EnvironmentContract {
  image: string;
  files: ContainerFile[];
  checks: { id: string; command: string[] }[];
}
export async function qualifyExecutionEnvironment(contract: EnvironmentContract) {
  if (!contract || !/^[\w./:-]+@sha256:[a-f0-9]{64}$/.test(contract.image)
    || !Array.isArray(contract.files) || !Array.isArray(contract.checks) || !contract.checks.length
    || new Set(contract.checks.map(c => c.id)).size !== contract.checks.length
    || contract.checks.some(c => !c.id || !Array.isArray(c.command) || !c.command.length || c.command.some(v => typeof v !== 'string')))
    throw Error('INVALID_ENVIRONMENT_QUALIFICATION_CONTRACT');
  const checks = [];
  for (const check of contract.checks) {
    const r = await runInContainer({ image: contract.image, command: check.command, files: contract.files,
      localImageOnly: true, readOnlyRoot: true, readOnly: true, networkDisabled: true, runAsNonRoot: true,
      timeoutMs: 30_000, maxOutputBytes: 65_536 });
    checks.push({ id: check.id, commandHash: snapshotHash(check.command), passed: r.exitCode === 0 && !r.timedOut && !r.infrastructureError && !r.outputLimitExceeded,
      exitCode: r.exitCode, timedOut: r.timedOut, outputHash: snapshotHash({ stdout: r.stdout, stderr: r.stderr }),
      imageReference: contract.image, infrastructureError: r.infrastructureError ?? null });
    if (!checks.at(-1)!.passed) break;
  }
  return { version: 1, contractHash: snapshotHash(contract),
    status: checks.length === contract.checks.length && checks.every(c => c.passed) ? 'qualified' : 'environment_error',
    checks, originalProjectOnly: true, candidateCodeExecuted: false };
}
