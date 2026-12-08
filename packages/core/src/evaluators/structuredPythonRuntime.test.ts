import {describe,expect,it,vi} from 'vitest';
import {createStructuredPythonRuntime,isPythonCommand,PYTHON_COMMAND_CANDIDATES} from './structuredPythonRuntime.js';

type Run = Parameters<typeof createStructuredPythonRuntime>[0];
const probe = (executable: string, version = [3, 12, 3]) => ({
  status: 0, signal: null, pid: 1, output: [null, '', null],
  stdout: JSON.stringify({ executable, version }), stderr: '', error: undefined,
}) as never;
const missing = (command: string) => {
  const error = Object.assign(new Error(`spawnSync ${command} ENOENT`), { code: 'ENOENT' });
  return { status: null, signal: null, pid: 0, output: [null, '', null], stdout: '', stderr: '', error } as never;
};
const callsOf = (run: unknown) => (run as { mock: { calls: unknown[][] } }).mock.calls.map(call => call[0]);

describe('structured python runtime resolution', () => {
  it('falls back from the frozen `python` placeholder to python3', () => {
    const run = vi.fn((command: string) => command === 'python' ? missing('python') : probe('/usr/bin/python3')) as unknown as Run;
    const requireRuntime = createStructuredPythonRuntime(run, () => undefined);
    expect(requireRuntime('formats')).toMatchObject({ executable: '/usr/bin/python3' });
    expect(callsOf(run)).toEqual(['python', 'python3']);
  });

  it('reports every unavailable candidate instead of a bare ENOENT', () => {
    const run = vi.fn((command: string) => missing(command)) as unknown as Run;
    expect(() => createStructuredPythonRuntime(run, () => undefined)('formats'))
      .toThrow(/STRUCTURED_PYTHON_UNAVAILABLE/);
    expect(callsOf(run)).toEqual([...PYTHON_COMMAND_CANDIDATES]);
  });

  it('caches the resolved interpreter per capability', () => {
    const run = vi.fn((command: string) => command === 'python' ? missing('python') : probe('/usr/local/bin/python3')) as unknown as Run;
    const requireRuntime = createStructuredPythonRuntime(run, () => undefined);
    expect(requireRuntime('formats').executable).toBe('/usr/local/bin/python3');
    expect(requireRuntime('formats').executable).toBe('/usr/local/bin/python3');
    expect(callsOf(run)).toEqual(['python', 'python3']);
  });

  it('never silently falls back when ZXBENCH_PYTHON is explicitly configured', () => {
    const run = vi.fn(() => missing('/opt/broken/python')) as unknown as Run;
    const requireRuntime = createStructuredPythonRuntime(run, () => '/opt/broken/python');
    expect(() => requireRuntime('formats')).toThrow(/STRUCTURED_PYTHON_UNAVAILABLE/);
    expect(callsOf(run)).toEqual(['/opt/broken/python']);
  });

  it('rejects a probe that does not attest to an absolute python3 interpreter', () => {
    const run = vi.fn(() => probe('python')) as unknown as Run;
    const requireRuntime = createStructuredPythonRuntime(run, () => '/opt/python');
    expect(() => requireRuntime('formats')).toThrow(/STRUCTURED_PYTHON_PROBE_INVALID/);
  });

  it('recognises the interpreter placeholders used by frozen grader commands', () => {
    for (const value of ['python', 'python3', 'python3.11', 'Python3', ' python ']) expect(isPythonCommand(value), value).toBe(true);
    for (const value of ['node', 'python-config', '/usr/bin/python3', 'py']) expect(isPythonCommand(value), value).toBe(false);
  });
});
