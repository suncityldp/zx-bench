import { afterEach, describe, expect, it, vi } from 'vitest';
import { callModel, type CallModelOptions } from '../model/caller.js';
import { decodeNativeCalls, nativeToolName, worldToolDefinitions, nativeToolCatalog, nativeTextProtocolError } from './toolProtocol.js';

const tool = {name:'fs.read',kind:'read' as const,path:'files/{path}',requiredArgs:{path:'string' as const}};
const definition = worldToolDefinitions([tool]);
const options: CallModelOptions = {config:{id:'x',name:'x',provider:'openai',baseUrl:'http://unused',defaultParams:{}},
  params:{outputLimitPolicy:'explicit-cap',maxTokens:50},userPrompt:'',messages:[{role:'user',content:'read'}],tools:definition,traceDirectory:false};
const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
afterEach(()=>vi.unstubAllGlobals());

describe('structured native tool transport',()=>{
  it('publishes exact API names and distinguishes unknown text calls without converting them',()=>{
    const name=nativeToolName(tool.name);
    expect(nativeToolCatalog(definition)).toContain(`API函数 ${name}`);
    expect(nativeToolCatalog(definition)).toContain('"required":["path"]');
    expect(nativeTextProtocolError(`<tool_call><function=${name}><parameter=path>x</parameter></function></tool_call>`,definition)).toBe('NATIVE_TOOL_CALL_REQUIRED');
    expect(nativeTextProtocolError(`<tool_call><function=${name.replace('zx_','zxc_')}></function></tool_call>`,definition)).toBe('TEXT_TOOL_NOT_ALLOWED');
    expect(nativeTextProtocolError('CALL fs.read {"path":"x"}',definition)).toBe('TEXT_TOOL_NOT_ALLOWED');
    expect(nativeTextProtocolError('<tool_call>{"name":"computer_use","arguments":{}}</tool_call>',definition)).toBe('TEXT_TOOL_NOT_ALLOWED');
  });
  it('marks a malformed streamed argument fragment invalid even if another fragment is valid',async()=>{
    const raw=event({choices:[{delta:{tool_calls:[{index:0,id:'a',type:'function',function:{name:nativeToolName('fs.read'),arguments:'{"path":"x"}'}}]}}]})
      +event({choices:[{delta:{tool_calls:[{index:0,function:{arguments:{unexpected:true}}}]},finish_reason:'tool_calls'}]})+'data: [DONE]\n\n';
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(raw)));
    expect((await callModel({...options,stream:true})).toolCallError).toBe('INVALID_TOOL_FRAGMENT_ARGUMENTS');
  });
  it.each([true,false])('keeps calls out of content and sends real tool schemas (stream=%s)',async(streaming)=>{
    const call={id:'call_1',type:'function' as const,function:{name:nativeToolName(tool.name),arguments:'{"path":"x"}'}};
    const raw=streaming ? new Response(event({choices:[{delta:{tool_calls:[{index:0,id:'call_1',type:'function',function:{name:call.function.name,arguments:'{"path":'}}]}}]})
      +event({choices:[{delta:{tool_calls:[{index:0,function:{arguments:'"x"}'}}]},finish_reason:'tool_calls'}]})
      +event({choices:[],usage:{prompt_tokens:20,completion_tokens:7}})+'data: [DONE]\n\n')
      : Response.json({choices:[{message:{content:null,tool_calls:[call]},finish_reason:'tool_calls'}],usage:{prompt_tokens:20,completion_tokens:7}});
    const fetch=vi.fn().mockResolvedValue(raw);vi.stubGlobal('fetch',fetch);
    const response=await callModel({...options,stream:streaming});
    expect(response.content).toBe('');expect(response.toolCalls).toEqual([call]);expect(response.usage.outputTokens).toBe(7);
    const body=JSON.parse(fetch.mock.calls[0][1].body);expect(body.tools).toEqual(definition);
    expect(body.parallel_tool_calls).toBe(false);expect(decodeNativeCalls(response.toolCalls!,[tool])[0]).toMatchObject({tool:'fs.read',args:{path:'x'}});
  });
  it('preserves assistant/tool message IDs and blocks extras from replacing the frozen request',async()=>{
    const messages=[{role:'assistant' as const,content:null,tool_calls:[{id:'a',type:'function' as const,function:{name:nativeToolName('fs.read'),arguments:'{"path":"x"}'}}]},
      {role:'tool' as const,tool_call_id:'a',content:'{"ok":true,"result":"hello"}'}];
    const fetch=vi.fn().mockResolvedValue(Response.json({choices:[{message:{content:'done'},finish_reason:'stop'}],usage:{completion_tokens:1}}));vi.stubGlobal('fetch',fetch);
    await callModel({...options,messages,params:{outputLimitPolicy:'explicit-cap',maxTokens:50,extra:{messages:[],max_tokens:999,tools:[],model:'other'}}});
    const body=JSON.parse(fetch.mock.calls[0][1].body);expect(body.messages).toEqual(messages);expect(body.model).toBe('x');expect(body.max_tokens).toBe(50);expect(body.tools).toEqual(definition);
  });
  it('rejects unknown tools, invalid JSON, extra/wrong arguments and duplicate IDs before execution',()=>{
    const call={id:'a',type:'function' as const,function:{name:nativeToolName('fs.read'),arguments:'{"path":"x"}'}};
    for(const invalid of [ {...call,function:{...call.function,name:'computer_use'}},
      {...call,function:{...call.function,arguments:'{'}}, {...call,function:{...call.function,arguments:'{"path":7}'}},
      {...call,function:{...call.function,arguments:'{"path":"x","extra":1}'}}]) expect(()=>decodeNativeCalls([invalid],[tool])).toThrow();
    expect(()=>decodeNativeCalls([call,call],[tool])).toThrow('INVALID_NATIVE_TOOL_CALL');
    expect(nativeToolName('fs.read')).not.toBe(nativeToolName('fs_read'));
  });
});
