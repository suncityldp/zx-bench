import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildConstraintInstructions, callModel, callModelWithRetry, type CallModelOptions } from './caller.js';

const options = { config: { name: 'test', provider: 'openai', baseUrl: 'http://unused/v1' }, params: {}, userPrompt: 'test', stream: true } as CallModelOptions;
const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
function stream(text: string, close = true, cancel = vi.fn()) {
  return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); if (close) c.close(); }, cancel }), { headers: { 'content-type': 'text/event-stream' } });
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('request cancellation and idle recovery', () => {
  it.each([true,false])('makes no request for an already cancelled signal (stream=%s)', async stream => {
    const controller=new AbortController(),reason=new Error('fixture cancellation');controller.abort(reason);
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    await expect(callModel({...options,stream,signal:controller.signal})).rejects.toBe(reason);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('removes controller listeners after a successful request', async () => {
    const controller=new AbortController(),add=vi.spyOn(controller.signal,'addEventListener'),remove=vi.spyOn(controller.signal,'removeEventListener');
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(stream(event({choices:[{delta:{content:'ok'},finish_reason:'stop'}]})+'data: [DONE]\n\n')));
    expect((await callModel({...options,signal:controller.signal})).content).toBe('ok');
    const listener=add.mock.calls.find(([event])=>event==='abort')?.[1];
    expect(remove).toHaveBeenCalledWith('abort',listener);
  });
  it('bounds stream cancellation even when the underlying callback never resolves', async () => {
    vi.useFakeTimers();
    const cancel=vi.fn(()=>new Promise<void>(()=>{}));
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(stream(event({choices:[{delta:{content:'ok'},finish_reason:'stop'}]})+'data: [DONE]\n\n',false,cancel)));
    const pending=callModel(options);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pending).content).toBe('ok');expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('enforces the hard deadline while reading a mock stream that ignores fetch abort', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(stream('',false)));
    const result=callModel({...options,params:{hardTimeoutMs:50}}).catch(error=>error);
    await vi.advanceTimersByTimeAsync(50);
    expect((await result).message).toContain('timed out after 50ms');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('does not reissue an idle generation request', async () => {
    vi.useFakeTimers();
    const fetch=vi.fn().mockImplementation(async()=>stream('',false));vi.stubGlobal('fetch',fetch);
    const result=callModelWithRetry({...options,params:{hardTimeoutMs:600000}},3).catch(error=>error);
    await vi.advanceTimersByTimeAsync(180000);
    expect((await result).message).toContain('Model stream idle');expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('charges a transient request failure and its backoff against the same deadline', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => {
      setTimeout(() => reject(new Error('temporary fixture failure')), 590_000);
    })).mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetch);
    const pending = callModelWithRetry(options, 1).catch(error => error);
    await vi.advanceTimersByTimeAsync(599_999);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][1].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
    expect((await pending).message).toContain('timed out after 9000ms');
  });

  it('removes completed backoff listeners before the next attempt', async () => {
    vi.useFakeTimers();
    const controller=new AbortController(),add=vi.spyOn(controller.signal,'addEventListener'),remove=vi.spyOn(controller.signal,'removeEventListener');
    vi.stubGlobal('fetch',vi.fn().mockRejectedValueOnce(new Error('temporary fixture failure'))
      .mockResolvedValueOnce(stream('data: [DONE]\n\n')));
    const result=callModelWithRetry({...options,signal:controller.signal},1);
    await vi.advanceTimersByTimeAsync(1000);await result;
    for(const [event,listener] of add.mock.calls)if(event==='abort')expect(remove).toHaveBeenCalledWith('abort',listener);
  });
});

describe('OpenAI-compatible usage and reasoning streams', () => {
  it.each(['', '{"answer":1}'])('rejects a provider error after HTTP 200 even after content %s', async content => {
    const data = event({ choices: [{ delta: { reasoning_content: 'working', content }, finish_reason: null }] })
      + event({ error: { code: 'internal_server_error', message: 'Inference engine abort' } });
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(stream(data)));
    await expect(callModel(options)).rejects.toThrow('Model stream error: internal_server_error');
  });

  it('tolerates an invalid JSON event before a valid completion', async () => {
    const data = 'data: {bad}\n\n' + event({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] });
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(stream(data)));
    expect((await callModel(options)).content).toBe('ok');
  });

  it('uses the required Kimi judge temperature while leaving provider-context output uncapped', async () => {
    const fetchMock = vi.fn().mockResolvedValue(stream(event({ choices: [
      { delta: { content: 'valid' }, finish_reason: 'stop' },
    ] }) + 'data: [DONE]\n\n'));
    vi.stubGlobal('fetch', fetchMock);
    await callModel({
      ...options, config: { ...options.config, name: 'kimi-k3.1-pro' },
      params: { temperature: 0, outputLimitPolicy: 'provider-context', maxTokens: 49_152, extra: { temperature: 0 } },
    });
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request.temperature).toBe(1);
    expect(request).not.toHaveProperty('max_tokens');
    expect(request).not.toHaveProperty('max_completion_tokens');
    expect(request).not.toHaveProperty('n_predict');
  });
  it('honors the explicit 1,200-second limit over a 600-second model default', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    })));
    let settled = false;
    const pending = callModel({ ...options, params: { timeout: 600000 }, constraints: { hardTimeLimitMs: 1200000 } })
      .then(() => { settled = true; return ''; }, error => { settled = true; return error.message; });
    await vi.advanceTimersByTimeAsync(600000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(600000);
    expect(await pending).toContain('1200000ms');
  });
  // 2026-09-16：题级预算（requirements.hardSeconds）必须封顶运行级硬止损。
  // 实测 09-15 run 中题面写「时限360秒」的题被跑到 1200 秒才中断，6 题白烧 7200 秒后判 0。
  it('caps the run-level hard limit by the question budget', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    })));
    let settled = false;
    const pending = callModel({ ...options, params: { hardTimeoutMs: 360000 }, constraints: { hardTimeLimitMs: 1200000 } })
      .then(() => { settled = true; return ''; }, error => { settled = true; return error.message; });
    await vi.advanceTimersByTimeAsync(360000);
    expect(settled).toBe(true);
    expect(await pending).toContain('360000ms');
  });

  it('raises the question budget above the model default instead of being capped by it', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    })));
    let settled = false;
    const pending = callModel({ ...options, params: { timeout: 600000, hardTimeoutMs: 1200000 } })
      .then(() => { settled = true; return ''; }, error => { settled = true; return error.message; });
    await vi.advanceTimersByTimeAsync(600000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(600000);
    expect(await pending).toContain('1200000ms');
  });

  it('does not retry a request cancelled by its owning evaluation', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);
    const pending = callModelWithRetry({ ...options, signal: controller.signal }, 3);
    controller.abort(new DOMException('Evaluation cancelled', 'AbortError'));
    await expect(pending).rejects.toThrow('Evaluation cancelled');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('stops at the protocol DONE marker even if the proxy leaves the connection open', async () => {
    const cancel = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream(event({ choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n', false, cancel)));
    expect((await callModel(options)).content).toBe('done');
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('reads choices:[] usage and does not count reasoning twice', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream(
      event({ choices: [{ delta: { reasoning_content: 'thinking' } }] }) +
      event({ choices: [{ delta: { content: 'answer' }, finish_reason: 'stop' }] }) +
      event({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 20 } } }) + 'data: [DONE]\n\n')));
    const r = await callModel(options);
    expect(r.usage).toEqual({ inputTokens: 100, outputTokens: 30, totalTokens: 130, reasoningTokens: 20, source: 'provider' });
    expect(r.content).toBe('answer');
    expect(r.reasoningContent).toBe('thinking');
  });
  it('handles timings-only usage and an unterminated final SSE line', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream(event({ choices: [], timings: { prompt_n: 10, cache_n: 90, predicted_n: 20 } }) + event({ choices: [{ delta: { content: 'tail' }, finish_reason: 'stop' }] }).trimEnd())));
    const r = await callModel(options);
    expect(r.content).toBe('tail');
    expect(r.finishReason).toBe('stop');
    expect(r.usage.totalTokens).toBe(120);
  });
  it('estimates both generated channels when provider omits usage', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(stream(event({ choices: [{ delta: { reasoning: 'a'.repeat(90), content: 'a'.repeat(30) }, finish_reason: 'stop' }] }))));
    expect((await callModel(options)).usage).toMatchObject({ outputTokens: 40, source: 'estimated' });
  });
  it.each([true, false])('does not promote reasoning into a final answer (stream=%s)', async (streaming) => {
    const choice = { delta: { reasoning: 'only thinking' }, message: { reasoning: 'only thinking' }, finish_reason: 'length' };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streaming ? stream(event({ choices: [choice] })) : Response.json({ choices: [choice] })));
    const r = await callModel({ ...options, stream: streaming });
    expect(r.content).toBe('');
    expect(r.reasoningContent).toBe('only thinking');
  });
  it('keeps the reasoning budget on stream_options fallback and cancels generation', async () => {
    const cancel = vi.fn();
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('unsupported stream_options', { status: 400 })).mockResolvedValueOnce(stream(event({ choices: [{ delta: { reasoning_content: 'a'.repeat(100) } }] }), false, cancel));
    vi.stubGlobal('fetch', fetchMock);
    const r = await callModel({ ...options, constraints: { maxReasoningTokens: 10 } });
    expect(r.finishReason).toBe('length');
    expect(cancel).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).stream_options).toBeUndefined();
  });

  it.each([true, false])('strips trailing gateway XML tag residue from tool_calls function.name (stream=%s)', async (streaming) => {
    const toolCall = { id: 'call_1', type: 'function', function: { name: 'zx_submit_release_6dcf6cd4873b</arg_value>', arguments: '{"release":"OK"}' } };
    const payload = streaming
      ? stream(event({ choices: [{ delta: { tool_calls: [{ index: 0, ...toolCall }] }, finish_reason: 'tool_calls' }] }) + 'data: [DONE]\n\n')
      : Response.json({ choices: [{ message: { content: null, tool_calls: [toolCall] }, finish_reason: 'tool_calls' }] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(payload));
    const r = await callModel({ ...options, stream: streaming });
    expect(r.toolCalls).toHaveLength(1);
    expect(r.toolCalls![0].function.name).toBe('zx_submit_release_6dcf6cd4873b');
    expect(r.toolCalls![0].function.arguments).toBe('{"release":"OK"}');
  });

  it('auto-clamps explicit max_tokens=256000 to provider [1, 131072] ceiling on 400 and caches it', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'Range of max_tokens should be [1, 131072]', type: 'invalid_request_error' } }), { status: 400 }))
      .mockResolvedValueOnce(stream(event({ choices: [{ delta: { content: 'ok1' }, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n'))
      .mockResolvedValueOnce(stream(event({ choices: [{ delta: { content: 'ok2' }, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n'));
    vi.stubGlobal('fetch', fetchMock);
    const req = {
      ...options,
      config: { ...options.config, name: 'glm-5.4', baseUrl: 'http://unused-256k-test/v1' },
      params: { outputLimitPolicy: 'explicit-cap' as const, maxTokens: 256000 },
    };
    const r1 = await callModel(req);
    expect(r1.content).toBe('ok1');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).max_tokens).toBe(256000);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).max_tokens).toBe(131072);
    const r2 = await callModel(req);
    expect(r2.content).toBe('ok2');
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).max_tokens).toBe(131072);
  });
});

describe('answer-first prompt policy', () => {
  it('does not force a rationale in automatic mode', () => {
    const text = buildConstraintInstructions({ answerFirst: true, visibleRationale: 'auto' });
    expect(text).toContain('仅当题目允许附加说明时');
    expect(text).toContain('第一个非空行使用 ANSWER:/答案: 标签');
    expect(text).not.toContain('再给出原因或推理过程');
  });

  it('protects strict outputs from labels and visible reasoning', () => {
    const text = buildConstraintInstructions({ answerFirst: true, visibleRationale: 'forbidden' });
    expect(text).toContain('不要输出原因、推理过程');
    expect(text).toContain('不要自行添加 ANSWER:/答案: 标签');
  });

  it('can still require a short rationale when explicitly requested', () => {
    const text = buildConstraintInstructions({ answerFirst: true, visibleRationale: 'required' });
    expect(text).toContain('再给出简短的原因或推理过程');
  });
});
