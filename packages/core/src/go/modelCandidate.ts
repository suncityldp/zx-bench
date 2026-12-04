import type { ModelConfig,ModelParams } from '@zxbench/types';
import { callModel } from '../model/caller.js';
import { goEvidenceHash } from './katagoProtocol.js';
import { GoDatasetError } from './state.js';
import type { GoCandidateSource } from './experiment.js';
/** Exactly one API request per action; credentials stay outside identity and saved evidence. */
export function createGoModelCandidate(config:ModelConfig,options:{maxCalls:number;maxOutputTokens:number;timeoutMs:number;contextWindowTokens?:number;
  responseFormat?:{type:'json_schema';json_schema:{name:string;strict:true;schema:Record<string,unknown>}}}):GoCandidateSource {
  if(!Number.isSafeInteger(options.maxCalls)||options.maxCalls<1||options.maxCalls>128||!Number.isSafeInteger(options.maxOutputTokens)
    ||options.maxOutputTokens<1||options.maxOutputTokens>100000||options.timeoutMs<1000||options.timeoutMs>600000)throw new GoDatasetError('MODEL_ADAPTER_BUDGET','MODEL_ADAPTER_BUDGET');
  if(options.contextWindowTokens!==undefined&&(!Number.isSafeInteger(options.contextWindowTokens)||options.contextWindowTokens<4096))throw new GoDatasetError('MODEL_ADAPTER_CONTEXT','MODEL_ADAPTER_CONTEXT');
  let calls=0;const defaults=config.defaultParams??{},extra=Object.fromEntries(Object.entries(defaults.extra??{})
    .filter(([key])=>['enable_thinking','thinking','reasoning_effort','seed','presence_penalty','frequency_penalty','stop'].includes(key)));
  // Explicit condition only: never inherit a decoding schema from model defaults.
  // Snapshot it so caller mutation cannot change a request after identity is frozen.
  options=structuredClone(options);
  if(options.responseFormat)extra.response_format=options.responseFormat;
  const parameters:ModelParams={temperature:defaults.temperature??0,topP:defaults.topP,extra,maxTokens:options.maxOutputTokens,
    timeout:options.timeoutMs,hardTimeoutMs:options.timeoutMs,retryCount:0};
  const publicIdentity={version:'go-model-adapter-v4',abortClassification:'external-deadline-vs-cancel-v1',
    ...(options.contextWindowTokens===undefined?{}:{contextInputEstimate:'utf8-bytes-plus-4096-reserve-v1'}),streamAboveTokens:8192,retryUnsupportedStreamOptions:false,id:config.id,name:config.name,provider:config.provider,baseUrl:config.baseUrl,parameters,options};
  return {identity:{kind:'model_adapter',modelId:config.name,sourceHash:goEvidenceHash(publicIdentity),
    ...(options.contextWindowTokens===undefined?{}:{contextProtection:{windowTokens:options.contextWindowTokens,reserveTokens:4096 as const,inputEstimate:'utf8-bytes-v1' as const}})},request:async input=>{
    if(input.signal.aborted){const code=input.signal.reason?.name==='TimeoutError'?'GO_MODEL_DEADLINE_EXCEEDED':'GO_MODEL_CANCELLED';throw Object.assign(Error(code),{code});}
    if(calls>=options.maxCalls)throw new GoDatasetError('MODEL_ADAPTER_CALL_LIMIT','MODEL_ADAPTER_CALL_LIMIT');
    if(input.maxOutputTokens>options.maxOutputTokens)throw new GoDatasetError('MODEL_ADAPTER_TOKEN_LIMIT','MODEL_ADAPTER_TOKEN_LIMIT');
    // Conservative estimate for byte-based tokenizers; this is not an exact tokenizer count.
    // The reserve covers chat framing and uncertainty. No prior conversation is submitted.
    const available=options.contextWindowTokens===undefined?input.maxOutputTokens:options.contextWindowTokens-Buffer.byteLength(input.prompt,'utf8')-4096;
    const maxTokens=Math.min(input.maxOutputTokens,available);
    if(maxTokens<1)throw Object.assign(Error('GO_MODEL_CONTEXT_EXHAUSTED'),{code:'GO_MODEL_CONTEXT_EXHAUSTED'});
    calls++;
    try{
      const response=await callModel({config,params:{...parameters,maxTokens},userPrompt:input.prompt,signal:input.signal,
        stream:maxTokens>8192,retryUnsupportedStreamOptions:false});
      if(maxTokens<input.maxOutputTokens&&response.finishReason==='length')throw Object.assign(Error('GO_MODEL_CONTEXT_OUTPUT_LIMIT'),{code:'GO_MODEL_CONTEXT_OUTPUT_LIMIT'});
      return {content:response.content,finishReason:response.finishReason??'unknown',usage:response.usage,latencyMs:response.latencyMs};
    }catch(error){
      if((error as {code?:string})?.code==='GO_MODEL_CONTEXT_OUTPUT_LIMIT')throw error;
      const status=/Model API error (\d{3})/.exec(error instanceof Error?error.message:'')?.[1];
      const timeout=/Model call timed out/.test(error instanceof Error?error.message:''),
        code=input.signal.aborted?(input.signal.reason?.name==='TimeoutError'?'GO_MODEL_DEADLINE_EXCEEDED':'GO_MODEL_CANCELLED'):
          status?`GO_MODEL_HTTP_${status}`:timeout?'GO_MODEL_CALL_TIMEOUT':'GO_MODEL_REQUEST_FAILED';
      throw Object.assign(Error(code),{code});
    }
  }};
}
