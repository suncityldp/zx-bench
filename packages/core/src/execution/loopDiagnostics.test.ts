import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelConfig } from '@zxbench/types';
import type { RetailState } from '../agentLoop/retailRuntime.js';
import { GenerationRecorder } from '../model/generationDiagnostics.js';
const mocks = vi.hoisted(() => ({ call: vi.fn(), exec: vi.fn(), close: vi.fn() }));
vi.mock('../model/caller.js', () => ({ callModelWithRetry: mocks.call }));
vi.mock('./sessionRunner.js', () => ({ DockerSession: { create: vi.fn(async () => ({ exec: mocks.exec, close: mocks.close, imageId: 'fixture' })) } }));
import { runShellLoop, type ShellTrace } from './shellLoop.js';
import { runAgentLoop } from '../agentLoop/loop.js';
const model = { name: 'fixture', provider: 'openai', baseUrl: 'http://unused', defaultParams: {} } as ModelConfig;
const state: RetailState = { now: '2026-10-06', users: [], products: [], orders: [], refunds: [], exchanges: [],
  messages: [], escalations: [], addressChanges: [], cancellations: [] };
beforeEach(() => { vi.clearAllMocks(); });
function timeout(content: string) {
  const recorder = new GenerationRecorder('fixture', { traceDirectory: false });
  recorder.observe('answer', content); recorder.observe('reasoning', 'continue considering the same issue. '.repeat(30));
  recorder.updateUsage({ inputTokens: 10, outputTokens: 50, totalTokens: 60, source: 'provider' });
  return Object.assign(Error('Model call timed out'), { partialResponse: recorder.finish(recorder.partial(), 'hard_timeout') });
}
describe('interrupted multi-turn generation evidence', () => {
  it('retains shell partial output and usage, never executes its command or accepts its ANSWER', async () => {
    mocks.call.mockRejectedValue(timeout('SHELL dangerous\nANSWER: incomplete'));
    const result = await runShellLoop({ config: { files: [], answer: 'test', maxTurns: 2 }, task: 'test', modelConfig: model,
      maxTokens: 98192, hardTimeoutMs: 1200000 });
    const trace = result.shellLoop as ShellTrace;
    expect(trace.terminationReason).toBe('timeout'); expect(trace.turns[0].interrupted).toBe(true);
    expect(mocks.exec).not.toHaveBeenCalled(); expect(mocks.close).toHaveBeenCalledOnce();
    expect(result.content).toBe(''); expect(result.usage.totalTokens).toBe(60);
    expect(result.generationDiagnostics?.[0].repetitions[0].channel).toBe('reasoning');
  });
  it('retains agent partial output and usage without mutating tool state', async () => {
    mocks.call.mockRejectedValue(timeout('CALL refund_order {"orderId":"one"}\nSAY incomplete'));
    const { response, trace } = await runAgentLoop({ config: { state, maxTurns: 2 }, task: 'test', modelConfig: model,
      maxTokens: 98192, hardTimeoutMs: 1200000 });
    expect(trace.turns[0].interrupted).toBe(true); expect(trace.turns[0].calls).toHaveLength(0);
    expect(trace.state.refunds).toEqual([]); expect(response.content).toBe('');
    expect(response.usage.totalTokens).toBe(60); expect(response.generationDiagnostics?.[0].stopSource).toBe('hard_timeout');
  });
  it('propagates caller cancellation out of an agent loop instead of grading an interrupted attempt', async () => {
    const controller = new AbortController(); controller.abort(Error('cancelled'));
    mocks.call.mockRejectedValue(Error('cancelled'));
    await expect(runAgentLoop({ config: { state, maxTurns: 2 }, task: 'test', modelConfig: model, signal: controller.signal,
      maxTokens: 98192, hardTimeoutMs: 1200000 })).rejects.toThrow('cancelled');
  });
});
