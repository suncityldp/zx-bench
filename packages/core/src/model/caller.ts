// ============================================================
// 模型调用模块 — OpenAI API 兼容
// 支持 reasoning_content 分离（DeepSeek-R1、QwQ 等）
// 支持流式调用获取精确 TTFT 和生成速度
// ============================================================

import { Agent } from 'undici';
import { CANDIDATE_QUESTION_TIMEOUT_MS } from '@zxbench/types';
import type { ModelConfig, ModelParams, ModelResponse, TokenUsage, FinishReason, EvalConstraints } from '@zxbench/types';

// Candidate requests have an existing absolute abort timer. Prevent the HTTP
// client's separate header/body timers from expiring before that deadline.
const candidateDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });

export interface CallModelOptions {
  config: ModelConfig;
  params: ModelParams;
  systemPrompt?: string;
  userPrompt: string;
  /** Prior user/assistant turns for a progressive exam; final userPrompt follows them. */
  priorMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal?: AbortSignal;
  /** 思考/输出约束（反拖尾）：注入 prompt 软约束 + 预算硬限制 */
  constraints?: EvalConstraints;
  /** 启用流式调用以获取精确的 TTFT（首 token 延迟）和生成速度（默认 false，保持向后兼容） */
  stream?: boolean;
  /** Progressive submissions can score completed records before the local deadline. */
  keepPartialOnDeadline?: boolean;
}

export class ModelDeadlineError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Model call timed out after ${timeoutMs}ms`);
  }
}

/** 调用模型（OpenAI Chat Completions API 兼容） */
export async function callModel(options: CallModelOptions): Promise<ModelResponse> {
  options.signal?.throwIfAborted();
  if (options.stream) {
    return callModelStreaming(options);
  }
  return callModelNonStreaming(options);
}

// ========== 非流式调用（保留兼容） ==========

async function callModelNonStreaming(options: CallModelOptions): Promise<ModelResponse> {
  const { config, params, systemPrompt, userPrompt, signal, constraints } = options;
  const startTime = Date.now();

  const { controller, timeoutId, cleanup } = buildTimeout(constraints, params, signal);
  const { messages, defaultMaxTokens } = buildMessages(config, params, systemPrompt, userPrompt, constraints, options.priorMessages);

  const body: Record<string, unknown> = {
    model: config.name,
    messages,
    max_tokens: defaultMaxTokens,
    stream: false,
  };

  fillExtraParams(body, params);

  const url = `${config.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const headers = buildHeaders(config);
  const dispatcher = constraints?.hardTimeLimitMs === CANDIDATE_QUESTION_TIMEOUT_MS ? candidateDispatcher : undefined;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      ...(dispatcher ? { dispatcher } : {}),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Model API error ${response.status}: ${errorText}`);
    }

    const data = await response.json() as Record<string, unknown>;
    const latencyMs = Date.now() - startTime;

    return parseNonStreamingResponse(data, latencyMs);
  } catch (err) {
    if (controller.signal.reason instanceof ModelDeadlineError) throw controller.signal.reason;
    throw wrapRequestError(err);
  } finally {
    clearTimeout(timeoutId);
    cleanup();
  }
}

// ========== 流式调用（精确 TTFT + 生成速度） ==========

async function callModelStreaming(options: CallModelOptions): Promise<ModelResponse> {
  const { config, params, systemPrompt, userPrompt, signal, constraints } = options;
  const requestStartTime = Date.now();

  const { controller, timeoutId, timeoutMs, cleanup } = buildTimeout(constraints, params, signal);
  const { messages, defaultMaxTokens } = buildMessages(config, params, systemPrompt, userPrompt, constraints, options.priorMessages);

  const body: Record<string, unknown> = {
    model: config.name,
    messages,
    max_tokens: defaultMaxTokens,
    stream: true,
    stream_options: { include_usage: true },
  };

  fillExtraParams(body, params);

  const url = `${config.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const headers = buildHeaders(config);
  const dispatcher = constraints?.hardTimeLimitMs === CANDIDATE_QUESTION_TIMEOUT_MS ? candidateDispatcher : undefined;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      ...(dispatcher ? { dispatcher } : {}),
    });

    if (!response.ok) {
      const errorText = await response.text();
      // 如果不支持 stream_options，回退到不带 stream_options 的流式
      if (response.status === 400 && errorText.includes('stream_options')) {
        console.warn(`[caller] Provider doesn't support stream_options, retrying without it`);
        const body2 = { ...body };
        delete (body2 as Record<string, unknown>).stream_options;
        return await fetchAndParseStream(url, headers, body2, controller.signal, requestStartTime, timeoutMs, constraints?.maxReasoningTokens, options.keepPartialOnDeadline, dispatcher);
      }
      throw new Error(`Model API error ${response.status}: ${errorText}`);
    }

    return await parseStreamResponse(response, requestStartTime, timeoutMs, constraints?.maxReasoningTokens, controller.signal, options.keepPartialOnDeadline, Boolean(dispatcher));
  } catch (err) {
    if (controller.signal.reason instanceof ModelDeadlineError) throw controller.signal.reason;
    throw wrapRequestError(err);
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
  keepPartialOnDeadline?: boolean,
  dispatcher?: Agent,
): Promise<ModelResponse> {
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
    ...(dispatcher ? { dispatcher } : {}),
  });
  if (!response.ok) {
    throw new Error(`Model API error ${response.status}: ${await response.text()}`);
  }
  return parseStreamResponse(response, requestStartTime, timeoutMs, maxReasoningTokens, signal, keepPartialOnDeadline, Boolean(dispatcher));
}

/**
 * 带空闲超时的 stream read。
 * 后端 stall（连接未断但不再推送）时抛出可诊断错误，而不是静默阻塞到整体截止。
 */
async function readWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleMs: number,
  requestStartTime: number,
  signal?: AbortSignal,
): Promise<{ done: boolean; value?: Uint8Array }> {
  signal?.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let abort: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal?.reason ?? new DOMException('Model request cancelled', 'AbortError'));
    signal?.addEventListener('abort', abort, { once: true });
  });
  const idle = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error(
        `Model stream idle for ${idleMs}ms (elapsed ${Date.now() - requestStartTime}ms) — 后端已连接但停止推送`,
      ), { stopSource: 'stream_idle' }));
    }, idleMs);
  });
  try {
    return await Promise.race([reader.read(), idle, cancelled]);
  } finally {
    if (timer) clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
  }
}

async function parseStreamResponse(
  response: Response,
  requestStartTime: number,
  timeoutMs: number,
  maxReasoningTokens: number | undefined,
  requestSignal: AbortSignal,
  keepPartialOnDeadline: boolean | undefined,
  useCandidateDeadline: boolean,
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
  const idleMs = useCandidateDeadline ? timeoutMs : Math.max(30_000, Math.min(timeoutMs, 180_000));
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
  // I3（2026-08-31）：maxReasoningTokens 硬截断标志。
  // 此前该约束只是 prompt 软提示，模型完全无视（实测限 8192 实际耗 58192，7.1 倍），
  // 思考耗尽全部 maxTokens 后 content 为空 → orchestrator 判 REASONING_TOKEN_BUDGET 0 分。
  // 现在流式观察 reasoning 增量（字符数/3 估算 token，与下方 usage 兜底口径一致），
  // 超预算即主动停止读流：已产出的 content 保留进入正常评分，避免"判 0 误伤真实能力"。
  let reasoningHardCapped = false;
  let streamDone = false;
  let hardDeadlineReached = false;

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
          // OpenAI's final usage event has choices: []; consume it before inspecting choices.
          if (chunk.usage || chunk.timings) {
            const update = extractTokenUsage(chunk);
            usage = { ...usage, ...update,
              inputTokens: Math.max(usage.inputTokens, update.inputTokens),
              outputTokens: Math.max(usage.outputTokens, update.outputTokens),
              reasoningTokens: update.reasoningTokens ?? usage.reasoningTokens,
            };
            usage.totalTokens = usage.inputTokens + usage.outputTokens;
            lastTimings = chunk.timings ?? lastTimings;
          }
          const choice = (chunk.choices as Array<Record<string, unknown>>)?.[0];
          if (!choice) continue;

          const delta = choice.delta as Record<string, unknown> | undefined;
          if (delta?.content) {
            const text = String(delta.content);
            if (firstTokenTime === 0) firstTokenTime = Date.now();
            lastTokenTime = Date.now();
            content += text;
          }

          const rc = delta?.reasoning_content || delta?.reasoning;
          if (rc) {
            if (firstTokenTime === 0) firstTokenTime = Date.now();
            lastTokenTime = Date.now();
            reasoningContent += String(rc);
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
          }

        } catch {
          // 跳过无法解析的 chunk
        }
      }
      if (reasoningHardCapped || streamDone || done) break;
    }

  } catch (error) {
    if (!keepPartialOnDeadline || !content.trim() || !(error instanceof ModelDeadlineError)) throw error;
    hardDeadlineReached = true;
    finishReason = 'length';
  } finally {
    // A locally capped or failed read must also stop server-side generation.
    let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([reader.cancel().catch(() => {}), new Promise<void>(resolve => {
      cleanupTimer = setTimeout(resolve, 1000);
    })]);
    clearTimeout(cleanupTimer);
    reader.releaseLock();
  }

  const totalTime = Date.now() - requestStartTime;
  const ttftMs = firstTokenTime > 0 ? firstTokenTime - requestStartTime : totalTime;
  const generationMs = firstTokenTime > 0 && lastTokenTime > 0 ? lastTokenTime - firstTokenTime : 0;

  // 如果流中没有 usage 信息，用字符数估算（约 3 字符/token 混合中英文）
  if (usage.outputTokens === 0 && (content.length > 0 || reasoningContent.length > 0)) {
    const estimated = Math.max(1, Math.round((content.length + reasoningContent.length) / 3));
    usage.outputTokens = estimated;
    usage.totalTokens = usage.inputTokens + estimated;
    usage.source = 'estimated';
  }

  const tokensPerSecond = generationMs > 0
    ? Math.round(usage.outputTokens / (generationMs / 1000))
    : (totalTime > 0 ? Math.round(usage.outputTokens / (totalTime / 1000)) : 0);

  // Reasoning is not a final answer; keep channels separate for empty-output/limit checks.
  const finalContent = content;

  return {
    content: finalContent,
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
      hardDeadlineReached: hardDeadlineReached || undefined,
      reasoningHardCapped: reasoningHardCapped || undefined,
      maxReasoningTokens: reasoningHardCapped ? maxReasoningTokens : undefined,
    },
  };
}

// ========== 共享辅助 ==========

function resolveTimeoutMs(constraints: EvalConstraints | undefined, params: ModelParams): number {
  const runCapMs = constraints?.hardTimeLimitMs;
  const baseMs = params.hardTimeoutMs ?? runCapMs ?? params.timeout ?? 600_000;
  return runCapMs != null ? Math.min(baseMs, runCapMs) : baseMs;
}

function buildTimeout(
  constraints: EvalConstraints | undefined,
  params: ModelParams,
  signal: AbortSignal | undefined,
): { controller: AbortController; timeoutId: ReturnType<typeof setTimeout>; timeoutMs: number; cleanup: () => void } {
  const timeoutMs = resolveTimeoutMs(constraints, params);
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(new ModelDeadlineError(timeoutMs)),
    timeoutMs,
  );
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  return { controller, timeoutId, timeoutMs, cleanup: () => signal?.removeEventListener('abort', abort) };
}

function buildMessages(
  config: ModelConfig,
  params: ModelParams,
  systemPrompt: string | undefined,
  userPrompt: string,
  constraints: EvalConstraints | undefined,
  priorMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [],
): { messages: Array<{ role: string; content: string }>; defaultMaxTokens: number } {
  const REASONING_DEFAULT_TOKENS = 32768;
  const NORMAL_DEFAULT_TOKENS = 8192;
  const isReasoningModel = config.reasoningModel === true;

  const DEFAULT_SYSTEM = isReasoningModel
    ? '请直接给出最终答案，禁止输出任何分析过程、思考过程或推理过程。不要解释你的思路，只输出最终结果。'
    : '';
  const REASONING_SUFFIX = isReasoningModel
    ? '\n\nCRITICAL: You are a reasoning model. Your thinking/analysis tokens are SEPARATE from your output. DO NOT put your answer inside reasoning. Always produce the final answer in the content field.'
    : '';

  // The fixed runtime deadline belongs to the evaluator. Progressive prompts
  // already state it in their header; other prompts need no deadline instruction.
  const constraintInstructions = buildConstraintInstructions(constraints?.hardTimeLimitMs === CANDIDATE_QUESTION_TIMEOUT_MS
    ? { ...constraints, hardTimeLimitMs: undefined } : constraints);
  const constraintSuffix = constraintInstructions ? `\n\n${constraintInstructions}` : '';

  const messages: Array<{ role: string; content: string }> = [];
  const effectiveSystem = (systemPrompt || DEFAULT_SYSTEM) + constraintSuffix;
  if (effectiveSystem) {
    messages.push({ role: 'system', content: effectiveSystem + REASONING_SUFFIX });
  }
  messages.push(...priorMessages);
  messages.push({ role: 'user', content: constraintSuffix ? `${userPrompt}${constraintSuffix}` : userPrompt });

  // 运行级 maxTokens 是一次请求的硬上限。题级 token 约束可以进一步收紧预算，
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
    Object.assign(body, params.extra);
  }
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
function extractTokenUsage(chunk: Record<string, unknown>): TokenUsage {
  const u = (chunk.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } };
  const t = (chunk.timings ?? {}) as Record<string, number>;
  const timingsInput = (t.prompt_n ?? 0) + (t.cache_n ?? 0);
  const inputTokens = Math.max(u.prompt_tokens ?? 0, timingsInput);
  const outputTokens = Math.max(u.completion_tokens ?? 0, t.predicted_n ?? 0);
  const details = u.completion_tokens_details;
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
    reasoningTokens: details?.reasoning_tokens, source: 'provider' };
}

function parseNonStreamingResponse(data: Record<string, unknown>, latencyMs: number): ModelResponse {
  const choice = (data.choices as Array<Record<string, unknown>>)?.[0];
  const message = choice?.message as Record<string, unknown> | undefined;

  const reasoningContent = (message?.reasoning_content as string)
    || (message?.reasoning as string)
    || undefined;

  const content = (message?.content as string) || '';
  // Preserve a missing final answer rather than grading internal reasoning as the answer.
  const finalContent = content;
  const finishReason = mapFinishReason(choice?.finish_reason as string);
  return {
    content: finalContent,
    reasoningContent,
    finishReason,
    usage: extractTokenUsage(data),
    latencyMs,
    raw: data,
  };
}

function wrapRequestError(err: unknown): never {
  if (err instanceof Error) {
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
        throw new Error(`Model request failed: ${err.message} (${detail})`);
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
  let lastError: Error | null = null;
  const timeoutMs = resolveTimeoutMs(options.constraints, options.params);
  const deadline = Date.now() + timeoutMs;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // Never turn a user/server cancellation into delayed retry traffic.
    if (options.signal?.aborted) {
      throw options.signal.reason instanceof Error
        ? options.signal.reason
        : new DOMException('Model call cancelled by evaluation controller', 'AbortError');
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new ModelDeadlineError(timeoutMs);
    try {
      return await callModel({ ...options, params: { ...options.params, hardTimeoutMs: remaining } });
    } catch (err) {
      lastError = err as Error;
      if (options.signal?.aborted) throw err;
      // 超时错误不重试：达到 hardTimeLimitMs 仍未返回，说明是"思考拖尾"而非网络抖动，
      // 重试大概率仍会超时，只会成倍浪费时间和占用本地模型队列。
      const isTimeout =
        (err as Error)?.name === 'AbortError'
        || (err as Error & {stopSource?:string})?.stopSource === 'stream_idle'
        || /timed out|timeout/i.test((err as Error)?.message || '');
      if (isTimeout) {
        if (err instanceof ModelDeadlineError) throw new ModelDeadlineError(timeoutMs);
        throw err;
      }
      if (attempt < maxRetries) {
        const delay = Math.min(1000 * 2 ** attempt, 10000, Math.max(0, deadline - Date.now()));
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => { options.signal?.removeEventListener('abort', abort); resolve(); }, delay);
          const abort = () => {
            clearTimeout(timeout);
            options.signal?.removeEventListener('abort', abort);
            reject(options.signal?.reason ?? new DOMException('Model retry cancelled by evaluation controller', 'AbortError'));
          };
          options.signal?.addEventListener('abort', abort, { once: true });
        });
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
    lines.push(`最终答案必须控制在 ${constraints.maxAnswerTokens} 个 token（约 ${Math.round(constraints.maxAnswerTokens * 0.75)} 个汉字或 ${Math.round(constraints.maxAnswerTokens * 3)} 个英文字符）以内。`);
  }
  if (constraints.maxReasoningTokens) {
    lines.push(`思考过程必须控制在 ${constraints.maxReasoningTokens} 个 token 以内，不要过度展开、反复自我确认或输出冗余推理。`);
  }
  if (constraints.hardTimeLimitMs) {
    lines.push(`请在 ${Math.round(constraints.hardTimeLimitMs / 1000)} 秒内完成回答。如果无法在时限内给出完整答案，请直接给出最可能的最终答案。`);
  }

  return lines.join(' ');
}
