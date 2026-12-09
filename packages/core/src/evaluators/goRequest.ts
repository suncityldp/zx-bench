import type { ModelChatMessage, ModelResponse } from '@zxbench/types';
import { callModel, type CallModelOptions } from '../model/caller.js';
import { combineGenerationResponses, isHardGenerationTimeout, type GenerationError } from '../model/generationDiagnostics.js';

export function goRequest(options:CallModelOptions,messages:ModelChatMessage[],limit:number) {
  const host=new URL(options.config.baseUrl).hostname;
  const tokenPlan=['token-plan.maas.qianwenaiapi.com','token-plan.cn-beijing.maas.aliyuncs.com'].includes(host);
  const qwen=tokenPlan && options.config.name==='qwen3.8-flash';
  const deepseek=tokenPlan && options.config.name==='deepseek-v4.1-flash';
  const budget = options.constraints?.maxReasoningTokens;
  const extra = { ...options.params.extra, ...(qwen ? {
    enable_thinking: true,
    preserve_thinking: true,
    ...(budget == null ? {} : { thinking_budget: budget }),
  } : deepseek ? { thinking: { type: 'enabled' }, reasoning_effort: 'max' } : {}) };
  return callModel({...options,systemPrompt:undefined,userPrompt:options.userPrompt,messages,exactNativeMessages:true,
      httpTimeoutMs:limit,retryUnsupportedStreamOptions:false,params:{...options.params,extra,
        ...(qwen||deepseek?{reasoningBudgetManagedByProvider:true}:{}),
        retryCount:0,hardTimeoutMs:limit},
      constraints:{...options.constraints,hardTimeLimitMs:options.constraints?.hardTimeLimitMs??limit}});
}

export async function runGoQuestion<T>(
  options: CallModelOptions,
  limit: number,
  run: (ask: (messages: ModelChatMessage[]) => Promise<ModelResponse>, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const started = performance.now();
  const timeout: GenerationError = Object.assign(new Error(`Go question timed out after ${limit}ms`), {
    stopSource: 'hard_timeout' as const,
  });
  const deadline = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal;
  const timer = setTimeout(() => deadline.abort(timeout), limit);
  const requestOptions = { ...options, signal,
    constraints: { ...options.constraints, hardTimeLimitMs: options.constraints?.hardTimeLimitMs ?? limit } };
  const responses: ModelResponse[] = [];
  const checkDeadline = () => {
    signal.throwIfAborted();
    const remaining = Math.ceil(limit - (performance.now() - started));
    if (remaining <= 0) throw timeout;
    return remaining;
  };
  try {
    const result = await run(async messages => {
      const response = await goRequest(requestOptions, messages, checkDeadline());
      responses.push(response);
      return response;
    }, signal);
    checkDeadline();
    return result;
  } catch (error) {
    if (options.signal?.aborted || (!deadline.signal.aborted && !isHardGenerationTimeout(error))) throw error;
    const partial = (error as GenerationError).partialResponse;
    if (partial) responses.push(partial);
    if (responses.length) timeout.partialResponse = combineGenerationResponses(responses);
    throw timeout;
  } finally {
    clearTimeout(timer);
  }
}
