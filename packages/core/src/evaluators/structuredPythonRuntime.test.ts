import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { createStructuredPythonRuntime, isPythonRuntimeFailure, resolveFrozenGraderCommand } from './structuredPythonRuntime.js';

type Runner = NonNullable<Parameters<typeof createStructuredPythonRuntime>[0]>;
const unavailable = {status:null, error:Object.assign(new Error('missing'), {code:'ENOENT'}), stdout:'', stderr:''} as ReturnType<Runner>;
const python3 = path.resolve('virtual-python3');
const ok = (executable=python3) => ({status:0, stdout:JSON.stringify({executable,version:[3,12,3]}),stderr:''}) as ReturnType<Runner>;

describe('graded Python runtime selection', () => {
  it('probes python3 when only that alias is installed, then reuses its verified path', () => {
    const probe = vi.fn<Runner>(exe => exe === 'python3' ? ok() : unavailable);
    const resolve = createStructuredPythonRuntime(probe, () => undefined);
    expect(resolve('grader').executable).toBe(python3);
    expect(resolve('grader').executable).toBe(python3);
    expect(probe.mock.calls.map(c=>c[0])).toEqual(['python','python3']);
  });
  it('reports both missing aliases without attempting a grader', () => {
    const probe = vi.fn<Runner>(() => unavailable);
    expect(() => createStructuredPythonRuntime(probe, () => undefined)('grader')).toThrow(/STRUCTURED_PYTHON_UNAVAILABLE/);
    expect(probe.mock.calls.map(c=>c[0])).toEqual(['python','python3']);
  });
  it('does not use cached auto-detection or fall back if an explicit interpreter is invalid', () => {
    let explicit: string|undefined;
    const probe = vi.fn<Runner>(exe => exe === 'python3' ? ok() : unavailable);
    const resolve = createStructuredPythonRuntime(probe, () => explicit);
    expect(resolve('grader').executable).toBe(python3);
    explicit = path.resolve('missing-explicit');
    expect(() => resolve('grader')).toThrow(/STRUCTURED_PYTHON_UNAVAILABLE/);
    expect(probe.mock.calls.map(c=>c[0])).toEqual(['python','python3',explicit]);
  });
  it('does not rewrite pinned executable commands or mistake unrelated errors for Python availability', () => {
    expect(resolveFrozenGraderCommand('node')).toBe('node');
    expect(resolveFrozenGraderCommand('python3.12')).toBe('python3.12');
    expect(resolveFrozenGraderCommand(python3)).toBe(python3);
    expect(isPythonRuntimeFailure('native worker exited')).toBe(false);
    expect(isPythonRuntimeFailure('STRUCTURED_PYTHON_UNAVAILABLE: {}')).toBe(true);
  });
});
