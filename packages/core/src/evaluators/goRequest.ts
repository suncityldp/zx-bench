import type { ModelChatMessage } from '@zxbench/types';
import { callModel, type CallModelOptions } from '../model/caller.js';

export function goRequest(options:CallModelOptions,messages:ModelChatMessage[],limit:number) {
  const host=new URL(options.config.baseUrl).hostname;
  const tokenPlan=['token-plan.maas.qianwenaiapi.com','token-plan.cn-beijing.maas.aliyuncs.com'].includes(host);
  const qwen=tokenPlan && options.config.name==='qwen3.8-flash';
  const deepseek=tokenPlan && options.config.name==='deepseek-v4.1-flash';
  const extra={...options.params.extra,...(qwen?{enable_thinking:true,preserve_thinking:true,thinking_budget:200000}:deepseek?{thinking:{type:'enabled'},reasoning_effort:'max'}:{})};
  return callModel({...options,systemPrompt:undefined,userPrompt:options.userPrompt,messages,exactNativeMessages:true,
      httpTimeoutMs:limit,retryUnsupportedStreamOptions:false,params:{...options.params,extra,
        ...(qwen||deepseek?{reasoningBudgetManagedByProvider:true}:{}),
        ...(deepseek&&options.params.outputLimitPolicy!=='explicit-cap'?{outputLimitPolicy:'explicit-cap' as const,maxTokens:393216}:{}),
        retryCount:0,hardTimeoutMs:limit},
      constraints:{...options.constraints,hardTimeLimitMs:limit}});
}
