import type { EvalConstraints, ModelConfig, ModelParams, ModelResponse, TokenUsage, ToolProtocol, ModelChatMessage } from '@zxbench/types';
import {decodeNativeCalls,worldToolDefinitions,hasTextToolInvocation,nativeToolCatalog,nativeTextProtocolError,nativeAssistantMessage} from './toolProtocol.js';
import { TaskBudget, TaskDeadlineError, type TaskTiming } from '../model/timeBudget.js';
import { callModelWithRetry } from '../model/caller.js';
import { combineGenerationResponses, isHardGenerationTimeout, type GenerationError, type GenerationTraceOptions } from '../model/generationDiagnostics.js';
import { DockerSession, type SessionFile } from './sessionRunner.js';
import {execFilesystemAuditedScript, type FilesystemEvent, type FilesystemPolicy} from './filesystemAudit.js';
import type {ExecutionEvent, RequiredExecution} from '../evaluators/requiredExecution.js';
import type {BinaryArtifactReceipt,BinaryArtifactDerivation} from './binaryArtifacts.js';

export interface ShellConfig {
  files: SessionFile[];
  answer: string | number;
  maxTurns: number;
  image?: string;
  expectedImageId?: string;
  minCommands?: number;
  maxCommandsPerTurn?: number;
  /** Trusted fixture construction, completed before the model sees the workspace. */
  setupCommands?: string[];
  investigationPolicy?: {version: 'kernel-evidence-v2'; filesystem?: FilesystemPolicy; requiredExecutions?: RequiredExecution[]};
}

export interface ShellEvent {
  filesystemEvents?: FilesystemEvent[];
  executionEvents?: ExecutionEvent[];
  turn: number;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  outputLimitExceeded: boolean;
}

export interface ShellTrace extends TaskTiming {
  artifactExport?:BinaryArtifactReceipt;
  toolProtocol?:ToolProtocol;
  protocolAttempts?:Array<{turn:number;error:string;correctionOffered:boolean}>;
  firstPassProtocolValid?:boolean;
  protocolRecovered?:boolean;
  imageId?: string;
  turns: Array<{ turn: number; assistantRaw: string; events: ShellEvent[];
    finishReason?: ModelResponse['finishReason']; usage?: TokenUsage; interrupted?: boolean; reasoningContent?: string }>;
  events: ShellEvent[];
  answer: string;
  errors: string[];
  elapsedMs: number;
  terminationReason?: 'completed' | 'no_action' | 'protocol_error' | 'model_error' | 'timeout' | 'tool_timeout' | 'tool_output_limit' | 'turn_limit' | 'truncated';
  hardTimeoutMs?: number;
}

export async function runShellLoop(options: GenerationTraceOptions & { config: ShellConfig; task: string; modelConfig: ModelConfig;
  modelParams?: ModelParams; constraints?: EvalConstraints;
  maxTokens: number; hardTimeoutMs: number; signal?: AbortSignal; toolProtocol?:ToolProtocol; protocolCorrectionRetries?:number;
  /** Host-owned opt-in export destination; never accepted from candidate tool arguments. */
  artifactExport?:{paths:string[];directory:string;derivedFrom?:BinaryArtifactDerivation} }): Promise<ModelResponse> {
  const { config } = options;
  const maxCommandsPerTurn = Math.max(1, Math.min(config.maxCommandsPerTurn ?? 4, 8));
  const native=options.toolProtocol==='native', messages:ModelChatMessage[]=[{role:'user',content:options.task}];
  const tool={name:'terminal',kind:'script' as const,path:'',requiredArgs:{command:'string' as const},description:'在隔离工作区执行真实POSIX shell命令，返回stdout、stderr和退出码。'};
  const definitions=worldToolDefinitions([tool]);
  const attempts:NonNullable<ShellTrace['protocolAttempts']>=[];
  const correctionLimit=Math.max(0,Math.min(1,options.protocolCorrectionRetries??0));
  options.signal?.throwIfAborted();
  const session = await DockerSession.create({ image: config.image ?? 'python:3.12-alpine',
    expectedImageId: config.expectedImageId,
    files: config.files, timeoutMs: options.hardTimeoutMs, maxOutputBytes: 262_144 });
  try {
    for (const command of config.setupCommands ?? []) {
      options.signal?.throwIfAborted();
      const result = await session.exec(command);
      if (result.exitCode !== 0 || result.timedOut || result.outputLimitExceeded) {
        throw new Error(`Shell fixture setup failed: ${result.stderr.slice(0, 500)}`);
      }
    }
  } catch (error) { await session.close(); throw error; }
  const budget = new TaskBudget(options.hardTimeoutMs, options.signal);
  const turns: ShellTrace['turns'] = [];
  const events: ShellEvent[] = [];
  const errors: string[] = [];
  const transcript: string[] = [];
  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let answer = '';
  let terminationReason: NonNullable<ShellTrace['terminationReason']> = 'turn_limit';
  let lastResponse: ModelResponse | undefined;
  const generations: ModelResponse[] = [];
  try {
    for (let turn = 1; turn <= Math.max(1, Math.min(config.maxTurns, 10)); turn++) {
      const remaining = budget.remaining();
      if (remaining <= 0) { errors.push('SHELL_TOTAL_TIMEOUT'); terminationReason = 'timeout'; break; }
      let response: ModelResponse;
      try { response = await callModelWithRetry({ onQuotaWait: budget.onQuotaWait, traceDirectory: options.traceDirectory, traceContext: options.traceContext,
        taskTimeBudget: options.taskTimeBudget,
        onGenerationDiagnostic: options.onGenerationDiagnostic, config: options.modelConfig,
        params: { ...(options.modelParams ?? options.modelConfig.defaultParams),
          maxTokens: options.maxTokens, hardTimeoutMs: remaining },
        constraints: options.constraints,
        systemPrompt: [
          native?'你在隔离的Linux工作区调查用户的问题。调用API函数执行命令，工具结果通过tool消息返回。\n'+nativeToolCatalog(definitions):'你在隔离的 Linux 工作区调查用户的问题。需要查看环境时，每行输出 SHELL <命令>。',
          `每轮最多 ${maxCommandsPerTurn} 条命令。命令会真实执行，下一轮会收到原始 stdout、stderr 和退出码。`,
          native?'调查完成后在content提交答案；可以使用ANSWER:前缀。不能在正文中模拟XML/SHELL工具调用，也不能编造工具结果。':'调查完成后单独输出一行 ANSWER: <答案>。不要声称没有执行过的检查已经完成。',
        ].join('\n'),
        userPrompt: [options.task, ...transcript].join('\n\n'),
        ...(native?{messages:structuredClone(messages),tools:definitions}:{}), signal: options.signal, stream: true });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        const partial = (error as GenerationError).partialResponse;
        if (partial) {
          generations.push(partial);
          turns.push({ turn, assistantRaw: partial.content, reasoningContent: partial.reasoningContent,
            events: [], interrupted: true, finishReason: partial.finishReason, usage: partial.usage });
        }
        const timedOut = isHardGenerationTimeout(error);
        if (turn === 1 && !timedOut) throw error;
        errors.push(`TURN_${turn}_MODEL_ERROR: ${String(error)}`);
        terminationReason = timedOut ? 'timeout' : 'model_error';
        break;
      }
      lastResponse = response;
      generations.push(response);
      usage.inputTokens += response.usage.inputTokens;
      usage.outputTokens += response.usage.outputTokens;
      usage.totalTokens += response.usage.totalTokens;
      const raw = response.content ?? '';
      if (budget.remaining() <= 0) {
        turns.push({turn, assistantRaw: raw, events: [], interrupted: true, usage: response.usage});
        errors.push('SHELL_TOTAL_TIMEOUT'); terminationReason = 'timeout'; break;
      }
      if (response.finishReason === 'length') {
        turns.push({ turn, assistantRaw: raw, events: [], finishReason: response.finishReason, usage: response.usage });
        errors.push(`TURN_${turn}_OUTPUT_TRUNCATED`); terminationReason = 'truncated'; break;
      }
      let commands = raw.split('\n').filter((line) => /^SHELL\s+/.test(line))
        .map((line) => line.replace(/^SHELL\s+/, '').trim()).filter(Boolean);
      let protocolError:string|undefined;
      try {
        if(native) {
          if(response.toolCallError)throw Error(response.toolCallError);
          commands=decodeNativeCalls(response.toolCalls??[],[tool]).map(c=>String(c.args.command));
          if(!commands.length&&(hasTextToolInvocation(raw)||/^SHELL\s+/m.test(raw)||response.finishReason==='tool_calls'))throw Error(nativeTextProtocolError(raw,definitions));
        } else if(options.toolProtocol && hasTextToolInvocation(raw)&&!commands.length)throw Error('SHELL_PROTOCOL_REQUIRED');
        if(commands.length>maxCommandsPerTurn)throw Error('TOO_MANY_COMMANDS');
      } catch(error) {protocolError=String(error);}
      if (protocolError) {
        turns.push({ turn, assistantRaw: raw, events: [], finishReason: response.finishReason, usage: response.usage });
        const offered=attempts.length<correctionLimit&&turn<config.maxTurns;
        attempts.push({turn,error:protocolError,correctionOffered:offered});
        if(!offered){errors.push(`TURN_${turn}_PROTOCOL_ERROR: ${protocolError}`);terminationReason='protocol_error';break;}
        const feedback=`协议错误：${protocolError}。本轮没有执行命令。${native?'请使用提供的API函数；不得在正文模拟XML/SHELL；完成后提交正文答案。\n'+nativeToolCatalog(definitions):'每行使用SHELL <命令>；完成后ANSWER: <答案>。'}`;
        if(native)messages.push(nativeAssistantMessage({...response,content:raw||'[无效工具调用]',toolCalls:undefined},options.modelConfig),{role:'user',content:feedback});
        else transcript.push(`[助手] ${raw}`,`[协议错误] ${feedback}`);
        continue;
      }
      const turnEvents: ShellEvent[] = [];
      const current: ShellTrace['turns'][number] = {turn, assistantRaw: raw, events: turnEvents, finishReason: response.finishReason, usage: response.usage};
      turns.push(current);
      try {
        for (const command of commands) {
          const result: Awaited<ReturnType<DockerSession['exec']>> & {filesystemEvents?:FilesystemEvent[];executionEvents?:ExecutionEvent[]} = config.investigationPolicy ? await execFilesystemAuditedScript(session, command, 'sh', budget) : await session.exec(command, budget);
          const event: ShellEvent = { turn, command, stdout: result.stdout, stderr: result.stderr,
            exitCode: result.exitCode, timedOut: result.timedOut,
            outputLimitExceeded: result.outputLimitExceeded,
            ...('filesystemEvents' in result ? {filesystemEvents: result.filesystemEvents, executionEvents: result.executionEvents} : {}) };
          events.push(event);
          turnEvents.push(event);
          transcript.push(`[第 ${turn} 轮命令] ${command}\n[退出码] ${result.exitCode}\n[stdout]\n${result.stdout}\n[stderr]\n${result.stderr}`);
          if (result.timedOut || result.outputLimitExceeded) { errors.push(`TURN_${turn}_EXECUTION_LIMIT`); break; }
        }
        if (!errors.length && budget.remaining() <= 0) throw new TaskDeadlineError();
      } catch (error) {
        if (!(error instanceof TaskDeadlineError)) throw error;
        current.interrupted = true;
        errors.push('SHELL_TOTAL_TIMEOUT'); terminationReason = 'timeout'; break;
      }
      if(native) {
        messages.push(nativeAssistantMessage(response,options.modelConfig));
        turnEvents.forEach((event,index)=>messages.push({role:'tool',tool_call_id:response.toolCalls![index].id,content:JSON.stringify(event)}));
      }
      answer = native ? commands.length===0?raw.replace(/^ANSWER:\s*/,'').trim():''
        :raw.split('\n').find((line) => /^ANSWER:\s*/.test(line))?.replace(/^ANSWER:\s*/, '').trim() ?? '';
      if (errors.length) { terminationReason = turnEvents.some(e => e.timedOut) ? 'tool_timeout' : turnEvents.some(e => e.outputLimitExceeded) ? 'tool_output_limit' : 'protocol_error'; answer = ''; break; }
      if (answer) { terminationReason = 'completed'; break; }
      if (commands.length === 0) { terminationReason = 'no_action'; break; }
    }
    if (terminationReason === 'turn_limit') errors.push('SHELL_TURN_LIMIT');
    const timing = budget.timing();
    const artifactExport=options.artifactExport && !['timeout','tool_timeout','tool_output_limit'].includes(terminationReason)?session.exportBinaryArtifacts(options.artifactExport.paths,options.artifactExport.directory,options.artifactExport.derivedFrom):undefined;
    const trace: ShellTrace = { imageId: session.imageId, turns, events, answer, errors, ...timing,
      ...(artifactExport?{artifactExport}:{}),
      terminationReason, hardTimeoutMs: options.hardTimeoutMs,toolProtocol:options.toolProtocol??'call-say',protocolAttempts:attempts,
      firstPassProtocolValid:!attempts.length,protocolRecovered:attempts.length>0&&terminationReason==='completed' };
    const aggregate = generations.length ? combineGenerationResponses(generations) : undefined;
    return { content: answer, generationDiagnostics: aggregate?.generationDiagnostics, reasoningContent: aggregate?.reasoningContent,
      finishReason: lastResponse?.finishReason === 'length' ? 'length' : errors.length ? 'unknown' : 'stop', usage: aggregate?.usage ?? usage,
      latencyMs: timing.wallElapsedMs, shellLoop: trace };
  } finally { await session.close(); }
}
