import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelChatMessage, ModelConfig, ModelResponse, RunManifest, Scenario } from '@zxbench/types';
import { compareRunContracts, freezeInteractionHashes, frozenToolParams } from '../contracts/comparison.js';
import { nativeAssistantMessage, nativeLoopModel, resolveNativeToolHistory } from '../execution/toolProtocol.js';
import { buildMessages, buildOpenAIResponsesPayload, callModel, callModelWithRetry } from './caller.js';
import { requestWireEvidence } from './requestEvidence.js';

const keep = 'keep_prior_assistant_reasoning';
const omit = 'omit_prior_assistant_reasoning';
const config: ModelConfig = { id: 'test', name: 'arbitrary-local-alias', provider: 'openai',
  baseUrl: 'http://127.0.0.1:8080/v1', defaultParams: {} };
const remote = { ...config, baseUrl: 'https://api.example.org/v1' };
const deepseek = { ...config, baseUrl: 'https://api.deepseek.com/v1' };
const options = { config, params: {}, userPrompt: 'current', traceDirectory: false as const };
const response = { content: '', reasoningContent: '  测试\n',
  toolCalls: [{ id: 'c1', type: 'function', function: { name: 't', arguments: '{}' } }] } as ModelResponse;
const assistant = nativeAssistantMessage(response, config);
const transcript: ModelChatMessage[] = [{role:'user',content:'ask'}, assistant, {role:'tool',tool_call_id:'c1',content:'ok'}];
const json = (message: object) => Response.json({choices:[{message,finish_reason:'stop'}]});
const stream = (delta: object) => new Response('data: ' + JSON.stringify({choices:[{delta,finish_reason:'stop'}]}) +
  '\n\ndata: [DONE]\n\n', {headers:{'content-type':'text/event-stream'}});
afterEach(() => vi.unstubAllGlobals());

describe('same-task native tool history', () => {
  it.each(['http://127.0.0.1:999/v1', 'http://localhost/v1', 'https://[::1]/v1', deepseek.baseUrl])('supports %s', baseUrl => {
    expect(resolveNativeToolHistory({...config,baseUrl})).toBe(keep);
    expect(assistant).toEqual({role:'assistant', content:null, tool_calls:response.toolCalls, reasoning_content:'  测试\n'});
    expect(assistant.tool_calls).not.toBe(response.toolCalls);
  });
  it.each([remote.baseUrl,'http://api.deepseek.com/v1','https://127.0.0.1.example.org','https://api.deepseek.com.example.org',''])('keeps strict APIs unchanged at %s', baseUrl => {
    expect(resolveNativeToolHistory({...config,baseUrl})).toBe(omit);
    expect(nativeAssistantMessage(response, {...config,baseUrl})).not.toHaveProperty('reasoning_content');
  });
  it('validates explicit policy, endpoint compatibility and run overrides', () => {
    expect(resolveNativeToolHistory(remote,{toolHistoryPolicy:keep})).toBe(keep);
    const optedOut = nativeLoopModel(config, {toolHistoryPolicy:omit});
    expect(nativeAssistantMessage(response, optedOut)).not.toHaveProperty('reasoning_content');
    expect(nativeAssistantMessage(response, config).reasoning_content).toBe(response.reasoningContent);
    expect(resolveNativeToolHistory({...config,defaultParams:{toolHistoryPolicy:omit}},{})).toBe(omit);
    expect(resolveNativeToolHistory(config,{extra:{apiProtocol:'responses'}})).toBe(omit);
    expect(() => resolveNativeToolHistory(config,{toolHistoryPolicy:keep,extra:{apiProtocol:'responses'}})).toThrow(/CHAT_COMPLETIONS/);
    expect(() => resolveNativeToolHistory(config,{toolHistoryPolicy:'unknown' as never})).toThrow(/INVALID_TOOL/);
    expect(() => resolveNativeToolHistory(config,{extra:{toolHistoryPolicy:omit}})).toThrow(/TOP_LEVEL/);
  });
  it('does not invent empty reasoning or recover it from public text', () => {
    for (const reasoningContent of [undefined, '', ' \n']) {
      const turn = nativeAssistantMessage({...response,reasoningContent,content:'<think>literal</think>'},config);
      expect(turn).not.toHaveProperty('reasoning_content');
      expect(turn.content).toBe('<think>literal</think>');
    }
    expect(() => nativeAssistantMessage({...response,reasoningContent:undefined,
      generationDiagnostics:[{observedNonWhitespaceChars:{reasoning:1}} as never]},config)).toThrow(/REASONING_MISSING/);
  });
  it('validates the wire position on every streaming attempt and records counts without the text', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('stream_options unsupported',{status:400}))
      .mockResolvedValueOnce(stream({content:'ok'}));
    vi.stubGlobal('fetch', fetch);
    const answer = await callModel({...options,stream:true,messages:transcript,params:{toolHistoryPolicy:keep,
      extra:{chat_template_kwargs:{preserve_thinking:true}}}});
    const requests = answer.generationDiagnostics?.at(-1)?.requests;
    expect(requests).toHaveLength(2);
    for (const [i,request] of requests!.entries()) {
      const body = JSON.parse(fetch.mock.calls[i][1].body);
      expect(body.messages).toEqual(transcript);
      for (const k of ['toolHistoryPolicy','max_tokens','max_completion_tokens','n_predict','reasoning_budget_tokens']) expect(body).not.toHaveProperty(k);
      expect(request.assistantHistory).toEqual({assistantTurns:1,toolCallTurns:1,nonemptyReasoningTurns:1,
        reasoningBytes:Buffer.byteLength(response.reasoningContent!)});
      expect(request.requestControlObservations).toContainEqual(expect.objectContaining({path:'/chat_template_kwargs/preserve_thinking'}));
      expect(JSON.stringify(request)).not.toContain('测试');
    }
  });
  it('stops serialization losses before dispatch and before retries', async () => {
    const fetch=vi.fn();
    vi.stubGlobal('fetch', fetch);
    const modified = {...assistant,toJSON:()=>({role:'assistant',content:null})};
    await expect(callModelWithRetry({...options,messages:[modified]})).rejects.toThrow(/CHAT_HISTORY_REASONING/);
    expect(fetch).not.toHaveBeenCalled();
    expect(() => requestWireEvidence('{"messages":[]}',{},undefined,1,transcript)).toThrow(/HISTORY_LENGTH/);
  });
  it.each([true,false])('uses only provider text and preserves a valid reasoning alias, stream=%s', async streaming => {
    const data={content:'ok',reasoning_content:{bad:true},reasoning:'alias text'};
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(streaming ? stream(data) : json(data)));
    const answer=await callModel({...options,stream:streaming});
    expect(answer.reasoningContent).toBe('alias text');
  });
});

describe('history contract across questions and runs', () => {
  const scenario = {id:'s',promptTemplate:'p',requirements:{executionWorld:{}}} as unknown as Scenario;
  const exam = {...scenario,category:'ultra_progressive_exam',requirements:{partNumber:2}} as unknown as Scenario;
  function manifestFor(model:ModelConfig, item=scenario) {
    return {models:[{parameters:{}}],benchmarkPack:{scenarios:[item]},config:{parallelism:1},scorers:{version:'a'},
      ...freezeInteractionHashes([item],'native',1,false,'preserve',model)} as RunManifest;
  }
  it('freezes the resolved policy only for native loops and distinguishes new conditions', () => {
    const a=manifestFor(config),b=manifestFor(remote);
    expect(a.nativeToolHistory).toBe(keep);
    expect(b.nativeToolHistory).toBe(omit);
    expect(compareRunContracts(a,b).differences).toContain('nativeToolHistory');
    expect(manifestFor(config,exam)).not.toHaveProperty('nativeToolHistory');
    expect(frozenToolParams(exam,'native',config,a)).toEqual({});
    expect(frozenToolParams(scenario,'call-say',config,a)).toEqual({});
  });
  it('avoids silently mixing old and new policies during retries', () => {
    const old=manifestFor(config);
    delete old.nativeToolHistory;
    expect(frozenToolParams(scenario,'native',config,old)).toEqual({toolHistoryPolicy:omit});
    expect(frozenToolParams(scenario,'native',deepseek,old)).toEqual({toolHistoryPolicy:keep});
    expect(frozenToolParams(scenario,'native',config,manifestFor(config))).toEqual({toolHistoryPolicy:keep});
    expect(() => frozenToolParams(scenario,'native',config,{...old,nativeToolHistory:'auto' as never})).toThrow(/FROZEN/);
  });
  it('projects only the authorized exam text through both API formats, including P1', async () => {
    const prior = [{role:'assistant' as const,content:'public',reasoning_content:'private',tool_calls:response.toolCalls}];
    const params = {extra:{messages:transcript,previous_response_id:'unrelated'}};
    const fetch = vi.fn().mockImplementation(async()=>json({content:'ok'}));
    vi.stubGlobal('fetch',fetch);
    for (const priorMessages of [[],prior]) {
      const answer=await callModel({...options,params,priorMessages});
      const wire = JSON.parse(fetch.mock.calls.at(-1)![1].body);
      const expected = [...priorMessages.map(({role,content})=>({role,content})),{role:'user',content:'current'}];
      expect(wire.messages).toEqual(expected);
      expect(wire).not.toHaveProperty('previous_response_id');
      expect(answer.generationDiagnostics?.at(-1)?.requests?.[0].assistantHistory?.nonemptyReasoningTurns).toBe(0);
      const payload=buildOpenAIResponsesPayload({...options,params,priorMessages},wire.messages);
      expect(payload.input).toEqual(expected);
      expect(payload).not.toHaveProperty('previous_response_id');
    }
    expect(() => buildMessages(config,{},undefined,'q',undefined,prior,transcript)).toThrow(/AMBIGUOUS/);
    expect(() => buildMessages(config,{},undefined,'q',undefined,[{role:'tool',content:'x'} as never])).toThrow(/INVALID_PROGRESSIVE/);
  });
});
