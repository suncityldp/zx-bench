import { afterEach, expect, it, vi } from 'vitest';
import type { ModelResponse } from '@zxbench/types';
import { callModel, type CallModelOptions } from '../model/caller.js';
import { isHardGenerationTimeout } from '../model/generationDiagnostics.js';
import { runGoQuestion } from './goRequest.js';
import { runGoSix60 } from './goSix60.js';

vi.mock('../model/caller.js', () => ({ callModel: vi.fn() }));

const options = {
  config: { name: 'fixture', baseUrl: 'https://example.invalid/v1' },
  params: {},
  userPrompt: 'test',
} as CallModelOptions;
const answer: ModelResponse = {
  content: '{"move":"A1"}', finishReason: 'stop', latencyMs: 70,
  usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
};
const question = { axis: 'goal', arms: [
  { name: 'first', prompt: 'first' }, { name: 'second', prompt: 'second' },
] } as Parameters<typeof runGoSix60>[1];

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('gives the second subposition only the rest of the original deadline', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.mocked(callModel)
    .mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 70));
      return answer;
    })
    .mockImplementationOnce(({ signal }) => new Promise((_resolve, reject) =>
      signal!.addEventListener('abort', () => reject(signal!.reason), { once: true })));

  const outcome = runGoSix60(options, question, 100).catch(error => error);
  await vi.advanceTimersByTimeAsync(70);
  expect(vi.mocked(callModel).mock.calls.map(([call]) => call.httpTimeoutMs)).toEqual([100, 30]);
  expect(vi.mocked(callModel).mock.calls[1][0].constraints?.hardTimeLimitMs).toBe(100);
  await vi.advanceTimersByTimeAsync(30);
  const error = await outcome;
  expect(isHardGenerationTimeout(error)).toBe(true);
  expect(error.partialResponse.content).toBe(answer.content);
});

it('aborts feedback work when the question deadline expires and starts no follow-up', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  vi.mocked(callModel).mockResolvedValue(answer);
  const outcome = runGoQuestion(options, 100, async (ask, signal) => {
    await ask([{ role: 'user', content: 'first' }]);
    await new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    return ask([{ role: 'user', content: 'follow-up' }]);
  }).catch(error => error);
  await vi.advanceTimersByTimeAsync(100);
  expect(isHardGenerationTimeout(await outcome)).toBe(true);
  expect(callModel).toHaveBeenCalledOnce();
});

it('keeps cancellation by the enclosing run distinct from the Go deadline', async () => {
  const controller = new AbortController();
  const reason = new DOMException('Evaluation cancelled', 'AbortError');
  const outcome = runGoQuestion({ ...options, signal: controller.signal }, 100, async (_ask, signal) =>
    new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
  controller.abort(reason);
  await expect(outcome).rejects.toBe(reason);
});
