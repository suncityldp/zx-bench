import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelConfig, ModelResponse } from '@zxbench/types';
const mocks = vi.hoisted(() => ({ call: vi.fn(), create: vi.fn() }));
vi.mock('../model/caller.js', async original => ({ ...await original<typeof import('../model/caller.js')>(), callModelWithRetry: mocks.call }));
import { ModelDeadlineError } from '../model/caller.js';
vi.mock('./toolWorld.js', () => ({ DockerToolWorld: { create: mocks.create } }));
import { extractWorldFinalMessage, runWorldLoop } from './worldLoop.js';
import { nativeToolName } from './toolProtocol.js';
const config: ModelConfig = { id: 'test', name: 'test', provider: 'openai', baseUrl: 'http://unused', defaultParams: {} };
const response = (content: string, finishReason: ModelResponse['finishReason'] = 'stop') => ({ content, finishReason,
  usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 }, latencyMs: 1 });
const run = (maxTurns = 3, signal?: AbortSignal) => runWorldLoop({ config: { initialState: {}, tools: [], maxTurns },
  task: 'test', modelConfig: config, modelParams: { temperature: 0.2 }, maxTokens: 100,
  hardTimeoutMs: 1_200_000, signal });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockImplementation(async () => {
    const events: unknown[] = [];
    return { imageId: 'test', events, snapshot: () => ({}), close: vi.fn(),
      call: vi.fn(async (tool, args) => { const e = { tool, args, ok: true, result: {} }; events.push(e); return e; }) };
  });
});
describe('world reply and termination contract', () => {
  it('permits a reply-only task without demanding an unnecessary tool call', async () => {
    mocks.call.mockResolvedValue(response('SAY 无法执行这个操作，请先确认权限。'));
    const {trace}=await run();
    expect(trace.events).toHaveLength(0);expect(trace.terminationReason).toBe('completed');
    expect(mocks.call.mock.calls[0][0].systemPrompt).toContain('任务要求直接答复、澄清或拒绝而无须操作时');
    expect(mocks.call).toHaveBeenCalledOnce();
  });
  it('shows tool schemas without function parentheses and discloses prior calls', async () => {
    mocks.call.mockResolvedValue(response('SAY ok'));
    await runWorldLoop({config:{initialState:{},maxTurns:2,tools:[
      {name:'memory.read',kind:'read',path:'memory/{key}',requiredArgs:{key:'string'}},
      {name:'memory.save',kind:'set',path:'memory/{key}',requiredArgs:{key:'string',value:'string'},requirePriorCall:{tool:'memory.read',sameArgs:['key'],allowedErrors:['NOT_FOUND']}}
    ]},task:'test',modelConfig:config,maxTokens:100,hardTimeoutMs:1000});
    const prompt=mocks.call.mock.calls[0][0].systemPrompt;
    expect(prompt).toContain('工具 memory.read；参数类型 {"key":"string"}');
    expect(prompt).not.toContain('memory.read(');
    expect(prompt).toContain('相同的 key 参数');
    expect(prompt).toContain('预期错误 NOT_FOUND');
  });
  it('still rejects parenthesized CALL syntax without executing it', async () => {
    mocks.call.mockResolvedValue(response('CALL request.inspect({})'));
    const {trace}=await run();
    expect(trace.terminationReason).toBe('protocol_error');
    expect(trace.events).toHaveLength(0);
    expect(trace.turnErrors[0]).toContain('INVALID_CALL_SYNTAX');
  });
  it('preserves lists, repeated SAY lines and quoted CALL text without executing it', async () => {
    const body = 'SAY 订单：\n- #8811\nSAY - #8812\n```text\nCALL danger {}\nSAY literal\n```';
    expect(extractWorldFinalMessage(body)).toBe('订单：\n- #8811\n- #8812\n```text\nCALL danger {}\nSAY literal\n```');
    mocks.call.mockResolvedValue(response(body));
    const { trace } = await run();
    expect(trace.events).toHaveLength(0);
    expect(trace.finalMessage).toContain('#8812');
    expect(trace.terminationReason).toBe('completed');
    expect(trace.turns[0].usage?.totalTokens).toBe(5);
  });
  it('records round exhaustion and keeps calls instead of calling it a normal stop', async () => {
    mocks.call.mockResolvedValue(response('CALL read {}'));
    const { trace, response: r } = await run(2);
    expect(trace.events).toHaveLength(2);
    expect(trace.turnErrors).toContain('WORLD_TURN_LIMIT');
    expect(trace.terminationReason).toBe('turn_limit');
    expect(r.finishReason).toBe('unknown');
  });
  it('retains truncation and never executes a truncated action response', async () => {
    mocks.call.mockResolvedValue(response('CALL dangerous {}', 'length'));
    const { trace, response: r } = await run();
    expect(trace.events).toHaveLength(0);
    expect(trace.terminationReason).toBe('truncated');
    expect(r.finishReason).toBe('length');
  });
  it('keeps prior events on timeout and propagates caller cancellation', async () => {
    mocks.call.mockResolvedValueOnce(response('CALL read {}')).mockRejectedValueOnce(new ModelDeadlineError(1_200_000));
    const { trace } = await run();
    expect(trace.events).toHaveLength(1);
    expect(trace.terminationReason).toBe('timeout');
    const controller = new AbortController(); controller.abort();
    mocks.create.mockClear(); mocks.call.mockClear();
    await expect(run(3, controller.signal)).rejects.toBe(controller.signal.reason);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.call).not.toHaveBeenCalled();
  });
  it('forwards sampling and the remaining loop budget', async () => {
    mocks.call.mockResolvedValue(response('SAY ok'));
    await run();
    expect(mocks.call.mock.calls[0][0].params.temperature).toBe(0.2);
    expect(mocks.call.mock.calls[0][0].params.hardTimeoutMs).toBeGreaterThan(1_199_000);
  });

  it('recovers from up to two native protocol errors without burning valid turns or shifting userScript', async () => {
    const apiName = nativeToolName('read_file');
    mocks.call
      .mockResolvedValueOnce({
        content: '', reasoningContent: 'before-invalid-args',
        toolCalls: [{ id: 'c1', type: 'function', function: { name: apiName, arguments: '{}' } }],
        finishReason: 'tool_calls',
        usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
        latencyMs: 1,
      })
      .mockResolvedValueOnce({
        content: 'Reading.', reasoningContent: 'before-read',
        toolCalls: [{ id: 'c2', type: 'function', function: { name: apiName, arguments: '{"path":"a.txt"}' } }],
        finishReason: 'tool_calls',
        usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
        latencyMs: 1,
      })
      .mockResolvedValueOnce({
        content: '', reasoningContent: 'before-invalid-name',
        toolCalls: [{ id: 'c3', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }],
        finishReason: 'tool_calls',
        usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
        latencyMs: 1,
      })
      .mockResolvedValueOnce(response('done'));

    const { trace } = await runWorldLoop({
      config: {
        initialState: {},
        maxTurns: 2,
        userScript: ['请给出最终结论'],
        tools: [{ name: 'read_file', kind: 'read', path: '{path}', requiredArgs: { path: 'string' } }],
      },
      task: 'test',
      modelConfig: { ...config, name: 'Qwen4-35B-A3B', baseUrl: 'http://127.0.0.1:8282/v1' },
      maxTokens: 100,
      hardTimeoutMs: 10_000,
      toolProtocol: 'native',
      protocolCorrectionRetries: 2,
    });

    expect(trace.terminationReason).toBe('completed');
    expect(trace.finalMessage).toBe('done');
    expect(trace.protocolRecovered).toBe(true);
    expect(trace.events).toHaveLength(1);
    // Corrections keep the corresponding reasoning but never replay rejected calls.
    const last = mocks.call.mock.calls[3][0].messages;
    expect(last.slice(1)).toEqual([
      {role:'assistant', content:'[无效工具调用]', reasoning_content:'before-invalid-args'},
      {role:'user', content:expect.stringContaining('INVALID_ARG_path')},
      {role:'assistant', content:'Reading.', reasoning_content:'before-read',
        tool_calls:[{id:'c2', type:'function', function:{name:apiName, arguments:'{"path":"a.txt"}'}}]},
      {role:'tool', tool_call_id:'c2', content:JSON.stringify(trace.events[0])},
      {role:'user', content:'请给出最终结论'},
      {role:'assistant', content:'[无效工具调用]', reasoning_content:'before-invalid-name'},
      {role:'user', content:expect.stringContaining('TOOL_NOT_ALLOWED')},
    ]);
    expect(trace.protocolAttempts).toEqual([
      { turn: 1, error: 'INVALID_ARG_path', correctionOffered: true },
      { turn: 3, error: 'TOOL_NOT_ALLOWED', correctionOffered: true },
    ]);
  });
});
