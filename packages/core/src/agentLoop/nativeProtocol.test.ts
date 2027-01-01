import {beforeEach,it,expect,vi} from 'vitest';
import type {ModelConfig,ModelResponse} from '@zxbench/types';
import {runAgentLoop} from './loop.js';
import {nativeToolName} from '../execution/toolProtocol.js';
import {callModelWithRetry} from '../model/caller.js';
import type {RetailState} from './retailRuntime.js';
vi.mock('../model/caller.js',()=>({callModelWithRetry:vi.fn()}));
const initial:RetailState={now:'2026-10-07T00:00:00Z',users:[{id:'u',name:'User',email:'u@example.test'}],products:[],
 orders:[{id:'o',userId:'u',items:[],total:10,status:'pending',placedAt:'2026-10-06T00:00:00Z',address:'A'}],
 refunds:[],exchanges:[],messages:[],escalations:[],addressChanges:[],cancellations:[]};
const response=(content:string,tool?:string,args:unknown={}):ModelResponse=>({content,finishReason:tool?'tool_calls':'stop',latencyMs:1,
 usage:{inputTokens:3,outputTokens:5,totalTokens:8,source:'provider'},...(tool?{toolCalls:[{id:'call-1',type:'function',function:{name:nativeToolName(tool),arguments:JSON.stringify(args)}}]}:{})});
const local:ModelConfig={id:'local',name:'Qwen4-35B-A3B',provider:'openai',baseUrl:'http://127.0.0.1:8282/v1',defaultParams:{}};
const options=()=>({config:{state:structuredClone(initial),maxTurns:3,userScript:[]},task:'取消未发货订单 o',modelConfig:local,
 maxTokens:100,hardTimeoutMs:5000,toolProtocol:'native' as const,protocolCorrectionRetries:1});
beforeEach(()=>vi.resetAllMocks());
it('replays local reasoning beside the original action and returns its real result by call ID',async()=>{
 const action={...response('', 'cancel_order',{orderId:'o'}),reasoningContent:'agent-marker'};
 vi.mocked(callModelWithRetry).mockResolvedValueOnce(action).mockResolvedValueOnce(response('订单已取消。'));
 const result=await runAgentLoop(options());
 expect(result.trace.state.orders[0].status).toBe('cancelled');expect(initial.orders[0].status).toBe('pending');
 expect(result.trace.events).toHaveLength(1);expect(result.trace.finalMessage).toBe('订单已取消。');
 const second=vi.mocked(callModelWithRetry).mock.calls[1][0];
 expect(second.messages?.slice(-2)).toEqual([
  {role:'assistant',content:null,reasoning_content:'agent-marker',tool_calls:action.toolCalls},
  {role:'tool',tool_call_id:'call-1',content:expect.stringContaining('cancelled')},
 ]);
 expect(result.response.usage?.outputTokens).toBe(10);expect(result.trace.firstPassProtocolValid).toBe(true);
 expect(vi.mocked(callModelWithRetry).mock.calls[0][0].systemPrompt).toContain(`API函数 ${nativeToolName('cancel_order')}`);
});
it('rejects a fabricated text call, offers one correction within the turn limit and counts it',async()=>{
 const invalid={...response('<tool_call>{"name":"cancel_order"}</tool_call>'),reasoningContent:'agent-correction'};
 vi.mocked(callModelWithRetry).mockResolvedValueOnce(invalid)
  .mockResolvedValueOnce(response('', 'cancel_order',{orderId:'o'})).mockResolvedValueOnce(response('已取消。'));
 const result=await runAgentLoop(options());
 expect(result.trace.events).toHaveLength(1);expect(result.trace.protocolAttempts).toHaveLength(1);
 expect(result.trace.firstPassProtocolValid).toBe(false);expect(result.trace.protocolRecovered).toBe(true);
 expect(result.trace.turnsUsed).toBe(3);expect(result.response.usage?.outputTokens).toBe(15);
 expect(vi.mocked(callModelWithRetry).mock.calls[1][0].messages?.at(-2)).toEqual({role:'assistant',content:invalid.content,reasoning_content:'agent-correction'});
 expect(vi.mocked(callModelWithRetry).mock.calls[1][0].messages?.at(-1)?.content).toContain(`API函数 ${nativeToolName('cancel_order')}`);
});
it('never executes invalid extra arguments or a truncated native action',async()=>{
 for(const candidate of [response('', 'cancel_order',{orderId:'o',force:true}),{...response('', 'cancel_order',{orderId:'o'}),finishReason:'length' as const}]){
  vi.mocked(callModelWithRetry).mockResolvedValue(candidate);
  const result=await runAgentLoop({...options(),config:{...options().config,maxTurns:1}});
  expect(result.trace.state.orders[0].status).toBe('pending');expect(result.trace.events).toHaveLength(0);
 }
});
