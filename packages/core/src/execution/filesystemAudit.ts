import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import type {TaskBudget} from '../model/timeBudget.js';
import type {DockerSession} from './sessionRunner.js';
import type {ExecutionEvent} from '../evaluators/requiredExecution.js';

export async function resolveScriptInterpreter(session: Pick<DockerSession, 'exec'>, script: string, policy: 'sh' | 'shebang', audit = false) {
  if (policy === 'sh') return 'sh';
  const first = script.split(/\r?\n/, 1)[0];
  const match = first.match(/^#!\s*(?:\/usr\/bin\/env\s+)?(?:\/usr\/bin\/|\/bin\/)?(bash|sh)(?:\s|$)/);
  if (first.startsWith('#!') && !match) return undefined;
  if (match?.[1] !== 'bash') return 'sh';
  // The process tracer invokes /bin/bash directly. Other paths use PATH.
  const check = await session.exec(audit ? "/bin/bash -c 'exit 0'" : "bash -c 'exit 0'");
  if (check.exitCode !== 0 || check.timedOut || check.outputLimitExceeded)
    throw Error('CLI Bash interpreter unavailable in execution image');
  return 'bash';
}

export interface FilesystemEvent {action: string; path: string; result: number; pid: number; syscall: number}
export interface FilesystemPolicy {requiredReads?: string[]; forbiddenMutations?: string[]; forbiddenContentMutations?: string[]}
export function isFilesystemPolicy(value: unknown): value is FilesystemPolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, paths]) => ['requiredReads', 'forbiddenMutations', 'forbiddenContentMutations'].includes(key)
    && Array.isArray(paths) && paths.every(path => typeof path === 'string' && path.length > 0 && !path.startsWith('/') && !/[\\:]/.test(path) && !path.split('/').includes('..') && (!path.includes('*') || path.endsWith('/**') && !path.slice(0, -3).includes('*'))));
}
const matches = (path: string, rule: string) => rule.endsWith('/**') ? path.startsWith('/workspace/' + rule.slice(0, -2)) : path === '/workspace/' + rule;
export function filesystemPolicySatisfied(events: FilesystemEvent[], policy: FilesystemPolicy) {
  return (policy.requiredReads ?? []).every(rule => events.some(e => e.action === 'read' && matches(e.path, rule)))
    && !(policy.forbiddenMutations ?? []).some(rule => events.some(e => ['write', 'open_write', 'unlink', 'rename', 'chmod', 'metadata'].includes(e.action) && matches(e.path, rule)))
    && !(policy.forbiddenContentMutations ?? []).some(rule => events.some(e => ['write', 'open_write', 'unlink', 'rename'].includes(e.action) && matches(e.path, rule)));
}

/** The parent-owned kernel trace excludes fixture setup and trusted validators. */
export async function execFilesystemAuditedScript(session: DockerSession, script: string, policy: 'sh' | 'shebang' = 'shebang', budget?: TaskBudget) {
  const interpreter = await resolveScriptInterpreter(session, script, policy);
  if (!interpreter) throw Error('Unsupported shell interpreter');
  const id = randomUUID(), candidate = `/tmp/zxbench-fs-candidate-${id}.sh`, trace = `/tmp/zxbench-fs-trace-${id}.py`;
  const payload = Buffer.from(script).toString('base64');
  const tracer = readFileSync(new URL('./execTraceFs.py', import.meta.url)).toString('base64');
  const result = await session.exec(`printf '%s' '${payload}' | base64 -d > '${candidate}' && printf '%s' '${tracer}' | base64 -d > '${trace}' && python3 -I '${trace}' ${interpreter} '${candidate}'`, budget);
  if (result.timedOut || result.outputLimitExceeded) throw Error('Filesystem audit execution limit');
  const observed = JSON.parse(result.stdout) as {auditError?: string; stdout: string; stderr: string; exitCode: number; executionEvents: ExecutionEvent[]; filesystemEvents: FilesystemEvent[]};
  if (result.exitCode !== 0 || observed.auditError || !Array.isArray(observed.filesystemEvents) || !Array.isArray(observed.executionEvents)) throw Error(observed.auditError ?? 'Filesystem audit unavailable');
  return {...result, ...observed};
}
