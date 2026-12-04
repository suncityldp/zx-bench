// Exact selected cloud profile: interactive agent transport, not a scheduled batch runner.
import assert from 'node:assert/strict';
export const endpoint='https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions';
export function qwen38Request(messages,tools){
 assert(Array.isArray(messages)&&messages.length>0);
 const body={model:'qwen3.8-flash',messages:structuredClone(messages),enable_thinking:true,
  thinking_budget:98000,preserve_thinking:true,stream:true,stream_options:{include_usage:true}};
 if(tools?.length){body.tools=structuredClone(tools);body.tool_choice='auto';}
 assert(!('reasoning_effort' in body));
 for(const k of ['max_tokens','max_completion_tokens','n_predict'])assert(!(k in body));
 return body;
}
export function qwen38Assistant(message){
 assert(message&&typeof message==='object');
 const result={role:'assistant',content:message.content??null};
 if(message.tool_calls?.length)result.tool_calls=structuredClone(message.tool_calls);
 if(typeof message.reasoning_content==='string')result.reasoning_content=message.reasoning_content;
 return result;
}
export function decodeQwen38EventStream(raw){
 const message={role:'assistant',content:'',reasoning_content:''},calls=new Map(),models=new Set();
 let usage=null,finishReason=null;
 for(const line of raw.split(/\r?\n/)){
  if(!line.startsWith('data:'))continue;
  const data=line.slice(5).trim();if(!data||data==='[DONE]')continue;
  const chunk=JSON.parse(data);if(chunk.error)throw Error('Provider returned an error event');
  if(chunk.model)models.add(chunk.model);if(chunk.usage)usage=chunk.usage;
  for(const choice of chunk.choices??[]){
   if(choice.finish_reason!==null&&choice.finish_reason!==undefined)finishReason=choice.finish_reason;
   const delta=choice.delta??{};
   if(typeof delta.content==='string')message.content+=delta.content;
   if(typeof delta.reasoning_content==='string')message.reasoning_content+=delta.reasoning_content;
   for(const item of delta.tool_calls??[]){
    const index=item.index??0,current=calls.get(index)??{id:'',type:'function',function:{name:'',arguments:''}};
    if(item.id)current.id+=item.id;if(item.type)current.type=item.type;
    if(item.function?.name)current.function.name+=item.function.name;
    if(item.function?.arguments)current.function.arguments+=item.function.arguments;
    calls.set(index,current);
   }
  }
 }
 if(calls.size)message.tool_calls=[...calls.entries()].sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
 return {message,usage,finishReason,returnedModels:[...models]};
}
