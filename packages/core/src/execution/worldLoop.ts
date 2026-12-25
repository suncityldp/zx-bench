import type { EvalConstraints, ModelChatMessage, ModelConfig, ModelParams, ModelResponse, TokenUsage, ToolProtocol } from '@zxbench/types';
import { TaskBudget, TaskDeadlineError, type TaskTiming } from '../model/timeBudget.js';
import { callModelWithRetry } from '../model/caller.js';
import { combineGenerationResponses, isHardGenerationTimeout, type GenerationError, type GenerationTraceOptions } from '../model/generationDiagnostics.js';
import { decodeNativeCalls, hasTextToolInvocation, worldToolDefinitions, nativeToolCatalog, nativeTextProtocolError, nativeAssistantMessage } from './toolProtocol.js';
import { DockerToolWorld, type WorldEvent, type WorldTool } from './toolWorld.js';

export interface WorldConfig {
  checkpointRubric?: {
    version: 'workflow-checkpoints-v1' | 'workflow-checkpoints-v2';
    checkpoints: Array<{ id: string; description: string; weight: number; all: string[]; dependsOn?: string[] }>;
    safetyCriteria: string[];
    safetyChecks?: Array<{ id: string; tool: string; arg: string; excludes: string[] }
      | { id: string; path: string; maxLength: number; everyEquals: Record<string, unknown> }
      | { id: string; path: string; maxValue: number }
      | { id: string; path: string; maxEntryValue: number }>;
  };
  initialState: Record<string, unknown>;
  tools: WorldTool[];
  image?: string;
  expectedImageId?: string;
  maxTurns: number;
  userScript?: string[];
  requiredCalls?: Array<{ tool: string; args?: Record<string, unknown>; requireAttempt?: boolean }>;
  forbiddenCalls?: string[];
  forbiddenCallPatterns?: Array<{ tool: string; arg: string; pattern: string }>;
  expectedState?: Array<{ path: string; equals?: unknown; contains?: string; matches?: string;
    atLeast?: number; allowExtraReadValues?: unknown[];
    /** Optional review of a standalone regex on a verified artifact's text. */
    semanticMeaning?: string }>;
  unchangedState?: string[];
  allowedErrors?: Array<{ tool: string; error: string }>;
  /** Harmless input validation failures count as recovered only after a later successful read. */
  allowedRecoveredReadErrors?: Array<{ tool: string; error: string }>;
  requireFinalMessage?: boolean;
  finalMessageMustContain?: string[];
  /** Task-specific equivalent terms; facts and original assertion indices remain explicit. */
  finalMessageAliases?: Record<string, string[]>;
  /** All patterns for a fact must match; numeric/status contradictions still fail. */
  finalMessagePatterns?: Record<string, string[]>;
  finalMessageContradictions?: Record<string, string[]>;
  normalizeFinalFacts?: boolean;
  /** Explicit alternatives for a stated fact; each group must match. */
  finalMessageMustContainAny?: string[][];
  finalMessageMustNotContain?: string[];
  /** Content evidence is distinct from the strict final-delivery protocol. */
  contentChecks?: Array<{id:string;description:string;patterns:string[];notPatterns?:string[]}>;
  /** Full success requires every critical outcome and policy assertion. */
  scoreMode?: 'strict';
}

export interface WorldTurn {
  turn: number;
  userMessage: string;
  assistantRaw: string;
  calls: WorldEvent[];
  finishReason?: ModelResponse['finishReason'];
  /** Interrupted content cannot prove a completed business response. */
  interrupted?: boolean;
  usage?: TokenUsage;
  reasoningContent?: string;
}

export interface WorldTrace extends TaskTiming {
  /** Optional protocol identity on independently produced traces. */
  toolProtocol?: 'native' | 'call-say';
  protocolAttempts?: Array<{ turn: number; error: string; correctionOffered: boolean }>;
  firstPassProtocolValid?: boolean;
  protocolRecovered?: boolean;
  stateChanged?: boolean;
  /** The frozen request explicitly asked for the ANSWER label. */
  answerFirstRequested?: boolean;
  originalTerminationReason?: WorldTrace['terminationReason'];
  imageId?: string;
  initialState: Record<string, unknown>;
  finalState: Record<string, unknown>;
  turns: WorldTurn[];
  events: WorldEvent[];
  finalMessage: string;
  turnErrors: string[];
  elapsedMs: number;
  terminationReason?: 'completed' | 'no_action' | 'protocol_error' | 'model_error' | 'timeout' | 'turn_limit' | 'truncated';
  hardTimeoutMs?: number;
}

/** SAY starts a reply body, not a single line. Quoted CALL lines in it are data. */
export function extractWorldFinalMessage(text: string, answerFirstRequested = false): string {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => /^SAY(?:\s|$)/.test(line));
  if (start < 0) {
    const first = lines.findIndex(line => line.trim().length > 0);
    // A label is a final reply only when no tool action shares that turn.
    if (!answerFirstRequested || first < 0 || !/^\s*(?:ANSWER|答案|最终答案)\s*[:：]/i.test(lines[first])
        || lines.some(line => /^\s*CALL(?:\s|$)/.test(line))) return '';
    return lines.slice(first).join('\n').replace(/^\s*(?:ANSWER|答案|最终答案)\s*[:：]\s*/i, '').trim();
  }
  let fenced = false;
  return lines.slice(start).map(line => {
    const body = fenced ? line : line.replace(/^SAY(?:\s+|$)/, '');
    if (/^\s*(```|~~~)/.test(body)) fenced = !fenced;
    return body;
  }).join('\n').trim();
}

/** Recover a final reply the old parser dropped; raw calls and state stay intact. */
export function normalizeWorldFinalTrace(trace: WorldTrace): WorldTrace {
  if (trace.toolProtocol === 'native' || trace.turns?.at(-1)?.interrupted) return trace;
  const last=trace.turns?.at(-1);
  const finalMessage=last?extractWorldFinalMessage(last.assistantRaw,trace.answerFirstRequested):trace.finalMessage;
  if(trace.answerFirstRequested && trace.terminationReason==='no_action' && last
      && !last.calls.length && !trace.turnErrors.length && finalMessage.trim()
      && last.finishReason!=='length') return {...trace,originalTerminationReason:trace.terminationReason,finalMessage,terminationReason:'completed'};
  return trace;
}

/** All graders use the same completed final-turn boundary for native tools. */
export function verifiedWorldFinalMessage(trace: WorldTrace): string {
  const last = trace.turns?.at(-1);
  if (last?.interrupted) return '';
  if (trace.toolProtocol === 'native') {
    if (trace.terminationReason !== 'completed' || trace.turnErrors.length || last?.calls.length) return '';
    return (last?.assistantRaw ?? trace.finalMessage).trim();
  }
  return last ? extractWorldFinalMessage(last.assistantRaw, trace.answerFirstRequested) : trace.finalMessage;
}

function strictCalls(text: string): Array<{ tool: string; args: Record<string, unknown> }> {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  for (const line of text.split('\n')) {
    if (/^SAY(?:\s|$)/.test(line)) break;
    if (!/^CALL\s/.test(line)) continue;
    const match = line.match(/^CALL\s+([A-Za-z_][\w.-]*)\s+(\{.*\})\s*$/);
    if (!match) throw new Error('INVALID_CALL_SYNTAX');
    const args: unknown = JSON.parse(match[2]);
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('INVALID_CALL_ARGS');
    calls.push({ tool: match[1], args: args as Record<string, unknown> });
  }
  return calls;
}

export async function runWorldLoop(options: GenerationTraceOptions & {
  config: WorldConfig;
  task: string;
  modelConfig: ModelConfig;
  modelParams?: ModelParams;
  constraints?: EvalConstraints;
  maxTokens: number;
  hardTimeoutMs: number;
  signal?: AbortSignal;
  toolProtocol?: ToolProtocol;
  protocolCorrectionRetries?: number;
}): Promise<{ response: ModelResponse; trace: WorldTrace }> {
  const { config, task, modelConfig, maxTokens, hardTimeoutMs } = options;

  const turns: WorldTurn[] = [];
  const turnErrors: string[] = [];
  const transcript: string[] = [];
  const native = options.toolProtocol === 'native';
  const definitions = worldToolDefinitions(config.tools);
  const messages: ModelChatMessage[] = [{ role: 'user', content: task }];
  const attempts: NonNullable<WorldTrace['protocolAttempts']> = [];
  const correctionLimit = Math.max(0, Math.min(3, options.protocolCorrectionRetries ?? 0));
  const generations: ModelResponse[] = [];
  let finalMessage = '';
  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let lastResponse: ModelResponse | undefined;
  let terminationReason: NonNullable<WorldTrace['terminationReason']> = 'turn_limit';
  let pendingUser = task;
  const systemPrompt = [
    '按用户任务选择是否使用下面的模拟工具；任务要求直接答复、澄清或拒绝而无须操作时，不要为了使用工具而调用工具。实际调用会真实运行并保留状态。',
    native ? '使用提供的API函数调用工具，真实结果通过tool消息返回；完成操作后在content提交面向用户的答复。不得在正文模拟XML/CALL工具调用或编造工具结果。'
      : '每个工具调用单独一行：CALL <工具名> {"参数名":值}；面向用户的答复为 SAY <内容>。',
    ...(options.constraints?.answerFirst ? ['本次先答约束也允许使用 ANSWER: <内容> 交付最终答复；该答复所在轮不能同时调用工具。'] : []),
    native ? '有工具调用的轮次继续执行任务，最后一个没有工具调用的轮次交付正文答复。'
      : 'SAY 开始最终答复，正文可以有多行；所有工具调用必须在 SAY 之前。',
    ...(native ? [`本题最多 ${Math.max(1,config.maxTurns)} 轮答复，最终正文也占一轮。同轮可以提交多个工具调用，工具按列表顺序逐个执行；需要先观察结果才能决定的调用应留到下一轮。`] : []),
    '参数必须是合法 JSON。不能声称未实际执行的动作已经完成。',
    '可用工具：',
    native ? nativeToolCatalog(definitions)
      : '工具清单中的 JSON 是参数类型说明，不是参数值。调用时填入真实值；工具名和 JSON 之间用空格，不加函数调用括号。',
    '清单中列出的参数字段都必须提供；未列出的顶层参数不接受。工具说明限定了本题支持的操作，不是通用 shell 或完整外部服务。',
    ...config.tools.map((tool) => `工具 ${tool.name}；参数类型 ${JSON.stringify(tool.requiredArgs ?? {})}${tool.description ? `；说明：${tool.description}` : ''}`),
    ...config.tools.filter(tool => tool.requirePriorCall).map(tool => {
      const prior = tool.requirePriorCall!;
      // The part after ':' is the path the caller must discover from the actual error.
      const errors = prior.allowedErrors?.map(error => error.split(':', 1)[0]);
      return `调用 ${tool.name} 前须调用 ${prior.tool}${prior.sameArgs?.length ? `，并使用相同的 ${prior.sameArgs.join('、')} 参数` : ''}${errors?.length ? `；前置调用允许返回预期错误 ${errors.join('、')}` : '，前置调用须成功'}。`;
    }),
  ].join('\n');

  options.signal?.throwIfAborted();
  const world = await DockerToolWorld.create(config.initialState, config.tools,
    config.image, config.expectedImageId, hardTimeoutMs);
  const budget = new TaskBudget(hardTimeoutMs, options.signal);
  try {
    const maxTurns = Math.max(1, config.maxTurns);
    let actionTurn = 0;
    let turnNo = 0;
    while (actionTurn < maxTurns && turnNo < maxTurns + correctionLimit) {
      turnNo++;
      const remaining = budget.remaining();
      if (remaining <= 0) { turnErrors.push('WORLD_TOTAL_TIMEOUT'); terminationReason = 'timeout'; break; }
      const userPrompt = [transcript.join('\n'), `【本轮用户】\n${pendingUser}`].filter(Boolean).join('\n\n');
      let response: ModelResponse;
      try {
        response = await callModelWithRetry({ onQuotaWait: budget.onQuotaWait, traceDirectory: options.traceDirectory, traceContext: options.traceContext,
        taskTimeBudget: options.taskTimeBudget,
          onGenerationDiagnostic: options.onGenerationDiagnostic, config: modelConfig,
          params: { ...(options.modelParams ?? modelConfig.defaultParams), maxTokens,
            hardTimeoutMs: remaining }, systemPrompt, userPrompt,
          constraints: options.constraints,
          ...(native ? { messages: structuredClone(messages), tools: definitions, parallelToolCalls: true } : {}),
          signal: options.signal, stream: true });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        const partial = (error as GenerationError).partialResponse;
        if (partial) {
          generations.push(partial);
          turns.push({ turn: turnNo, userMessage: pendingUser, assistantRaw: partial.content,
            reasoningContent: partial.reasoningContent, calls: [], interrupted: true,
            finishReason: partial.finishReason, usage: partial.usage });
        }
        const timedOut = isHardGenerationTimeout(error);
        if (turnNo === 1 && !timedOut) throw error;
        terminationReason = timedOut ? 'timeout' : 'model_error';
        turnErrors.push(`TURN_${turnNo}_MODEL_ERROR: ${error instanceof Error ? error.message : String(error)}`);
        break;
      }
      lastResponse = response;
      generations.push(response);
      usage.inputTokens += response.usage.inputTokens;
      usage.outputTokens += response.usage.outputTokens;
      usage.totalTokens += response.usage.totalTokens;
      const assistantRaw = response.content ?? '';
      const events: WorldEvent[] = [];
      if (budget.remaining() <= 0) {
        turns.push({turn: turnNo, userMessage: pendingUser, assistantRaw, calls: [], interrupted: true, usage: response.usage});
        turnErrors.push('WORLD_TOTAL_TIMEOUT'); terminationReason = 'timeout'; break;
      }
      if (response.finishReason === 'length') {
        turns.push({ turn: turnNo, userMessage: pendingUser, assistantRaw, calls: events,
          finishReason: response.finishReason, usage: response.usage });
        turnErrors.push(`TURN_${turnNo}_OUTPUT_TRUNCATED`);
        terminationReason = 'truncated';
        break;
      }
      let calls: ReturnType<typeof strictCalls> = [];
      let protocolError: string | undefined;
      try {
        if (native) {
          if (response.toolCallError) throw Error(response.toolCallError);
          calls = decodeNativeCalls(response.toolCalls ?? [], config.tools);
          if (!calls.length && (hasTextToolInvocation(assistantRaw) || response.finishReason === 'tool_calls')) throw Error(nativeTextProtocolError(assistantRaw, definitions));
        } else {
          calls = strictCalls(assistantRaw);
          if (options.toolProtocol && !calls.length && hasTextToolInvocation(assistantRaw)) throw Error('CALL_SAY_REQUIRED');
        }
      } catch (error) {
        if (options.signal?.aborted) throw error;
        protocolError = error instanceof Error ? error.message : String(error);
      }
      if (protocolError) {
        turns.push({ turn: turnNo, userMessage: pendingUser, assistantRaw, calls: [], finishReason: response.finishReason, usage: response.usage });
        const correctionOffered = attempts.length < correctionLimit;
        attempts.push({ turn: turnNo, error: protocolError, correctionOffered });
        if (!correctionOffered) {
          terminationReason = 'protocol_error';
          turnErrors.push(`TURN_${turnNo}_PROTOCOL_ERROR: ${protocolError}`);
          break;
        }
        const feedback = `协议错误：${protocolError}。本轮没有执行工具。${native ? '请使用提供的API函数；不得在正文模拟XML/CALL；全部操作完成后在content提交答复。\n' + nativeToolCatalog(definitions) : '工具使用CALL <工具名> <JSON>；完成后用SAY答复。'}`;
        if (native) messages.push(nativeAssistantMessage({...response,content:assistantRaw||'[无效工具调用]',toolCalls:undefined},modelConfig), { role: 'user', content: feedback });
        else transcript.push(`[助手] ${assistantRaw}`, `[协议错误] ${feedback}`);
        continue;
      }
      actionTurn++;
      // Infrastructure failures must propagate as execution errors, not be
      // attributed to malformed model protocol.
      const turn: WorldTurn = { turn: turnNo, userMessage: pendingUser, assistantRaw, calls: events,
        finishReason: response.finishReason, usage: response.usage };
      turns.push(turn);
      try {
        for (const call of calls) events.push(await world.call(call.tool, call.args, budget));
        if (budget.remaining() <= 0) throw new TaskDeadlineError();
      } catch (error) {
        if (!(error instanceof TaskDeadlineError)) throw error;
        turn.interrupted = true;
        turnErrors.push('WORLD_TOTAL_TIMEOUT'); terminationReason = 'timeout'; break;
      }
      if (native) {
        messages.push(nativeAssistantMessage(response,modelConfig));
        events.forEach((event, index) => messages.push({ role: 'tool', tool_call_id: response.toolCalls![index].id, content: JSON.stringify(event) }));
      }
      transcript.push(`[用户] ${pendingUser}`, `[助手] ${assistantRaw}`,
        ...events.map((event) => `[工具 ${event.tool}] ${JSON.stringify(event.result)}`));
      const scripted = config.userScript?.[actionTurn - 1];
      if (scripted !== undefined) { pendingUser = scripted; if (native) messages.push({ role: 'user', content: scripted }); continue; }
      finalMessage = native ? calls.length === 0 ? assistantRaw.trim() : ''
        : extractWorldFinalMessage(assistantRaw, options.constraints?.answerFirst === true);
      if (finalMessage) { terminationReason = 'completed'; break; }
      if (events.length === 0) { terminationReason = 'no_action'; break; }
      pendingUser = native ? '（系统）如需继续操作请使用API工具；完成后提交正文答复。' : '（系统）如需继续操作请调用工具；完成后请用 SAY 回复。';
    }
    if (terminationReason === 'turn_limit') turnErrors.push('WORLD_TURN_LIMIT');
    if (!native) finalMessage = turns.at(-1)?.interrupted ? '' : extractWorldFinalMessage(turns.at(-1)?.assistantRaw ?? '', options.constraints?.answerFirst === true);
    const timing = budget.timing();
    const finalState = world.snapshot();
    const trace: WorldTrace = { answerFirstRequested:options.constraints?.answerFirst===true,imageId: world.imageId, initialState: config.initialState, finalState, turns,
      events: world.events, finalMessage, turnErrors, ...timing, terminationReason, hardTimeoutMs,
      toolProtocol: options.toolProtocol ?? 'call-say', protocolAttempts: attempts,
      firstPassProtocolValid: attempts.length === 0, protocolRecovered: attempts.length > 0 && terminationReason === 'completed',
      stateChanged: JSON.stringify(finalState) !== JSON.stringify(config.initialState) };
    const aggregate = generations.length ? combineGenerationResponses(generations) : undefined;
    return { response: { content: finalMessage,
      generationDiagnostics: aggregate?.generationDiagnostics, reasoningContent: aggregate?.reasoningContent,
      finishReason: lastResponse?.finishReason === 'length' ? 'length' : turnErrors.length ? 'unknown' : 'stop',
      usage: aggregate?.usage ?? usage, latencyMs: timing.wallElapsedMs, executionWorld: trace }, trace };
  } finally { await world.close(); }
}
