import { requestWireEvidence } from './requestEvidence.js';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import type { GenerationDiagnostics, ModelResponse, ModelToolCall, TokenUsage, RepetitionEvidence, ModelParams, EvalConstraints, ModelChatMessage } from '@zxbench/types';

/** Exact repetition is evidence for review, never a grading rule or a stop condition. */
export function findRepeatedSuffix(text: string, channel: 'reasoning' | 'answer'): RepetitionEvidence | undefined {
  const tail = text.slice(-16_384);
  if (tail.length < 512) return;
  for (let period = 8; period <= Math.min(2048, Math.floor(tail.length / 6)); period++) {
    const block = tail.slice(-period);
    let count = 1;
    while ((count + 1) * period <= tail.length && tail.slice(-(count + 1) * period, -count * period) === block) count++;
    if (count < 6 || count * period < 512) continue;
    if (new Set(block.replace(/\s/g, '')).size < 4 || !/[\p{L}]/u.test(block)) continue;
    return { channel, periodChars: period, repetitions: count,
      startChar: text.length - count * period, endChar: text.length, sample: block.slice(0, 160),
      kind: 'suspected_exact_repetition' };
  }
  return undefined;
}

export interface GenerationTraceOptions {
  /** Exact serialized API body only; headers and credentials are never passed. */
  onRequestBody?: (serialized: string) => void;
  /** Frozen task-level limits, distinct from a loop's remaining call allowance. */
  taskTimeBudget?: { scenarioLimitMs: number | null; effectiveTaskLimitMs: number; declaredRunLimitMs: number | null };

  /** Omit for durable local tracing; false is useful for tests/embedding. No prompts or credentials are logged. */
  traceDirectory?: string | false;
  traceContext?: { runId?: string; scenarioId?: string; role?: 'candidate' | 'judge' };
  onGenerationDiagnostic?: (diagnostic: GenerationDiagnostics) => void;
}

export class GenerationRecorder {
  content = '';
  reasoningContent = '';
  usage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  inputMeasured = false;
  outputMeasured = false;
  toolCalls: ModelToolCall[] = [];
  diagnostics: GenerationDiagnostics;
  private file?: string;
  private pending: Array<{ channel: 'reasoning' | 'answer'; text: string; elapsedMs: number }> = [];
  private flushedAt = 0;
  private pendingChars = 0;
  private scanTail = {answer:'', reasoning:''};
  private usageWrittenAt?: number;
  private scanned = { reasoning: 0, answer: 0 };
  private boundaryTail = {reasoning:'',answer:''};
  private boundaryCount = {reasoning:0,answer:0};
  private toolWrittenAt=0;
  private options: GenerationTraceOptions;
  constructor(model: string, options: GenerationTraceOptions = {}) {
    this.options = options;
    this.diagnostics = { version: 1, callId: randomUUID(), model, startedAt: new Date().toISOString(),
      startedAtMs: Date.now(), stopSource: 'pending', phase: 'awaiting_headers', usageStatus: 'unknown',
      observedChars: { reasoning: 0, answer: 0 }, observedNonWhitespaceChars: {reasoning:0,answer:0},
      outputSignals: [], repetitions: [], ...options.traceContext };
    if (options.traceDirectory !== false && (options.traceDirectory != null || process.env.ZXB_GENERATION_TRACE_DIR !== 'off')) {
      const directory = resolve(options.traceDirectory ?? process.env.ZXB_GENERATION_TRACE_DIR ?? 'data/generation-traces');
      this.file = join(directory, `${this.diagnostics.callId}.jsonl`);
      try { mkdirSync(directory, { recursive: true }); this.diagnostics.traceFile = this.file; }
      catch (error) { this.failJournal(error); }
    }
    this.write({ event: 'start', diagnostic: this.diagnostics });
    if (this.diagnostics.journalError) this.notify();
  }
  timeBudget(budget: NonNullable<GenerationDiagnostics['timeBudget']>) {
    this.diagnostics.timeBudget = { ...budget, ...this.options.taskTimeBudget };
    this.write({ event: 'time_budget', budget: this.diagnostics.timeBudget });
  }
  private elapsed() { return Date.now() - this.diagnostics.startedAtMs; }
  request(serialized: string, params?: ModelParams, constraints?: EvalConstraints,
    expectedMessages?: readonly ModelChatMessage[]): string {
    const requests = this.diagnostics.requests ??= [];
    const previous = requests.at(-1);
    const requestConstraints = constraints ?? (!params && previous?.reasoning.budgetTokens != null
      ? {maxReasoningTokens: previous.reasoning.budgetTokens} : undefined);
    const evidence = requestWireEvidence(serialized, params ?? { outputLimitPolicy: previous?.outputPolicy }, requestConstraints, requests.length + 1, expectedMessages);
    if (!params && previous) { evidence.policySource = previous.policySource; evidence.reasoning = previous.reasoning; }
    requests.push(evidence);
    this.options.onRequestBody?.(serialized);
    this.write({ event: 'request', evidence });
    return serialized;
  }
  headers(response: Response) {
    const relayId = response.headers?.get?.('x-zxbench-relay-request-id');
    const relayHash = response.headers?.get?.('x-zxbench-forwarded-request-sha256');
    if (relayId && /^[a-f0-9-]{36}$/i.test(relayId) && relayHash && /^[a-f0-9]{64}$/i.test(relayHash)) {
      this.diagnostics.relayEvidence = { requestId: relayId, forwardedSha256: relayHash, reportedBy: 'relay' };
      const request = this.diagnostics.requests?.at(-1);
      if (request) request.relay = this.diagnostics.relayEvidence;
    }
    this.diagnostics.headersMs = this.elapsed();
    this.diagnostics.phase = 'awaiting_generated_text';
    this.diagnostics.httpStatus = response.status;
    this.diagnostics.providerRequestId = response.headers?.get?.('x-request-id') ?? response.headers?.get?.('request-id') ?? undefined;
    this.write({ event: 'headers', elapsedMs: this.elapsed(), status: response.status, providerRequestId: this.diagnostics.providerRequestId });
  }
  providerId(id: unknown) { if (typeof id === 'string') this.diagnostics.providerResponseId = id; }
  providerFingerprint(value: unknown) { if(typeof value==='string')this.diagnostics.providerFingerprint=value; }
  observeTools(calls:ModelToolCall[]) {
    // Snapshot the mutable envelopes, share immutable strings. structuredClone
    // would serialize the whole growing argument on every streamed fragment.
    this.toolCalls=calls.map(call=>({...call,function:{...call.function}}));
    this.diagnostics.observedToolArgumentChars=calls.reduce((n,c)=>n+c.function.arguments.length,0);
    if(Date.now()-this.toolWrittenAt>=2000) {
      this.write({event:'tool_calls',elapsedMs:this.elapsed(),toolCalls:this.toolCalls});this.toolWrittenAt=Date.now();
    }
  }
  observe(channel: 'reasoning' | 'answer', text: string) {
    if (channel === 'reasoning') this.reasoningContent += text; else this.content += text;
    const elapsedMs = this.elapsed();
    this.diagnostics.firstTextMs ??= elapsedMs;
    if (channel === 'reasoning') { this.diagnostics.firstReasoningMs ??= elapsedMs; this.diagnostics.lastReasoningMs = elapsedMs; }
    else { this.diagnostics.firstAnswerMs ??= elapsedMs; this.diagnostics.lastAnswerMs = elapsedMs; }
    this.diagnostics.lastTextMs = elapsedMs;
    this.diagnostics.phase = channel;
    const full = channel === 'reasoning' ? this.reasoningContent : this.content;
    this.diagnostics.observedChars[channel] = full.length;
    this.diagnostics.observedNonWhitespaceChars![channel] += text.replace(/\s/g,'').length;
    // Slice only the bounded scan buffer, never flatten the complete transcript.
    this.scanTail[channel] += text;
    const boundaryText=this.boundaryTail[channel]+text;
    this.boundaryCount[channel]+=(boundaryText.match(/<\/think>/g)?.length??0)-(this.boundaryTail[channel].match(/<\/think>/g)?.length??0);
    this.boundaryTail[channel]=boundaryText.slice(-16);
    this.diagnostics.outputSignals = [
      ...(this.diagnostics.observedChars.answer>=512 && this.diagnostics.observedNonWhitespaceChars!.answer===0 ? ['whitespace_only' as const]:[]),
      ...(this.boundaryCount.answer>1||this.boundaryCount.reasoning>1 ? ['repeated_think_boundary' as const]:[])];
    this.pending.push({ channel, text, elapsedMs });
    this.pendingChars += text.length;
    if (full.length - this.scanned[channel] >= 512) { this.scanned[channel] = full.length; this.scan(channel); }
    if (Date.now() - this.flushedAt >= 2000 || this.pending.length >= 512 || this.pendingChars >= 32768) this.flush();
  }
  private scan(channel: 'reasoning' | 'answer') {
    const tail = this.scanTail[channel] = this.scanTail[channel].slice(-16_384);
    const evidence = findRepeatedSuffix(tail, channel);
    if (!evidence) return;
    const offset = this.diagnostics.observedChars[channel] - tail.length;
    evidence.startChar += offset;
    evidence.endChar += offset;
    evidence.observedAtMs = this.elapsed();
    const existing = this.diagnostics.repetitions.find(e => e.channel === channel && e.periodChars === evidence.periodChars && e.endChar >= evidence.startChar);
    if (existing) { existing.endChar = evidence.endChar; existing.repetitions = Math.floor((existing.endChar - existing.startChar) / existing.periodChars); existing.lastObservedAtMs = this.elapsed(); }
    else {
      this.diagnostics.repetitions.push(evidence);
      console.warn(`[generation] ${this.diagnostics.callId} ${channel}: suspected exact repetition (${evidence.repetitions} × ${evidence.periodChars} chars); generation continues`);
      this.flush(); this.write({ event: 'repetition', evidence });
      this.notify();
    }
  }
  updateUsage(usage: TokenUsage) {
    this.usage = { ...usage };
    if (usage.source && (this.usageWrittenAt == null || Date.now() - this.usageWrittenAt >= 2000)) {
      this.write({ event: 'usage', elapsedMs: this.elapsed(), usage: this.usage,
        inputUsageStatus: this.inputMeasured ? 'provider' : 'unknown',
        outputUsageStatus: usage.source === 'estimated' ? 'estimated' : this.outputMeasured ? 'provider' : 'unknown' });
      this.usageWrittenAt = Date.now();
    }
  }
  measureUsage(chunk: Record<string, unknown>) {
    const usage = chunk.usage as Record<string, unknown> | undefined;
    const timings = chunk.timings as Record<string, unknown> | undefined;
    this.inputMeasured ||= typeof usage?.prompt_tokens === 'number' || typeof timings?.prompt_n === 'number' || typeof timings?.cache_n === 'number';
    this.outputMeasured ||= typeof usage?.completion_tokens === 'number' || typeof timings?.predicted_n === 'number';
  }
  private failJournal(error: unknown) {
    this.diagnostics.journalError = String(error);
    this.file = undefined;
    console.warn(`[generation] evidence journal failed: ${String(error)}`);
  }
  private write(event: unknown) {
    if (!this.file) return;
    try { appendFileSync(this.file, JSON.stringify(event) + '\n', { encoding: 'utf8', mode: 0o600 }); }
    catch (error) { this.failJournal(error); }
  }
  private flush() {
    if (this.pending.length) this.write({ event: 'text', deltas: this.pending.splice(0), usage: this.usage,
      inputUsageStatus: this.inputMeasured ? 'provider' : 'unknown',
      outputUsageStatus: this.usage.source === 'estimated' ? 'estimated' : this.outputMeasured ? 'provider' : 'unknown' });
    this.pendingChars = 0;
    this.flushedAt = Date.now();
  }
  private notify() { try { this.options.onGenerationDiagnostic?.(structuredClone(this.diagnostics)); } catch (error) { this.diagnostics.observerError = String(error); } }
  finish(response: ModelResponse, stopSource: GenerationDiagnostics['stopSource'], error?: unknown) {
    if(this.toolCalls.length)this.write({event:'tool_calls',elapsedMs:this.elapsed(),toolCalls:this.toolCalls});
    this.scan('reasoning'); this.scan('answer');
    this.updateUsage(response.usage);
    this.diagnostics.stopSource = stopSource;
    this.diagnostics.elapsedMs = this.elapsed();
    if (stopSource === 'provider') this.diagnostics.providerFinishReason ??= response.finishReason;
    this.diagnostics.usage = { ...response.usage };
    this.diagnostics.inputUsageStatus = this.inputMeasured ? 'provider' : 'unknown';
    this.diagnostics.outputUsageStatus = response.usage.source === 'estimated' ? 'estimated' : this.outputMeasured ? 'provider' : 'unknown';
    this.diagnostics.usageStatus = response.usage.source === 'estimated' ? 'estimated'
      : response.usage.source === 'provider' ? stopSource === 'provider' ? 'provider_final' : 'provider_partial' : 'unknown';
    if (error) this.diagnostics.error = String(error);
    this.flush();
    this.write({ event: 'terminal', diagnostic: this.diagnostics });
    this.notify();
    response.generationDiagnostics = [this.diagnostics];
    return response;
  }
  partial(): ModelResponse {
    const usage = { ...this.usage };
    const toolChars=this.toolCalls.reduce((n,c)=>n+c.function.name.length+c.function.arguments.length,0);
    if (!this.outputMeasured && !usage.outputTokens && (this.content || this.reasoningContent || toolChars)) {
      usage.outputTokens = Math.max(1, Math.round((this.content.length + this.reasoningContent.length + toolChars) / 3));
      usage.totalTokens = usage.inputTokens + usage.outputTokens; usage.source = 'estimated';
    }
    return { content: this.content, toolCalls:this.toolCalls.length?structuredClone(this.toolCalls):undefined, reasoningContent: this.reasoningContent || undefined, usage,
      finishReason: 'unknown', latencyMs: this.elapsed(), ttftMs: this.diagnostics.firstTextMs,
      generationMs: this.diagnostics.firstTextMs == null ? undefined : (this.diagnostics.lastTextMs ?? this.diagnostics.firstTextMs) - this.diagnostics.firstTextMs };
  }
}

export type GenerationError = Error & { partialResponse?: ModelResponse; partialModelOutput?: string; partialReasoningContent?: string; stopSource?: GenerationDiagnostics['stopSource'] };

export function isHardGenerationTimeout(error: unknown): boolean {
  if ((error as GenerationError)?.stopSource === 'hard_timeout') return true;
  const diagnostic = (error as GenerationError)?.partialResponse?.generationDiagnostics?.at(-1);
  const source = (error as GenerationError)?.stopSource ?? diagnostic?.stopSource;
  return source === 'hard_timeout';
}

/** Last answer is representative; cost and evidence include every paid generation. */
export function combineGenerationResponses(responses: ModelResponse[]): ModelResponse {
  const last = responses.at(-1)!;
  if (responses.length < 2) return last;
  return { ...last, generationDiagnostics: responses.flatMap(r => r.generationDiagnostics ?? []),
    latencyMs: responses.reduce((n, r) => n + r.latencyMs, 0), tokensPerSecond: undefined,
    usage: { inputTokens: responses.reduce((n, r) => n + r.usage.inputTokens, 0),
      ...(responses.every(r => r.usage.cachedInputTokens != null)
        ? {cachedInputTokens: responses.reduce((n,r) => n + r.usage.cachedInputTokens!, 0)} : {}),
      outputTokens: responses.reduce((n, r) => n + r.usage.outputTokens, 0),
      totalTokens: responses.reduce((n, r) => n + r.usage.totalTokens, 0),
      reasoningTokens: responses.some(r => r.usage.reasoningTokens != null) ? responses.reduce((n, r) => n + (r.usage.reasoningTokens ?? 0), 0) : undefined,
      source: responses.some(r => r.usage.source === 'estimated') ? 'estimated'
        : responses.every(r => r.usage.source === 'provider') ? 'provider' : undefined } };
}
