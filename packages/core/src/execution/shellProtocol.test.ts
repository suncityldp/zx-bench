import {beforeEach,describe,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({call:vi.fn(),create:vi.fn(),exec:vi.fn(),close:vi.fn()}));
vi.mock('../model/caller.js',()=>({callModelWithRetry:mocks.call}));
vi.mock('./sessionRunner.js',()=>({DockerSession:{create:mocks.create}}));
import {runShellLoop} from './shellLoop.js';
import {nativeToolName} from './toolProtocol.js';
const response=(content:string,toolCalls?:any[])=>({content,toolCalls,finishReason:toolCalls?'tool_calls':'stop',usage:{inputTokens:2,outputTokens:3,totalTokens:5},latencyMs:1});
const opts={config:{files:[],answer:'42',maxTurns:3},task:'inspect',modelConfig:{id:'x',name:'x',provider:'openai',baseUrl:'http://unused',defaultParams:{}},maxTokens:100,hardTimeoutMs:10000,toolProtocol:'native' as const,protocolCorrectionRetries:1};
beforeEach(()=>{vi.clearAllMocks();mocks.create.mockResolvedValue({imageId:'test',exec:mocks.exec,close:mocks.close});mocks.exec.mockResolvedValue({stdout:'42',stderr:'',exitCode:0,timedOut:false,outputLimitExceeded:false});});
describe('native terminal protocol',()=>{
 it('executes only structured calls and returns tool IDs with real output',async()=>{
  const toolCalls=[{id:'a',type:'function',function:{name:nativeToolName('terminal'),arguments:'{"command":"cat answer"}'}}];
  mocks.call.mockResolvedValueOnce(response('',toolCalls)).mockResolvedValueOnce(response('ANSWER: 42'));
  const result=await runShellLoop(opts);expect(result.content).toBe('42');expect(mocks.exec).toHaveBeenCalledWith('cat answer',expect.objectContaining({limitMs:10000}));
  expect(mocks.call.mock.calls[1][0].messages.at(-1)).toMatchObject({role:'tool',tool_call_id:'a'});expect(mocks.close).toHaveBeenCalledOnce();
  expect(mocks.call.mock.calls[0][0].systemPrompt).toContain(`API函数 ${nativeToolName('terminal')}`);
 });
 it('rejects XML twice without execution or expanding the correction budget',async()=>{
  mocks.call.mockResolvedValue(response('<tool_call>cat answer</tool_call>'));
  const result=await runShellLoop(opts);expect(mocks.call).toHaveBeenCalledTimes(2);expect(mocks.exec).not.toHaveBeenCalled();
  expect(result.shellLoop).toMatchObject({terminationReason:'protocol_error',firstPassProtocolValid:false,protocolRecovered:false});expect(result.usage.totalTokens).toBe(10);
  expect(mocks.call.mock.calls[1][0].messages.at(-1).content).toContain(`API函数 ${nativeToolName('terminal')}`);
 });
});
