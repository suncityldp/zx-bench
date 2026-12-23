import {afterEach,expect,it,vi} from 'vitest';
import {callModel, type CallModelOptions} from './caller.js';
import {GenerationRecorder} from './generationDiagnostics.js';
import {QUOTA_RETRY_MS, rejectedBeforeGeneration} from './quota.js';

const options = {config:{name:'plan',provider:'openai',baseUrl:'https://test.invalid/v1'},params:{},
  traceContext:{role:'candidate'}, traceDirectory:false, userPrompt:'report',
  messages:[{role:'user',content:'report'},{role:'assistant',content:'work'},{role:'tool',content:'all observations',tool_call_id:'1'}],
  exactNativeMessages:true} as CallModelOptions;
const denied = () => new Response('insufficient_quota',{status:429});
const ok = () => new Response(JSON.stringify({choices:[{message:{content:'ok'},finish_reason:'stop'}],
  usage:{prompt_tokens:88,prompt_tokens_details:{cached_tokens:65},completion_tokens:12}}));
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

it('retries the identical denied request at 15-minute intervals without extra probes or paid fallbacks',async()=>{
  vi.useFakeTimers();
  const send=vi.fn().mockResolvedValueOnce(denied()).mockResolvedValueOnce(denied())
    .mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok());
  vi.stubGlobal('fetch',send);
  const onQuotaWait=vi.fn();
  const work=callModel({...options,onQuotaWait});
  await vi.advanceTimersByTimeAsync(1);
  const other=callModel(options);
  await vi.advanceTimersByTimeAsync(QUOTA_RETRY_MS-2);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(QUOTA_RETRY_MS);
  expect(send).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  const responses=await Promise.all([work,other]);
  expect(send).toHaveBeenCalledTimes(4);
  expect(onQuotaWait.mock.calls.reduce((sum,[ms])=>sum+ms,0)).toBe(1800000);
  expect(new Set(send.mock.calls.map(([url,init])=>JSON.stringify([url,init.body]))).size).toBe(1);
  expect(responses[0].usage).toMatchObject({inputTokens:88,cachedInputTokens:65,outputTokens:12,totalTokens:100});
});
it('does not override frozen requests, judges or cancellations',async()=>{
  vi.useFakeTimers();
  const send=vi.fn().mockImplementation(async()=>denied());vi.stubGlobal('fetch',send);
  await expect(callModel({...options,params:{retryCount:0}})).rejects.toThrow('429');
  await expect(callModel({...options,traceContext:{role:'judge'}})).rejects.toThrow('429');
  const controller=new AbortController();
  const pending=callModel({...options,signal:controller.signal});
  await vi.advanceTimersByTimeAsync(2);
  controller.abort();
  await expect(pending).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(QUOTA_RETRY_MS);
  expect(send).toHaveBeenCalledTimes(3);
  expect(rejectedBeforeGeneration(Error('Model API error 429'))).toBe(false);
});
it('keeps exact streamed tool snapshots and absolute repetition offsets past the scan window',()=>{
  const recorder=new GenerationRecorder('test',{traceDirectory:false});
  const call={id:'1',type:'function' as const,function:{name:'inspect',arguments:'a'.repeat(30000)}};
  recorder.observeTools([call]);
  call.function.arguments+='z';
  const text='abcdefgh'.repeat(4096);
  for(let i=0;i<text.length;i+=512) recorder.observe('answer',text.slice(i,i+512));
  expect(recorder.partial().toolCalls![0].function.arguments).toHaveLength(30000);
  expect(recorder.partial().content).toBe(text);
  expect(recorder.diagnostics.repetitions[0]).toMatchObject({startChar:0,endChar:text.length});
});
