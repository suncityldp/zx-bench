import { afterEach, expect, it, vi } from 'vitest';
import { callModel, type CallModelOptions } from './caller.js';
afterEach(()=>vi.unstubAllGlobals());
const base={config:{name:'test',provider:'openai',baseUrl:'http://unused/v1'},params:{},userPrompt:'task'} as CallModelOptions;
it.each([false, true])('uses the OpenAI completion budget for Sol, stream=%s', async stream => {
 const d = { choices: [{ message: { content: 'OK' }, delta: { content: 'OK' }, finish_reason: 'stop' }] };
 const fetch = vi.fn().mockImplementation(async () => stream
  ? new Response('data: ' + JSON.stringify(d) + '\n\ndata: [DONE]\n\n')
  : Response.json(d));
 vi.stubGlobal('fetch', fetch);
 const config = { ...base.config, name: 'gpt-6.1-sol', baseUrl: 'https://api.openai.com/v1' };
 for (const params of [{ maxTokens: 16, outputLimitPolicy: 'explicit-cap' as const }, { maxTokens: 16, outputLimitPolicy: 'explicit-cap' as const, extra: { max_completion_tokens: 32 } }, { maxTokens: 16, outputLimitPolicy: 'provider-context' as const }]) {
  await callModel({ ...base, config, params, stream });
  const body = JSON.parse(fetch.mock.calls.at(-1)![1].body);
  expect(body).not.toHaveProperty('max_tokens');
  if (params.outputLimitPolicy === 'provider-context') expect(body).not.toHaveProperty('max_completion_tokens');
  else expect(body.max_completion_tokens).toBe(16);
 }
 await callModel({ ...base, config: { ...config, baseUrl: 'http://localhost:8080/v1' }, params: { maxTokens: 16, outputLimitPolicy: 'explicit-cap' as const }, stream });
 const localBody = JSON.parse(fetch.mock.calls.at(-1)![1].body);
 expect(localBody.max_tokens).toBe(16);
 expect(localBody).not.toHaveProperty('max_completion_tokens');
});
it.each([false,true])('omits all fixed output caps even in frozen tool calls, stream=%s',async stream=>{
 const d={choices:[{message:{content:'answer'},delta:{content:'answer'},finish_reason:'stop'}]};
 const fetch=vi.fn().mockResolvedValue(stream?new Response('data: '+JSON.stringify(d)+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}}):Response.json(d));vi.stubGlobal('fetch',fetch);
 await callModel({...base,stream,messages:[{role:'user',content:'task'}],tools:[],params:{maxTokens:131072,outputLimitPolicy:'provider-context',extra:{max_tokens:12,max_completion_tokens:13,n_predict:14}}});
 const body=JSON.parse(fetch.mock.calls[0][1].body);for(const k of ['max_tokens','max_completion_tokens','n_predict'])expect(body).not.toHaveProperty(k);
 expect(body.messages).toEqual([{role:'user',content:'task'}]);
});
it('provider-managed reasoning preserves reasoning and final answer beyond character estimate',async()=>{
 const events=[{choices:[{delta:{reasoning_content:'calculation '.repeat(60)}}]},{choices:[{delta:{content:'42'},finish_reason:'stop'}]}];
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(events.map(d=>'data: '+JSON.stringify(d)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})));
 const result=await callModel({...base,stream:true,params:{reasoningBudgetManagedByProvider:true},constraints:{maxReasoningTokens:10}});
 expect(result.content).toBe('42');expect(result.reasoningContent).toBe('calculation '.repeat(60));expect(result.finishReason).toBe('stop');
});
