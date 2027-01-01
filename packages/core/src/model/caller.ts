import { Agent, EnvHttpProxyAgent } from 'undici';
import { CANDIDATE_QUESTION_TIMEOUT_MS } from '@zxbench/types';
import { resolveCallTimeBudget, type QuotaWait } from './timeBudget.js';
import { finalizeRequestBody, requestPolicyImplementation } from './requestEvidence.js';
// ============================================================
// 模型调用模块 — OpenAI API 兼容
// 支持 reasoning_content 分离（DeepSeek-R1、QwQ 等）
// 支持流式调用获取精确 TTFT 和生成速度
// ============================================================

import type { ModelConfig, ModelParams, ModelResponse, TokenUsage, FinishReason, EvalConstraints, ModelChatMessage, ModelToolDefinition, ModelToolCall } from '@zxbench/types';
import { withCandidateQuota, rejectedBeforeGeneration } from './quota.js';
import { GenerationRecorder, combineGenerationResponses, type GenerationError, type GenerationTraceOptions } from './generationDiagnostics.js';

const candidateDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });
const proxyDispatcher = new EnvHttpProxyAgent({ headersTimeout: 0, bodyTimeout: 0 });

function transportDispatcher(url: string) {
  const host = new URL(url).hostname;
  return host === 'localhost' || host === '0.0.0.0' || host === '[::1]' || /^127\./.test(host)
    ? candidateDispatcher : proxyDispatcher;
}

export class ModelDeadlineError extends Error {
  readonly stopSource = 'hard_timeout';
  constructor(readonly timeoutMs: number) {
    super(`Model call timed out after ${timeoutMs}ms`);
  }
}

export interface CallModelOptions extends GenerationTraceOptions {
  /** Exclude verified provider cooldowns from enclosing tool-loop deadlines. */
  onQuotaWait?: (ms:number, receipt:QuotaWait) => void;
  /** Source-owned runners disable generic retries, but can accept a confirmed rejection. */
  retryRejectedQuota?: boolean;
  config: ModelConfig;
  params: ModelParams;
  systemPrompt?: string;
  userPrompt: string;
  /** Prior user/assistant turns for a progressive exam; final userPrompt follows them. */
  priorMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** Complete conversation after the system prompt, including actual tool results. */
  messages?: ModelChatMessage[];
  tools?: ModelToolDefinition[];
  /** Permit one response to contain multiple tool calls; the owning runner decides execution order. */
  parallelToolCalls?: boolean;
  /** Complete source-owned native conversation; do not append generic prompt advice. */
  exactNativeMessages?: boolean;
  /** Match source-owned HTTP header/body waits to the remaining trajectory allowance. */
  httpTimeoutMs?: number;
  signal?: AbortSignal;
  /** 思考/输出约束（反拖尾）：注入 prompt 软约束 + 预算硬限制 */
  constraints?: EvalConstraints;
  /** 启用流式调用以获取精确的 TTFT（首 token 延迟）和生成速度（默认 false，保持向后兼容） */
  stream?: boolean;
  /** Disable the compatibility fallback when the owning runner requires exactly one request. */
  retryUnsupportedStreamOptions?: boolean;
  /** Streaming runner owns cancellation and an activity watchdog; never overrides eval constraints. */
  externalTimeout?: boolean;
  /** Generated text activity only; payload text remains private to the response. */
  onGenerationProgress?: (progress:{channel:'reasoning'|'answer';chars:number})=>void;
}

/** 调用模型（OpenAI Chat Completions / Responses API 兼容） */
export async function callModel(options: CallModelOptions): Promise<ModelResponse> {
  // Plans that forbid retries, judges and externally timed clients own their retry policy.
  if (options.traceContext?.role !== 'candidate' || !(options.retryRejectedQuota ?? options.params.retryCount !== 0) || options.externalTimeout) {
    return callOnce(options);
  }
  const key = JSON.stringify([options.config.baseUrl, options.config.id, options.config.name]);
  // Rejections still cost request time. Never restart the entire call timer after a 429.
  const limit = resolveCallTimeBudget(options.constraints, options.params).effectiveLimitMs!;
  let deadline = Date.now() + limit;
  return withCandidateQuota(key, options.signal, async () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new ModelDeadlineError(limit);
    try {
      return await callOnce({...options, params: {...options.params, hardTimeoutMs: remaining},
        httpTimeoutMs: options.httpTimeoutMs == null ? undefined : Math.min(options.httpTimeoutMs, remaining)});
    } catch (error) {
      if (rejectedBeforeGeneration(error) && Date.now() >= deadline) throw new ModelDeadlineError(limit);
      throw error;
    }
  }, (ms, receipt) => {
    deadline += ms;
    options.onQuotaWait?.(ms, receipt);
  });
}

async function callOnce(options: CallModelOptions): Promise<ModelResponse> {
  options.signal?.throwIfAborted();
  if (options.config.name.trim().toLowerCase() === 'kimi-k3.1-pro') {
    const extra = { ...options.params.extra };
    delete extra.temperature;
    options = { ...options, params: { ...options.params, temperature: 1, extra } };
  }
  if (options.config.defaultParams?.extra?.reasoning_budget === -1 && options.constraints?.maxReasoningTokens == null) {
    const constraints = { ...options.constraints };
    delete constraints.maxReasoningTokens;
    const extra: NonNullable<ModelParams['extra']> = { ...options.params.extra, reasoning_budget: -1 };
    delete extra.reasoning_budget_tokens;
    delete extra.thinking_budget_tokens;
    options = { ...options, constraints, params: { ...options.params, extra, reasoningBudgetManagedByProvider: true } };
  }
  if (options.constraints?.maxReasoningTokens != null && options.params.extra?.reasoning_budget === -1) {
    const extra = { ...options.params.extra };
    delete extra.reasoning_budget;
    options = { ...options, params: { ...options.params, extra, reasoningBudgetManagedByProvider: false } };
  }
  if(options.externalTimeout&&(!options.stream||options.constraints?.hardTimeLimitMs!=null))throw Error('MODEL_EXTERNAL_TIMEOUT_REQUIRES_UNCONSTRAINED_STREAM');
  const recorder = new GenerationRecorder(options.config.name, options);
  recorder.timeBudget(resolveCallTimeBudget(options.constraints, options.params, options.externalTimeout));
  try {
    const response = shouldUseOpenAIResponsesApi(options)
      ? await callModelOpenAIResponses(options, recorder)
      : options.stream ? await callModelStreaming(options, recorder) : await callModelNonStreaming(options, recorder);
    return recorder.finish(response, (response.raw as { reasoningHardCapped?: boolean })?.reasoningHardCapped
      ? 'reasoning_budget' : response.finishReason === 'unknown' ? 'stream_eof' : 'provider');
  } catch (error) {
    const err: GenerationError = error instanceof Error ? error : new Error(String(error));
    const stopSource = options.signal?.aborted ? 'caller_cancel' : err.stopSource ?? 'request_error';
    const partial = recorder.finish(recorder.partial(), stopSource, error);
    // Avoid duplicating huge generated text when generic loggers inspect the error.
    Object.defineProperties(err, {
      partialResponse: { value: partial, writable: true, configurable: true },
      partialModelOutput: { value: partial.content, writable: true, configurable: true },
      partialReasoningContent: { value: partial.reasoningContent, writable: true, configurable: true },
    });
    throw err;
  }
}

function requestDispatcher(timeoutMs:number|undefined,url:string){
  const dispatcher = transportDispatcher(url);
  if(timeoutMs==null)return dispatcher;
  return {dispatch(options:any,handler:any){
    return dispatcher.dispatch({...options,headersTimeout:timeoutMs,bodyTimeout:timeoutMs},handler);
  }};
}

// ========== OpenAI Responses API 兼容（gpt-6.1-terra / gpt-6.2-* 等工具+推理模型） ==========

export function shouldUseOpenAIResponsesApi(options: Pick<CallModelOptions, 'config' | 'params' | 'tools'>): boolean {
  const explicit = options.params.extra?.apiProtocol;
  if (explicit === 'responses') return true;
  if (explicit === 'chat_completions') return false;
  const base = String(options.config.baseUrl || '').replace(/\/$/, '');
  const isOpenAIDirect = /^https:\/\/api\.openai\.com(?:\/v1)?$/i.test(base);
  const needsResponsesForTools = Boolean(options.tools?.length) && /^gpt-(?:5\.6|6(?:\.\d+)?)-(?:terra|sol|astra|luna)/i.test(options.config.name);
  return isOpenAIDirect && needsResponsesForTools;
}

export function buildOpenAIResponsesPayload(
  options: CallModelOptions,
  messages: ModelChatMessage[],
): Record<string, unknown> {
  const instructionsParts: string[] = [];
  const input: Array<Record<string, unknown>> = [];
  // Exam parts, including P1 with an empty prior, own their entire transcript.
  const previousResponseId = options.priorMessages !== undefined && !options.messages
    ? undefined : options.params.extra?.previous_response_id;
  const continuing = typeof previousResponseId === 'string' && previousResponseId.length > 0;
  let previousAssistant = -1;
  if (continuing) {
    for (let i = 0; i < messages.length; i++) if (messages[i].role === 'assistant') previousAssistant = i;
  }
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'system') {
      if (m.content) instructionsParts.push(m.content);
      continue;
    }
    if (continuing && i <= previousAssistant) continue;
    if (m.role === 'user') {
      input.push({ role: 'user', content: m.content });
      continue;
    }
    if (m.role === 'assistant') {
      if (m.content) {
        input.push({ role: 'assistant', content: m.content });
      }
      if (Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          input.push({
            type: 'function_call',
            call_id: tc.id,
            name: tc.function.name,
            arguments: tc.function.arguments,
          });
        }
      }
      continue;
    }
    if (m.role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: m.tool_call_id,
        output: m.content,
      });
    }
  }

  const body: Record<string, unknown> = {
    model: options.config.name,
    input,
  };
  if (continuing) body.previous_response_id = previousResponseId;
  if (instructionsParts.length > 0) {
    body.instructions = instructionsParts.join('\n\n');
  }
  const extraEffort = options.params.extra?.reasoning_effort;
  const effort = typeof extraEffort === 'string' && extraEffort.trim() ? extraEffort.trim() : 'high';
  body.reasoning = { effort };

  if (options.tools?.length) {
    body.tools = options.tools.map((t) => ({
      type: 'function',
      name: t.function.name,
      description: t.function.description,
      parameters: t.function.parameters,
    }));
    body.parallel_tool_calls = options.parallelToolCalls === true;
  }
  const policy = options.params.outputLimitPolicy ?? 'provider-context';
  if (policy === 'explicit-cap' && Number.isSafeInteger(options.params.maxTokens) && options.params.maxTokens! > 0) {
    body.max_output_tokens = options.constraints?.maxTotalTokens != null
      ? Math.min(options.params.maxTokens!, options.constraints.maxTotalTokens)
      : options.params.maxTokens;
  }
  return body;
}

export function parseOpenAIResponsesResult(data: Record<string, unknown>, latencyMs: number): ModelResponse {
  const outputItems = Array.isArray(data.output) ? (data.output as Array<Record<string, unknown>>) : [];
  const textParts: string[] = [];
  const reasoningParts: string[] = [];
  const toolCalls: ModelToolCall[] = [];

  for (const item of outputItems) {
    if (item.type === 'message' && Array.isArray(item.content)) {
      for (const part of item.content as Array<Record<string, unknown>>) {
        if ((part.type === 'output_text' || part.type === 'text') && typeof part.text === 'string') {
          textParts.push(part.text);
        }
      }
    } else if (item.type === 'function_call' && typeof item.name === 'string') {
      toolCalls.push({
        id: String(item.call_id ?? item.id ?? `call_${toolCalls.length + 1}`),
        type: 'function',
        function: {
          name: item.name,
          arguments: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments ?? {}),
        },
      });
    } else if (item.type === 'reasoning' && Array.isArray(item.summary)) {
      for (const s of item.summary as Array<Record<string, unknown>>) {
        if (typeof s.text === 'string') reasoningParts.push(s.text);
      }
    }
  }

  const content = textParts.join('') || (typeof data.output_text === 'string' ? data.output_text : '');
  const u = (data.usage ?? {}) as {
    input_tokens?: number;
    input_tokens_details?: { cached_tokens?: number };
    output_tokens?: number;
    total_tokens?: number;
    output_tokens_details?: { reasoning_tokens?: number };
  };
  const inputTokens = u.input_tokens ?? 0;
  const outputTokens = u.output_tokens ?? 0;
  const usage: TokenUsage = {
    inputTokens,
    outputTokens,
    totalTokens: u.total_tokens ?? (inputTokens + outputTokens),
    ...reportedCache(inputTokens, u.input_tokens_details?.cached_tokens),
    reasoningTokens: u.output_tokens_details?.reasoning_tokens,
    source: typeof u.input_tokens === 'number' || typeof u.output_tokens === 'number' ? 'provider' : undefined,
  };
  const status = String(data.status ?? '');
  const finishReason: FinishReason = toolCalls.length > 0
    ? 'tool_calls'
    : status === 'incomplete'
      ? 'length'
      : status === 'completed'
        ? 'stop'
        : 'unknown';

  return {
    content,
    ...(toolCalls.length ? { toolCalls } : {}),
    reasoningContent: reasoningParts.length ? reasoningParts.join('\n') : undefined,
    finishReason,
    usage,
    latencyMs,
    raw: data,
  };
}

async function callModelOpenAIResponses(options: CallModelOptions, recorder: GenerationRecorder): Promise<ModelResponse> {
  const { config, params, systemPrompt, userPrompt, signal, constraints } = options;
  const startTime = Date.now();
  const { messages } = buildMessages(config, params, systemPrompt, userPrompt, constraints, options.priorMessages, options.messages, options.exactNativeMessages);
  const body = buildOpenAIResponsesPayload(options, messages);
  const { controller, timeoutId, timeoutMs, cleanup } = buildTimeout(constraints, params, signal);

  const url = `${config.baseUrl.replace(/\/$/, '')}/responses`;
  const headers = buildHeaders(config);
  const dispatcher = constraints?.hardTimeLimitMs === CANDIDATE_QUESTION_TIMEOUT_MS ? transportDispatcher(url) : requestDispatcher(options.httpTimeoutMs ?? timeoutMs, url);

  try {
    const serialized = JSON.stringify(body);
    const response = await fetch(url, {
      redirect: 'error',
      method: 'POST',
      headers,
      body: recorder.request(serialized, params, constraints),
      signal: controller.signal,
      ...(dispatcher ? { dispatcher } : {}),
    });
    recorder.headers(response);
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Model API error ${response.status}: ${errorText}`);
    }
    const data = await response.json() as Record<string, unknown>;
    const latencyMs = Date.now() - startTime;
    const parsed = parseOpenAIResponsesResult(data, latencyMs);
    recorder.updateUsage(parsed.usage);
    recorder.providerId(data.id);
    if (parsed.toolCalls?.length) recorder.observeTools(parsed.toolCalls);
    if (parsed.reasoningContent) recorder.observe('reasoning', parsed.reasoningContent);
    if (parsed.content) recorder.observe('answer', parsed.content);
    return parsed;
  } catch (err) {
    return wrapTimeoutError(err, timeoutMs);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    cleanup();
  }
}

// ========== 非流式调用（保留兼容） ==========

const providerMaxTokensCeilingCache = new Map<string, number>();

export function parseProviderMaxTokensCeiling(errorText: string): number | null {
  const m = errorText.match(/Range of max_tokens should be \[\s*\d+\s*,\s*(\d+)\s*\]/i)
    ?? errorText.match(/max_tokens[^0-9]{1,40}(?:<=|at most|maximum|less than or equal to)[^0-9]{0,20}(\d{4,7})/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function explicitCapKey(config: ModelConfig): string {
  return `${config.baseUrl.replace(/\/$/, '')}::${config.name}`;
}

function applyCachedExplicitCeiling(config: ModelConfig, params: ModelParams): ModelParams {
  if (params.outputLimitPolicy !== 'explicit-cap' || !params.maxTokens) return params;
  const cached = providerMaxTokensCeilingCache.get(explicitCapKey(config));
  return cached && cached < params.maxTokens ? { ...params, maxTokens: cached } : params;
}

function resolveClampedExplicitParams(config: ModelConfig, params: ModelParams, status: number, errorText: string): ModelParams | null {
  if (params.outputLimitPolicy !== 'explicit-cap' || status !== 400 || !params.maxTokens) return null;
  const ceiling = parseProviderMaxTokensCeiling(errorText);
  if (!ceiling || ceiling >= params.maxTokens) return null;
  providerMaxTokensCeilingCache.set(explicitCapKey(config), ceiling);
  console.warn(`[caller] Provider capped max_tokens for ${config.name} at ${ceiling} (requested ${params.maxTokens}), clamping and retrying`);
  return { ...params, maxTokens: ceiling };
}

async function callModelNonStreaming(options: CallModelOptions, recorder: GenerationRecorder): Promise<ModelResponse> {
  const { config, params, systemPrompt, userPrompt, signal, constraints } = options;
  const startTime = Date.now();
  const effectiveParams = applyCachedExplicitCeiling(config, params);

  const { messages, defaultMaxTokens } = buildMessages(config, effectiveParams, systemPrompt, userPrompt, constraints, options.priorMessages, options.messages,options.exactNativeMessages);
  const { controller, timeoutId, timeoutMs,cleanup } = buildTimeout(constraints, effectiveParams, signal);

  const body: Record<string, unknown> = {
    model: config.name,
    messages,
    max_tokens: defaultMaxTokens,
    stream: false,
  };

  fillExtraParams(body, effectiveParams);
  fillTools(body, options, messages, defaultMaxTokens);

  const url = `${config.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const headers = buildHeaders(config);
  const dispatcher=constraints?.hardTimeLimitMs === CANDIDATE_QUESTION_TIMEOUT_MS ? transportDispatcher(url) : requestDispatcher(options.httpTimeoutMs ?? timeoutMs,url);

  try {
    let response = await fetch(url, {
      redirect: 'error',
      method: 'POST',
      headers,
      body: recorder.request(finalizeRequestBody(body, effectiveParams, constraints, config.baseUrl), effectiveParams, constraints, messages),
      signal: controller.signal,...(dispatcher?{dispatcher}:{}),
    });

    recorder.headers(response);
    if (!response.ok) {
      const errorText = await response.text();
      const clampedParams = resolveClampedExplicitParams(config, effectiveParams, response.status, errorText);
      if (clampedParams) {
        const clampedBody = { ...body, max_tokens: clampedParams.maxTokens };
        response = await fetch(url, {
          redirect: 'error',
          method: 'POST',
          headers,
          body: recorder.request(finalizeRequestBody(clampedBody, clampedParams, constraints, config.baseUrl), clampedParams, constraints, messages),
          signal: controller.signal,...(dispatcher?{dispatcher}:{}),
        });
        recorder.headers(response);
        if (!response.ok) {
          throw new Error(`Model API error ${response.status}: ${await response.text()}`);
        }
      } else {
        throw new Error(`Model API error ${response.status}: ${errorText}`);
      }
    }

    const data = await response.json() as Record<string, unknown>;
    const latencyMs = Date.now() - startTime;

    const parsed = parseNonStreamingResponse(data, latencyMs);
    recorder.measureUsage(data);
    recorder.updateUsage(parsed.usage);
    recorder.providerId(data.id);
    recorder.providerFingerprint(data.system_fingerprint);
    if(parsed.toolCalls?.length)recorder.observeTools(parsed.toolCalls);
    if (parsed.reasoningContent) recorder.observe('reasoning', parsed.reasoningContent);
    if (parsed.content) recorder.observe('answer', parsed.content);
    if (!recorder.outputMeasured) parsed.usage = recorder.partial().usage;
    return parsed;
  } catch (err) {
    if (controller.signal.aborted && !signal?.aborted && err instanceof Error) Object.assign(err, { stopSource: 'hard_timeout' });
    throw wrapTimeoutError(err, timeoutMs);
  } finally {
    clearTimeout(timeoutId);
    cleanup();
  }
}

// ========== 流式调用（精确 TTFT + 生成速度） ==========

async function callModelStreaming(options: CallModelOptions, recorder: GenerationRecorder): Promise<ModelResponse> {
  const { config, params, systemPrompt, userPrompt, signal, constraints } = options;
  const requestStartTime = Date.now();
  const effectiveParams = applyCachedExplicitCeiling(config, params);

  const { messages, defaultMaxTokens } = buildMessages(config, effectiveParams, systemPrompt, userPrompt, constraints, options.priorMessages, options.messages,options.exactNativeMessages);
  const { controller, timeoutId, timeoutMs,cleanup } = buildTimeout(constraints, effectiveParams, signal,options.externalTimeout);

  const body: Record<string, unknown> = {
    model: config.name,
    messages,
    max_tokens: defaultMaxTokens,
    stream: true,
    stream_options: { include_usage: true },
  };

  fillExtraParams(body, effectiveParams);
  fillTools(body, options, messages, defaultMaxTokens);

  const url = `${config.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const headers = buildHeaders(config);
  const dispatcher=constraints?.hardTimeLimitMs === CANDIDATE_QUESTION_TIMEOUT_MS ? transportDispatcher(url) : requestDispatcher(options.httpTimeoutMs ?? timeoutMs,url);

  try {
    const response = await fetch(url, {
      redirect: 'error',
      method: 'POST',
      headers,
      body: recorder.request(finalizeRequestBody(body, effectiveParams, constraints, config.baseUrl), effectiveParams, constraints, messages),
      signal: controller.signal,...(dispatcher?{dispatcher}:{}),
    });

    recorder.headers(response);
    if (!response.ok) {
      const errorText = await response.text();
      const clampedParams = resolveClampedExplicitParams(config, effectiveParams, response.status, errorText);
      if (clampedParams) {
        const clampedBody = { ...body, max_tokens: clampedParams.maxTokens };
        return await fetchAndParseStream(url, headers, JSON.parse(finalizeRequestBody(clampedBody, clampedParams, constraints, config.baseUrl)), controller.signal, requestStartTime, timeoutMs, clampedParams.reasoningBudgetManagedByProvider ? undefined : constraints?.maxReasoningTokens,options.onGenerationProgress,recorder,dispatcher,clampedParams,constraints,messages);
      }
      // 如果不支持 stream_options，回退到不带 stream_options 的流式
      if (options.retryUnsupportedStreamOptions!==false && response.status === 400 && errorText.includes('stream_options')) {
        console.warn(`[caller] Provider doesn't support stream_options, retrying without it`);
        const body2 = { ...body };
        delete (body2 as Record<string, unknown>).stream_options;
        return await fetchAndParseStream(url, headers, JSON.parse(finalizeRequestBody(body2, effectiveParams, constraints, config.baseUrl)), controller.signal, requestStartTime, timeoutMs, effectiveParams.reasoningBudgetManagedByProvider ? undefined : constraints?.maxReasoningTokens,options.onGenerationProgress,recorder,dispatcher,effectiveParams,constraints,messages);
      }
      throw new Error(`Model API error ${response.status}: ${errorText}`);
    }

    return await parseStreamResponse(response, requestStartTime, timeoutMs, controller.signal, effectiveParams.reasoningBudgetManagedByProvider ? undefined : constraints?.maxReasoningTokens,options.onGenerationProgress,recorder,dispatcher === candidateDispatcher);
  } catch (err) {
    if (controller.signal.aborted && !signal?.aborted && err instanceof Error) Object.assign(err, { stopSource: 'hard_timeout' });
    throw wrapTimeoutError(err, timeoutMs);
  } finally {
    clearTimeout(timeoutId);
    cleanup();
  }
}

async function fetchAndParseStream(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  signal: AbortSignal,
  requestStartTime: number,
  timeoutMs: number,
  maxReasoningTokens?: number,
  onProgress?:CallModelOptions['onGenerationProgress'],
  recorder?: GenerationRecorder,
  dispatcher?:ReturnType<typeof requestDispatcher>,
  params?: ModelParams,
  constraints?: EvalConstraints,
  expectedMessages?: readonly ModelChatMessage[],
): Promise<ModelResponse> {
  const response = await fetch(url, {
    redirect: 'error',
    method: 'POST',
    headers,
    body: recorder ? recorder.request(JSON.stringify(body), params, constraints, expectedMessages) : JSON.stringify(body),
    signal,...(dispatcher?{dispatcher}:{}),
  });
  recorder?.headers(response);
  if (!response.ok) {
    throw new Error(`Model API error ${response.status}: ${await response.text()}`);
  }
  return parseStreamResponse(response, requestStartTime, timeoutMs, signal, maxReasoningTokens,onProgress,recorder,dispatcher === candidateDispatcher);
}

/**
 * 带空闲超时的 stream read。
 * 后端 stall（连接未断但不再推送）时抛出可诊断错误，而不是静默阻塞到整体截止。
 */
async function readWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleMs: number,
  requestStartTime: number,
  signal: AbortSignal,
): Promise<{ done: boolean; value?: Uint8Array }> {
  signal.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  const idle = new Promise<never>((_, reject) => {
    if (!Number.isFinite(idleMs)) return;
    timer = setTimeout(() => {
      reject(Object.assign(new Error(
        `Model stream idle for ${idleMs}ms (elapsed ${Date.now() - requestStartTime}ms) — 后端已连接但停止推送`,
      ), { stopSource: 'stream_idle' }));
    }, idleMs);
  });
  try {
    return await Promise.race([reader.read(), idle, cancelled]);
  } finally {
    clearTimeout(timer);
    if (abort) signal.removeEventListener('abort', abort);
  }
}

/**
 * Strip trailing XML tag residue leaked into OpenAI `tool_calls[i].function.name`
 * by upstream streaming XML-to-OpenAI parsers (e.g. `zx_submit_release_6dcf6cd4873b</arg_value>`).
 * Preserves strict opaque tool-name matching (never invents prefixes or nonces).
 */
export function sanitizeGatewayToolCallName(name: string): string {
  return name.replace(/(?:<\/?(?:arg_value|arg_key|tool_call|function|parameter|invoke)\b[^>]*>|\s)+$/gi, '');
}

function isEmptyToolEnvelope(call: ModelToolCall): boolean {
  return call.id === '' && call.function.name === '' && ['', '{}'].includes(call.function.arguments.trim());
}

async function parseStreamResponse(
  response: Response,
  requestStartTime: number,
  timeoutMs: number,
  requestSignal: AbortSignal,
  maxReasoningTokens?: number,
  onProgress?:CallModelOptions['onGenerationProgress'],
  recorder?: GenerationRecorder,
  useCandidateDeadline = false,
): Promise<ModelResponse> {
  if (!response.body) {
    throw new Error('Streaming response has no body');
  }

  // 空闲超时：两次 chunk 之间允许的最大间隔。
  // 原先该形参被写成 _timeoutMs（未使用），读流循环完全没有超时保护：后端一旦
  // 「开了流但不关闭」（本地推理引擎中止、代理挂起等常见故障），await reader.read()
  // 会一直阻塞到外层 AbortController 的整体截止（默认 10 分钟），期间不产生任何日志，
  // 排障时表现为「无任何输出的静默挂起」，极易被误判为死循环。
  // 补一个空闲上限，让 stall 尽快显性化为可诊断的错误。
  // 取值：给推理模型留出充分的思考停顿，同时不超过整体硬超时。
  const idleMs = useCandidateDeadline ? timeoutMs : timeoutMs===Infinity?Infinity:Math.max(30_000, Math.min(timeoutMs, 180_000));
  if (process.env.ZXB_CALLER_TRACE) {
    console.error(`[caller] parseStreamResponse timeoutMs=${timeoutMs} idleMs=${idleMs}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  let content = '';
  let reasoningContent = '';
  let finishReason: FinishReason = 'unknown';
  let usage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let lastTimings: Record<string, number> | undefined;
  let firstTokenTime = 0;
  let lastTokenTime = 0;
  let buffer = '';
  const toolParts = new Map<number, ModelToolCall>();
  let toolCallError: string | undefined;
  // I3（2026-08-31）：maxReasoningTokens 硬截断标志。
  // 此前该约束只是 prompt 软提示，模型完全无视（实测限 8192 实际耗 58192，7.1 倍），
  // 思考耗尽全部 maxTokens 后 content 为空 → orchestrator 判 REASONING_TOKEN_BUDGET 0 分。
  // 现在流式观察 reasoning 增量（字符数/3 估算 token，与下方 usage 兜底口径一致），
  // 超预算即主动停止读流：已产出的 content 保留进入正常评分，避免"判 0 误伤真实能力"。
  let reasoningHardCapped = false;
  let streamDone = false;

  try {
    while (true) {
      const { done, value } = await readWithIdleTimeout(reader, idleMs, requestStartTime, requestSignal);
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (done) buffer += '\n'; // Process the last event even without a trailing newline.
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;

        const dataStr = trimmed.slice(5).trim();
        if (dataStr === '[DONE]') { streamDone = true; break; }
        if (!dataStr) continue;

        try {
          const chunk = JSON.parse(dataStr);
          if (chunk?.error != null) {
            const code = chunk.error.code ?? chunk.error.type;
            const label = /^(?:[a-z][a-z0-9_.-]{0,63}|\d{3})$/i.test(String(code ?? '')) ? code : 'provider_error';
            throw new Error(`Model stream error: ${label}`);
          }
          recorder?.providerId(chunk.id);
          recorder?.providerFingerprint(chunk.system_fingerprint);
          // OpenAI's final usage event has choices: []; consume it before inspecting choices.
          if (chunk.usage || chunk.timings) {
            recorder?.measureUsage(chunk);
            const update = extractTokenUsage(chunk);
            usage = { ...usage, ...update,
              inputTokens: Math.max(usage.inputTokens, update.inputTokens),
              outputTokens: Math.max(usage.outputTokens, update.outputTokens),
              reasoningTokens: update.reasoningTokens ?? usage.reasoningTokens,
            };
            usage.totalTokens = usage.inputTokens + usage.outputTokens;
            lastTimings = chunk.timings ?? lastTimings;
            recorder?.updateUsage(usage);
          }
          const choice = (chunk.choices as Array<Record<string, unknown>>)?.[0];
          if (!choice) continue;

          const delta = choice.delta as Record<string, unknown> | undefined;
          if (Array.isArray(delta?.tool_calls)) {
            for (const fragment of delta.tool_calls as Array<Record<string, unknown>>) {
              const index = Number(fragment.index);
              if (!Number.isInteger(index) || index < 0 || index > 1024) { toolCallError='INVALID_TOOL_FRAGMENT_INDEX'; continue; }
              if(fragment.type!=null && fragment.type!=='function')toolCallError='INVALID_TOOL_FRAGMENT_TYPE';
              const part = toolParts.get(index) ?? { id: '', type: 'function' as const,
                function: { name: '', arguments: '' } };
              const fn = fragment.function as Record<string, unknown> | undefined;
              if(fragment.id!=null&&typeof fragment.id!=='string')toolCallError='INVALID_TOOL_FRAGMENT_ID';
              if(fn?.name!=null&&typeof fn.name!=='string')toolCallError='INVALID_TOOL_FRAGMENT_NAME';
              if(fn?.arguments!=null&&typeof fn.arguments!=='string')toolCallError='INVALID_TOOL_FRAGMENT_ARGUMENTS';
              if (typeof fragment.id === 'string') part.id += fragment.id;
              if (typeof fn?.name === 'string') part.function.name += fn.name;
              if (typeof fn?.arguments === 'string') part.function.arguments += fn.arguments;
              toolParts.set(index, part);
              recorder?.observeTools([...toolParts.values()].filter(call => !isEmptyToolEnvelope(call)));
              if (firstTokenTime === 0) firstTokenTime = Date.now();
              lastTokenTime = Date.now();
            }
          }
          if (delta?.content) {
            const text = String(delta.content);
            if (firstTokenTime === 0) firstTokenTime = Date.now();
            lastTokenTime = Date.now();
            content += text;
            recorder?.observe('answer', text);
            onProgress?.({channel:'answer',chars:text.length});
          }

          const rc = readReasoningText(delta);
          if (rc) {
            if (firstTokenTime === 0) firstTokenTime = Date.now();
            lastTokenTime = Date.now();
            reasoningContent += rc;
            recorder?.observe('reasoning', rc);
            onProgress?.({channel:'reasoning',chars:rc.length});
            // I3 硬截断：reasoning 估算 token 超预算 → 停止读流，保留已有 content
            if (
              maxReasoningTokens != null &&
              !reasoningHardCapped &&
              Math.ceil(reasoningContent.length / 3) > maxReasoningTokens
            ) {
              reasoningHardCapped = true;
              console.warn(
                `[caller] maxReasoningTokens=${maxReasoningTokens} exceeded (est ${Math.ceil(reasoningContent.length / 3)} tokens) — hard-capping stream, keeping partial content`,
              );
              finishReason = 'length';
              break;
            }
          }

          if (choice.finish_reason) {
            finishReason = mapFinishReason(String(choice.finish_reason));
            if (recorder) recorder.diagnostics.providerFinishReason = finishReason;
          }

        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
      if (reasoningHardCapped || streamDone || done) break;
    }

  } finally {
    // A locally capped or failed read must also stop server-side generation.
    // A broken cancellation callback must not swallow the timeout evidence indefinitely.
    let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([reader.cancel().catch(() => {}), new Promise<void>(resolve => {
      cleanupTimer = setTimeout(() => { if (recorder) recorder.diagnostics.streamCancelPending = true; resolve(); }, 1000);
    })]);
    clearTimeout(cleanupTimer);
    reader.releaseLock();
  }

  const totalTime = Date.now() - requestStartTime;
  const ttftMs = firstTokenTime > 0 ? firstTokenTime - requestStartTime : totalTime;
  const generationMs = firstTokenTime > 0 && lastTokenTime > 0 ? lastTokenTime - firstTokenTime : 0;

  // 如果流中没有 usage 信息，用字符数估算（约 3 字符/token 混合中英文）
  const assembledCalls = [...toolParts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, call]) => ({
      ...call,
      function: { ...call.function, name: sanitizeGatewayToolCallName(call.function.name) },
    }));
  const toolCalls = assembledCalls.filter(call => !isEmptyToolEnvelope(call));
  if (finishReason === 'tool_calls' && assembledCalls.length > 0 && toolCalls.length === 0)
    toolCallError ??= 'EMPTY_TOOL_CALL_ENVELOPE';
  const toolChars = toolCalls.reduce((n, call) => n + call.function.name.length + call.function.arguments.length, 0);
  if (!recorder?.outputMeasured && usage.outputTokens === 0 && (content.length > 0 || reasoningContent.length > 0 || toolChars > 0)) {
    const estimated = Math.max(1, Math.round((content.length + reasoningContent.length + toolChars) / 3));
    usage.outputTokens = estimated;
    usage.totalTokens = usage.inputTokens + estimated;
    usage.source = 'estimated';
  }

  const tokensPerSecond = usage.source==='provider' && recorder?.outputMeasured ? generationMs > 0
    ? Math.round(usage.outputTokens / (generationMs / 1000))
    : (totalTime > 0 ? Math.round(usage.outputTokens / (totalTime / 1000)) : 0) : undefined;

  // Reasoning is not a final answer; keep channels separate for empty-output/limit checks.
  const finalContent = content;

  return {
    content: finalContent,
    ...(toolCalls.length ? { toolCalls } : {}),
    ...(toolCallError ? {toolCallError}:{}),
    reasoningContent: reasoningContent || undefined,
    finishReason,
    usage,
    latencyMs: totalTime,
    ttftMs,
    generationMs,
    tokensPerSecond,
    // I3：reasoning 硬截断标记——orchestrator 据此不把"思考超限"判 0，
    // 而是用已产出 content 正常评分（附 truncated 证据）。
    raw: {
      streamed: true,
      contentLength: finalContent.length,
      timings: lastTimings,
      reasoningHardCapped: reasoningHardCapped || undefined,
      maxReasoningTokens: reasoningHardCapped ? maxReasoningTokens : undefined,
    },
  };
}

// ========== 共享辅助 ==========

function buildTimeout(
  constraints: EvalConstraints | undefined,
  params: ModelParams,
  signal: AbortSignal | undefined,
  external=false,
): { controller: AbortController; timeoutId: ReturnType<typeof setTimeout>|undefined; timeoutMs: number;cleanup:()=>void } {
  // 两级预算语义（2026-09-16 修）：
  //   题级硬超时（requirements.hardSeconds，与题面「时限N秒」一致）比模型默认超时更具体 → 覆盖它；
  //   运行级 hardTimeLimitMs 是全局反拖尾止损 → 只做上限，永远封顶两者。
  // 此前题级预算被塞进 `params.timeout`，而 `hardTimeLimitMs ?? params.timeout` 让运行级
  // 无条件胜出，使题面写明的时限形同虚设——实测 09-15 run：UMX-01-P2 题面时限 360 秒实跑
  // 780 秒、UMX-02-P1/P2 时限 360 秒各实跑 1200 秒，6 道证明题合计白烧 7200 秒后仍判 0 分。
  const budget = resolveCallTimeBudget(constraints, params, external);
  const timeoutMs = budget.effectiveLimitMs ?? Infinity;
  const controller = new AbortController();
  const timeoutId = external?undefined:setTimeout(
    () => controller.abort(new ModelDeadlineError(timeoutMs)),
    timeoutMs,
  );
  const abort=()=>controller.abort(signal?.reason);
  if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  return { controller, timeoutId, timeoutMs,cleanup:()=>signal?.removeEventListener('abort',abort) };
}

/** Fingerprint the actual message builder and constraint wording for frozen comparisons. */
export function messageContractImplementation():string {
  return [buildMessages, buildConstraintInstructions, fillExtraParams, fillTools, readReasoningText]
    .map(fn => fn.toString()).concat(requestPolicyImplementation()).join('\n');
}
export function buildMessages(
  config: ModelConfig,
  params: ModelParams,
  systemPrompt: string | undefined,
  userPrompt: string,
  constraints: EvalConstraints | undefined,
  priorMessages: NonNullable<CallModelOptions['priorMessages']> = [],
  conversation?: ModelChatMessage[],
  exactNativeMessages=false,
): { messages: ModelChatMessage[]; defaultMaxTokens: number } {
  if (priorMessages.length && (conversation || exactNativeMessages)) {
    throw Error('AMBIGUOUS_CONVERSATION_HISTORY');
  }
  const REASONING_DEFAULT_TOKENS = 32768;
  const NORMAL_DEFAULT_TOKENS = 8192;
  const isReasoningModel = config.reasoningModel === true;

  const REASONING_SUFFIX = isReasoningModel
    ? '\n\nCRITICAL: You are a reasoning model. Your thinking/analysis tokens are SEPARATE from your output. DO NOT put your answer inside reasoning. Always produce the final answer in the content field.'
    : '';

  const constraintInstructions = buildConstraintInstructions(constraints?.hardTimeLimitMs === CANDIDATE_QUESTION_TIMEOUT_MS
    ? { ...constraints, hardTimeLimitMs: undefined } : constraints);
  const constraintSuffix = constraintInstructions ? `\n\n${constraintInstructions}` : '';

  const messages: ModelChatMessage[] = exactNativeMessages?[...(systemPrompt==null?[]:[{role:'system' as const,content:systemPrompt}]),...conversation!]:[];
  const effectiveSystem = (systemPrompt ?? '') + constraintSuffix;
  if (!exactNativeMessages&&(effectiveSystem || REASONING_SUFFIX)) {
    messages.push({ role: 'system', content: effectiveSystem + REASONING_SUFFIX });
  }
  if (!exactNativeMessages&&conversation) messages.push(...conversation);
  else if(!exactNativeMessages) {
    // Cross-question context is a public transcript, even when a caller
    // supplies richer objects. Preserve the exam's chosen answer verbatim.
    for (const { role, content } of priorMessages) {
      if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') {
        throw Error('INVALID_PROGRESSIVE_HISTORY');
      }
      messages.push({ role, content });
    }
    messages.push({ role: 'user', content: userPrompt });
  }

  // Compatibility calculation only: used for explicit historical protocols.
  // The final serialization boundary omits caps by default; maxTokens alone is a scheduler placeholder.
  // 题级 token 约束可以进一步收紧历史预算，
  // 但绝不能把运行级上限向上扩张；否则题库中的 reasoning + answer 配额会生成
  // 超出供应商允许范围的请求，并把环境错误误记为模型 0 分。
  const runMaxTokens = params.maxTokens ?? (isReasoningModel ? REASONING_DEFAULT_TOKENS : NORMAL_DEFAULT_TOKENS);
  let defaultMaxTokens = runMaxTokens;
  if (constraints?.maxTotalTokens) {
    defaultMaxTokens = Math.min(runMaxTokens, constraints.maxTotalTokens);
  } else if (constraints?.maxAnswerTokens) {
    const scenarioMaxTokens = (constraints.maxReasoningTokens ?? 0) + (constraints.maxAnswerTokens ?? 0);
    defaultMaxTokens = Math.min(runMaxTokens, scenarioMaxTokens);
  }

  return { messages, defaultMaxTokens };
}

function fillExtraParams(body: Record<string, unknown>, params: ModelParams): void {
  if (params.temperature != null) body.temperature = params.temperature;
  if (params.topP != null) body.top_p = params.topP;
  if (params.stop) body.stop = params.stop;
  if (params.extra) {
    // Model extras must never substitute history, including on exam part 1.
    const { messages: _messages, toolHistoryPolicy: _internal, ...extras } = params.extra;
    Object.assign(body, extras);
  }
}

function fillTools(body: Record<string, unknown>, options: CallModelOptions, messages: ModelChatMessage[], maxTokens: number): void {
  if (options.priorMessages !== undefined && !options.messages) delete body.previous_response_id;
  if (options.tools === undefined && options.messages === undefined) return;
  // Provider extras cannot replace the frozen conversation, model or budget.
  body.model = options.config.name;
  body.messages = messages;
  body.max_tokens = maxTokens;
  if (options.tools?.length) {
    body.tools = options.tools;
    body.tool_choice = 'auto';
    body.parallel_tool_calls = options.parallelToolCalls === true;
  } else { delete body.tools; delete body.tool_choice; delete body.parallel_tool_calls; }
}

function buildHeaders(config: ModelConfig): Record<string, string> {
  // Connection: close —— 禁用 undici keep-alive 连接复用（2026-08-30 K2/K3 事故根因）。
  // 本地后端（LM Studio / llama.cpp）发生 stall 或重载后，连接池里会残留半关闭 socket；
  // 之后每个 fetch 都复用这个坏连接 → 全量 "fetch failed"（code=UND_ERR_CONNECT_TIMEOUT），
  // 重试也走同一池、永不恢复，表现为 run 前段正常、某一刻起连败到结束（ornith K2 24 题后连败 34 题）。
  // 评测每题调用间隔秒级、且目标是本地服务，长连接收益小、毒化风险大，一律短连接。
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Connection: 'close',
  };
  if (config.apiKey) {
    headers['Authorization'] = `Bearer ${config.apiKey}`;
  }
  return headers;
}

/**
 * 从 API 响应 chunk 里提取 token 用量。
 * llama.cpp 等本地服务在启用 prompt 缓存 / 推测解码时，usage.prompt_tokens 可能少报甚至为 0，
 * 而 timings 里的 prompt_n + cache_n（完整输入）与 predicted_n（完整输出）始终准确，
 * 因此取两者的较大值兜底，确保输入/输出 token 完整统计。
 */
function reportedCache(input: number, cached: unknown): Pick<TokenUsage,'cachedInputTokens'> {
  return typeof cached === 'number' && Number.isSafeInteger(cached) && cached >= 0 && cached <= input
    ? {cachedInputTokens: cached} : {};
}

function extractTokenUsage(chunk: Record<string, unknown>): TokenUsage {
  const u = (chunk.usage ?? {}) as { prompt_tokens?: number; prompt_tokens_details?: { cached_tokens?: number }; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } };
  const t = (chunk.timings ?? {}) as Record<string, number>;
  const timingsInput = (t.prompt_n ?? 0) + (t.cache_n ?? 0);
  const inputTokens = Math.max(u.prompt_tokens ?? 0, timingsInput);
  const outputTokens = Math.max(u.completion_tokens ?? 0, t.predicted_n ?? 0);
  const details = u.completion_tokens_details;
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
    ...reportedCache(inputTokens, u.prompt_tokens_details?.cached_tokens ?? t.cache_n),
    reasoningTokens: details?.reasoning_tokens,
    source: [u.prompt_tokens, u.completion_tokens, t.prompt_n, t.cache_n, t.predicted_n].some(value => typeof value === 'number') ? 'provider' : undefined };
}

function readReasoningText(message: Record<string, unknown> | undefined): string | undefined {
  for (const value of [message?.reasoning_content, message?.reasoning]) {
    if (typeof value === 'string' && value.length) return value;
  }
  return undefined;
}

function parseNonStreamingResponse(data: Record<string, unknown>, latencyMs: number): ModelResponse {
  const choice = (data.choices as Array<Record<string, unknown>>)?.[0];
  const message = choice?.message as Record<string, unknown> | undefined;

  const reasoningContent = readReasoningText(message);

  const content = (message?.content as string) || '';
  // Preserve a missing final answer rather than grading internal reasoning as the answer.
  const finalContent = content;
  const finishReason = mapFinishReason(choice?.finish_reason as string);
  const rawToolCalls = Array.isArray(message?.tool_calls) ? (message.tool_calls as ModelToolCall[]) : undefined;
  const toolCalls = rawToolCalls?.map(call =>
    typeof call?.function?.name === 'string'
      ? { ...call, function: { ...call.function, name: sanitizeGatewayToolCallName(call.function.name) } }
      : call,
  );
  return {
    content: finalContent,
    ...(toolCalls ? { toolCalls } : {}),
    reasoningContent,
    finishReason,
    usage: extractTokenUsage(data),
    latencyMs,
    raw: data,
  };
}

function wrapTimeoutError(err: unknown, timeoutMs: number): never {
  if (err instanceof ModelDeadlineError) throw err;
  if (err instanceof Error) {
    const isTimeout = err.name === 'AbortError' || String(err.message).includes('timed out');
    if (isTimeout) {
      throw Object.assign(new Error(`Model call timed out after ${timeoutMs}ms: ${err.message}`), { stopSource: (err as GenerationError).stopSource, cause: err });
    }

    // Node fetch 将 Undici 的具体网络错误包成笼统的 `TypeError: fetch failed`。
    // 若不保留 cause.code（例如 UND_ERR_HEADERS_TIMEOUT），上层只能把所有
    // 网络问题记录成 fetch failed，无法区分供应商超时、DNS、TLS 或连接中断。
    const cause = err.cause;
    if (cause instanceof Error) {
      const code = (cause as Error & { code?: unknown }).code;
      const detail = [
        code ? String(code) : '',
        cause.message && cause.message !== err.message ? cause.message : '',
      ].filter(Boolean).join(': ');
      if (detail) {
        throw Object.assign(new Error(`Model request failed: ${err.message} (${detail})`), { stopSource: (err as GenerationError).stopSource, cause: err });
      }
    }
  }
  throw err;
}

/** 映射 finish_reason */
function mapFinishReason(reason?: string): FinishReason {
  switch (reason) {
    case 'stop': return 'stop';
    case 'length': return 'length';
    case 'content_filter': return 'content_filter';
    case 'tool_calls': return 'tool_calls';
    default: return 'unknown';
  }
}

/** 带重试的模型调用 */
export async function callModelWithRetry(
  options: CallModelOptions,
  maxRetries = 3,
): Promise<ModelResponse> {
  // A frozen generation plan must recover uncertain requests instead of submitting again.
  if(options.params.retryCount===0)maxRetries=0;
  let lastError: Error | null = null;
  const limit = resolveCallTimeBudget(options.constraints, options.params, options.externalTimeout).effectiveLimitMs;
  let deadline = Date.now() + (limit ?? Infinity);
  const failed: ModelResponse[] = [];
  const includeAttempts = (response: ModelResponse): ModelResponse => combineGenerationResponses([...failed, response]);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // Never turn a user/server cancellation into delayed retry traffic.
    if (options.signal?.aborted) {
      throw options.signal.reason instanceof Error
        ? options.signal.reason
        : new DOMException('Model call cancelled by evaluation controller', 'AbortError');
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      const error = new ModelDeadlineError(limit!) as GenerationError;
      if (failed.length) error.partialResponse = combineGenerationResponses(failed);
      throw error;
    }
    try {
      const request = limit === null ? options : { ...options, params: { ...options.params, hardTimeoutMs: remaining } };
      return includeAttempts(await callModel({...request,onQuotaWait:(ms, receipt)=>{
        deadline+=ms;
        options.onQuotaWait?.(ms, receipt);
      }}));
    } catch (err) {
      lastError = err as Error;
      const generationError = err as GenerationError;
      const partial = generationError.partialResponse;
      if (partial) { generationError.partialResponse = includeAttempts(partial); failed.push(partial); }
      if (options.signal?.aborted || partial?.generationDiagnostics?.at(-1)?.httpStatus === 429 ||
          /^(INVALID_PROGRESSIVE_HISTORY|AMBIGUOUS_CONVERSATION_HISTORY|CHAT_HISTORY_)/.test(lastError.message)) throw err;
      // A timeout establishes a limit, not its cause. Preserve evidence and avoid multiplying the cost.
      const isTimeout =
        (err as Error)?.name === 'AbortError'
        || generationError.stopSource === 'stream_idle'
        || /timed out|timeout/i.test((err as Error)?.message || '');
      if (isTimeout) {
        throw err;
      }
      if (attempt < maxRetries) {
        const delay = Math.min(1000 * 2 ** attempt, 10000, Math.max(0, deadline - Date.now()));
        try { await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => { options.signal?.removeEventListener('abort', abort); resolve(); }, delay);
          const abort = () => {
            clearTimeout(timeout);
            options.signal?.removeEventListener('abort', abort);
            reject(options.signal?.reason ?? new DOMException('Model retry cancelled by evaluation controller', 'AbortError'));
          };
          options.signal?.addEventListener('abort', abort, { once: true });
        }); } catch (error) {
          const interrupted = (error instanceof Error ? error : new Error(String(error))) as GenerationError;
          if (failed.length) {
            interrupted.partialResponse = combineGenerationResponses(failed);
            interrupted.partialModelOutput = interrupted.partialResponse.content;
            interrupted.partialReasoningContent = interrupted.partialResponse.reasoningContent;
          }
          throw interrupted;
        }
      }
    }
  }

  throw lastError ?? new Error('Model call failed');
}

/** 根据约束生成注入 prompt 的指令文本（软约束；硬校验在编排器中执行） */
export function buildConstraintInstructions(constraints?: EvalConstraints): string {
  if (!constraints) return '';
  const lines: string[] = [];

  if (constraints.answerFirst) {
    if (constraints.visibleRationale === 'forbidden') {
      lines.push('请立即输出题目要求的最终答案，不要输出原因、推理过程、自检说明或要求复述。严格遵守题目的行数、段落、字数和格式；除非题目明确要求，否则不要自行添加 ANSWER:/答案: 标签。');
    } else if (constraints.visibleRationale === 'required') {
      lines.push('请在第一个非空行使用 ANSWER:/答案: 标签给出最终答案，再给出简短的原因或推理过程。不要把答案埋在长段分析中间。');
    } else {
      lines.push('请在第一个非空行使用 ANSWER:/答案: 标签给出最终答案，不要把答案埋在长段分析中间。仅当题目允许附加说明时，才在答案后提供简短理由；若题目限制行数、段落、字数或格式，或禁止额外内容，只输出题目要求的内容。');
    }
  }
  if (constraints.maxAnswerTokens) {
    lines.push(`最终答案必须控制在 ${constraints.maxAnswerTokens} 个 token 以内。`);
  }
  if (constraints.maxReasoningTokens) {
    lines.push(`思考过程必须控制在 ${constraints.maxReasoningTokens} 个 token 以内，不要过度展开、反复自我确认或输出冗余推理。`);
  }
  if (constraints.hardTimeLimitMs) {
    lines.push(`请在 ${Math.round(constraints.hardTimeLimitMs / 1000)} 秒内完成回答。如果无法在时限内给出完整答案，请直接给出最可能的最终答案。`);
  }

  return lines.join(' ');
}
