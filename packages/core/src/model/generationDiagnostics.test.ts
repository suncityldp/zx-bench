import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callModel, callModelWithRetry, type CallModelOptions } from './caller.js';
import { findRepeatedSuffix, GenerationRecorder, type GenerationError } from './generationDiagnostics.js';

const options = { config: { name: 'fixture', provider: 'openai', baseUrl: 'http://unused/v1' },
  params: { hardTimeoutMs: 1000 }, userPrompt: 'private prompt must not be journalled', stream: true,
  traceDirectory: false } as CallModelOptions;
const event = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const encode = (text: string) => new TextEncoder().encode(text);
const temporary: string[] = [];
function mockOpenStream(text: string) {
  const fetch = vi.fn((_url, init) => Promise.resolve(new Response(new ReadableStream({
    start(c) { c.enqueue(encode(text)); init.signal.addEventListener('abort', () => c.error(init.signal.reason)); },
  }), { headers: { 'x-request-id': 'provider-request' } })));
  vi.stubGlobal('fetch', fetch); return fetch;
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true }); });

describe('generation evidence and repetition diagnostics', () => {
  it('detects substantial exact repetition in either channel without confusing normal lists or separators', () => {
    const repeated = 'Let us reconsider the same equation once more. '.repeat(30);
    for (const channel of ['reasoning', 'answer'] as const) {
      const found = findRepeatedSuffix(repeated, channel)!;
      expect(found.channel).toBe(channel); expect(found.repetitions).toBeGreaterThanOrEqual(6);
      expect(found.endChar).toBe(repeated.length); expect(found.sample.length).toBeLessThanOrEqual(160);
    }
    expect(findRepeatedSuffix(Array.from({ length: 100 }, (_, n) => `Step ${n}: x = ${n + 1}; y = ${n * 4}\n`).join(''), 'reasoning')).toBeUndefined();
    expect(findRepeatedSuffix('-'.repeat(10_000), 'answer')).toBeUndefined();
    expect(findRepeatedSuffix('Hello world. '.repeat(3), 'answer')).toBeUndefined();
  });
  it('keeps the same terminal repetition evidence across arbitrary stream chunk boundaries and isolates observer failures', () => {
    const text = 'Recheck this calculation; the result remains uncertain. '.repeat(25);
    const records = [1, 37, text.length].map(size => {
      const recorder = new GenerationRecorder('fixture', { traceDirectory: false, onGenerationDiagnostic: () => { throw Error('UI down'); } });
      for (let i = 0; i < text.length; i += size) recorder.observe('reasoning', text.slice(i, i + size));
      return recorder.finish(recorder.partial(), 'provider').generationDiagnostics![0];
    });
    for (const record of records) {
      expect(record.repetitions).toHaveLength(1); expect(record.repetitions[0].endChar).toBe(text.length);
      expect(record.repetitions[0].periodChars).toBe(56); expect(record.observerError).toContain('UI down');
    }
  });
  it('retains partial reasoning, answer, provider usage and durable replay evidence on hard timeout', async () => {
    vi.useFakeTimers();
    const directory = mkdtempSync(join(tmpdir(), 'zxb-generation-')); temporary.push(directory);
    const reasoning = 'This argument repeats with no further progress. '.repeat(30);
    mockOpenStream(event({ id: 'provider-response', choices: [{ delta: { reasoning_content: reasoning, content: 'partial answer' } }] })
      + event({ choices: [], usage: { prompt_tokens: 21, completion_tokens: 701, total_tokens: 722 } }));
    const pending = callModel({ ...options, traceDirectory: directory, traceContext: { runId: 'run', scenarioId: 'math' } }).catch(e => e as GenerationError);
    await vi.advanceTimersByTimeAsync(1001);
    const error = await pending as GenerationError;
    const partial = error.partialResponse!;
    expect(partial.content).toBe('partial answer'); expect(partial.reasoningContent).toBe(reasoning);
    expect(partial.usage.totalTokens).toBe(722); expect(partial.finishReason).toBe('unknown');
    const d = partial.generationDiagnostics![0];
    expect(d.stopSource).toBe('hard_timeout'); expect(d.usageStatus).toBe('provider_partial');
    expect(d.providerRequestId).toBe('provider-request'); expect(d.providerResponseId).toBe('provider-response');
    expect(d.repetitions[0].channel).toBe('reasoning'); expect(d.scenarioId).toBe('math');
    const journal = readFileSync(d.traceFile!, 'utf8');
    expect(journal).not.toContain(options.userPrompt);
    const events = journal.trim().split('\n').map(line => JSON.parse(line));
    expect(events.at(-1).diagnostic.stopSource).toBe('hard_timeout');
    expect(events.flatMap(e => e.deltas ?? []).filter(e => e.channel === 'reasoning').map(e => e.text).join('')).toBe(reasoning);
  });
  it('marks missing usage as estimated and never calls that a provider token count', async () => {
    vi.useFakeTimers(); mockOpenStream(event({ choices: [{ delta: { reasoning_content: 'thinking'.repeat(100) } }] }));
    const pending = callModel(options).catch(e => e as GenerationError);
    await vi.advanceTimersByTimeAsync(1001);
    const error = await pending as GenerationError;
    expect(error.partialResponse!.usage.source).toBe('estimated');
    expect(error.partialResponse!.generationDiagnostics![0].usageStatus).toBe('estimated');
  });
  it('keeps unknown pre-text usage distinct from a measured zero', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))));
    const pending = callModel(options).catch(e => e as GenerationError); await vi.advanceTimersByTimeAsync(1001);
    const d = (await pending as GenerationError).partialResponse!.generationDiagnostics![0];
    expect(d.phase).toBe('awaiting_headers'); expect(d.usageStatus).toBe('unknown'); expect(d.repetitions).toEqual([]);
  });
  it('preserves an explicit provider zero instead of replacing it with a character estimate', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(event({ choices: [{ delta: { content: 'cached answer' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 0, completion_tokens: 0 } }) + 'data: [DONE]\n\n')));
    const result = await callModel(options);
    expect(result.usage.totalTokens).toBe(0); expect(result.usage.source).toBe('provider');
    expect(result.generationDiagnostics![0].inputUsageStatus).toBe('provider');
    expect(result.generationDiagnostics![0].outputUsageStatus).toBe('provider');
  });
  it('distinguishes idle streams and caller cancellation, with no idle retry', async () => {
    vi.useFakeTimers(); const fetch = mockOpenStream(event({ choices: [{ delta: { reasoning_content: 'still thinking' } }] }));
    const pending = callModelWithRetry({ ...options, params: { hardTimeoutMs: 600000 } }).catch(e => e as GenerationError);
    await vi.advanceTimersByTimeAsync(180001);
    expect((await pending as GenerationError).partialResponse!.generationDiagnostics![0].stopSource).toBe('stream_idle');
    expect(fetch).toHaveBeenCalledTimes(1);
    const controller = new AbortController();
    const cancelled = callModel({ ...options, signal: controller.signal }).catch(e => e as GenerationError);
    await vi.advanceTimersByTimeAsync(1); controller.abort(Error('user stop'));
    expect((await cancelled as GenerationError).partialResponse!.generationDiagnostics![0].stopSource).toBe('caller_cancel');
  });
  it('does not let a hung stream cancellation hide an idle failure indefinitely', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(c) { c.enqueue(encode(event({ choices: [{ delta: { content: 'paid partial output' } }] }))); },
      cancel() { return new Promise(() => {}); },
    }))));
    const pending = callModel({ ...options, params: { hardTimeoutMs: 600000 } }).catch(e => e as GenerationError);
    await vi.advanceTimersByTimeAsync(181001);
    const diagnostic = (await pending as GenerationError).partialResponse!.generationDiagnostics![0];
    expect(diagnostic.stopSource).toBe('stream_idle'); expect(diagnostic.streamCancelPending).toBe(true);
    expect(diagnostic.observedChars.answer).toBe(19);
  });
  it('warns but does not stop, lower the requested budget, or alter successful answers', async () => {
    const answer = 'Here is the same final statement without progress. '.repeat(20);
    const notify = vi.fn();
    const fetch = vi.fn().mockResolvedValue(new Response(new ReadableStream({ start(c) {
      c.enqueue(encode(event({ choices: [{ delta: { content: answer }, finish_reason: 'stop' }] })
        + event({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 300, total_tokens: 320 } }) + 'data: [DONE]\n\n')); c.close();
    } }))); vi.stubGlobal('fetch', fetch);
    const result = await callModel({ ...options, params: { maxTokens: 98192, outputLimitPolicy: 'explicit-cap' }, onGenerationDiagnostic: notify });
    expect(result.content).toBe(answer); expect(result.finishReason).toBe('stop'); expect(result.usage.outputTokens).toBe(300);
    expect(result.generationDiagnostics![0].repetitions[0].channel).toBe('answer');
    expect(result.generationDiagnostics![0].usageStatus).toBe('provider_final'); expect(notify).toHaveBeenCalled();
    expect(JSON.parse(fetch.mock.calls[0][1].body).max_tokens).toBe(98192);
  });
  it('accounts for failed stream attempts even when the existing retry policy succeeds later', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockImplementationOnce(() => Promise.resolve(new Response(new ReadableStream({
      start(c) { c.enqueue(encode(event({ choices: [{ delta: { reasoning_content: 'paid tokens' } }] })
        + event({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 20 } }))); },
      pull(c) { c.error(Error('connection reset')); },
    }))))
      .mockResolvedValueOnce(new Response(event({ choices: [{ delta: { content: 'final' }, finish_reason: 'stop' }], usage: { prompt_tokens: 11, completion_tokens: 21 } }) + 'data: [DONE]\n\n'));
    vi.stubGlobal('fetch', fetch);
    const pending = callModelWithRetry({...options,params:{hardTimeoutMs:5000}}); await vi.advanceTimersByTimeAsync(1001); const result = await pending;
    expect(result.generationDiagnostics).toHaveLength(2); expect(result.usage.totalTokens).toBe(62);
    expect(result.content).toBe('final'); expect(result.generationDiagnostics![0].stopSource).toBe('request_error');
  });
});
