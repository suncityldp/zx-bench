import { createHash } from 'node:crypto';
import type { EvalConstraints, ModelParams, ModelChatMessage, RequestWireEvidence } from '@zxbench/types';

const capFields = ['max_tokens', 'max_completion_tokens', 'n_predict', 'max_output_tokens'] as const;
const controlFields = ['reasoning_budget_tokens', 'thinking_budget', 'max_thinking_tokens', 'n_ctx', 'num_ctx', 'context_length', 'n_parallel', 'mtp', 'enable_thinking', 'preserve_thinking'] as const;
const budgetFields: ReadonlySet<string> = new Set(['reasoning_budget_tokens', 'thinking_budget', 'max_thinking_tokens']);

// Only documented object wrappers are traversed. Never collect prompt/tool/schema
// lookalikes or arbitrary string/object values from provider extras.
function controlObservations(body: Record<string, unknown>, prefix = ''): NonNullable<RequestWireEvidence['requestControlObservations']> {
  const found: NonNullable<RequestWireEvidence['requestControlObservations']> = [];
  for (const key of controlFields) {
    if (!Object.prototype.hasOwnProperty.call(body, key)) continue;
    const value = body[key];
    const jsonType = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value as 'number'|'string'|'boolean'|'object';
    const numeric = typeof value === 'number' ? value :
      typeof value === 'string' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value) ? Number(value) : NaN;
    found.push({path: `${prefix}/${key}`, key, jsonType, numericValue: Number.isFinite(numeric) ? numeric : null,
      ...(typeof value === 'boolean' ? {booleanValue: value} : {})});
  }
  for (const wrapper of ['extra_body', 'extraBody', 'chat_template_kwargs']) {
    const value = body[wrapper];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      found.push(...controlObservations(value as Record<string, unknown>, `${prefix}/${wrapper}`));
    }
  }
  return found;
}
function removeCaps(body: Record<string, unknown>): void {
  for (const field of capFields) delete body[field];
  for (const wrapper of ['extra_body', 'extraBody']) {
    const value = body[wrapper];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const copy = { ...value };
      removeCaps(copy);
      body[wrapper] = copy;
    }
  }
}

function removeImplicitReasoningBudgets(body: Record<string, unknown>): void {
  for (const key of ['thinking_budget', 'thinking_budget_tokens', 'reasoning_budget', 'reasoning_budget_tokens', 'max_thinking_tokens']) {
    if (Number(body[key]) > 0) delete body[key];
  }
  for (const wrapper of ['extra_body', 'extraBody', 'chat_template_kwargs']) {
    const value = body[wrapper];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      body[wrapper] = { ...value };
      removeImplicitReasoningBudgets(body[wrapper] as Record<string, unknown>);
    }
  }
}

/** Called after extras/tools and before serialization; scheduler placeholders are not authorization. */
export function finalizeRequestBody(body: Record<string, unknown>, params: ModelParams, constraints?: EvalConstraints, baseUrl?: string): string {
  if (params.outputLimitPolicy !== 'legacy-fixed' && constraints?.maxReasoningTokens == null) removeImplicitReasoningBudgets(body);
  const policy = params.outputLimitPolicy ?? 'provider-context';
  if (!['provider-context', 'explicit-cap', 'legacy-fixed'].includes(policy)) throw Error('INVALID_OUTPUT_LIMIT_POLICY');
  if (policy === 'provider-context') {
    removeCaps(body);
  } else if (policy === 'explicit-cap') {
    if (!Number.isSafeInteger(params.maxTokens) || params.maxTokens! <= 0) throw Error('EXPLICIT_OUTPUT_CAP_REQUIRES_POSITIVE_MAX_TOKENS');
    // Provider extras cannot silently replace the explicitly selected total cap.
    removeCaps(body);
    body.max_tokens = constraints?.maxTotalTokens != null ? Math.min(params.maxTokens!, constraints.maxTotalTokens) : params.maxTokens;
    if (!Number.isSafeInteger(body.max_tokens) || (body.max_tokens as number) <= 0) throw Error('INVALID_EXPLICIT_TOTAL_CAP');
    if (baseUrl && new URL(baseUrl).hostname === 'api.openai.com' && /^gpt-6\.1-sol(?:-|$)/i.test(String(body.model))) {
      body.max_completion_tokens = body.max_tokens;
      delete body.max_tokens;
    }
  }
  return JSON.stringify(body);
}

export function requestPolicyImplementation(): string {
  return finalizeRequestBody.toString() + '\n' + removeCaps.toString() + '\n' + removeImplicitReasoningBudgets.toString() + '\n' + JSON.stringify(capFields);
}

function capObservations(body:Record<string,unknown>,prefix=''):NonNullable<RequestWireEvidence['capObservations']> {
  const found:NonNullable<RequestWireEvidence['capObservations']>=[];
  for(const field of capFields) {
    if(!Object.prototype.hasOwnProperty.call(body,field))continue;
    const value=body[field];
    const jsonType=value===null?'null':Array.isArray(value)?'array':typeof value as 'number'|'string'|'boolean'|'object';
    // Observe numeric strings without persisting arbitrary text that might be a
    // private extra. A present field is not a claim that a provider applied it.
    const numeric=typeof value==='number'?value:
      typeof value==='string'&&/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)?Number(value):NaN;
    found.push({path:`${prefix}/${field}`,jsonType,numericValue:Number.isFinite(numeric)?numeric:null});
  }
  for(const wrapper of ['extra_body','extraBody']) {
    const value=body[wrapper];
    if(value&&typeof value==='object'&&!Array.isArray(value))found.push(...capObservations(value as Record<string,unknown>,`${prefix}/${wrapper}`));
  }
  return found;
}

// Inspect the exact JSON passed to fetch. Check the turn index as well as
// the count so that a field cannot silently move to another assistant turn.
function inspectAssistantHistory(
  messages: unknown, expected?: readonly ModelChatMessage[],
): RequestWireEvidence['assistantHistory'] {
  if (expected && (!Array.isArray(messages) || messages.length !== expected.length)) {
    throw Error('CHAT_HISTORY_LENGTH_MISMATCH');
  }
  if (!Array.isArray(messages)) return undefined;
  const counts = { assistantTurns: 0, toolCallTurns: 0, nonemptyReasoningTurns: 0, reasoningBytes: 0 };
  for (const [i, message] of messages.entries()) {
    const source = expected?.[i];
    if (source && (source.role !== message?.role || source.reasoning_content !== message?.reasoning_content)) {
      throw Error('CHAT_HISTORY_REASONING_MISMATCH_AT_' + i);
    }
    if (message?.role !== 'assistant') continue;
    counts.assistantTurns++;
    if (message.tool_calls?.length) counts.toolCallTurns++;
    const reasoning = message.reasoning_content;
    if (typeof reasoning === 'string' && reasoning.trim()) {
      counts.nonemptyReasoningTurns++;
      counts.reasoningBytes += Buffer.byteLength(reasoning);
    }
  }
  return counts;
}

export function requestWireEvidence(
  serialized: string, params: ModelParams, constraints: EvalConstraints | undefined, attempt: number,
  expectedMessages?: readonly ModelChatMessage[],
): RequestWireEvidence {
  const body = JSON.parse(serialized);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('REQUEST_EVIDENCE_BODY_OBJECT_REQUIRED');
  const assistantHistory = inspectAssistantHistory(body.messages, expectedMessages);
  const fixedCaps: RequestWireEvidence['fixedCaps'] = {};
  for (const field of capFields) if (typeof body[field] === 'number' && Number.isFinite(body[field])) fixedCaps[field] = body[field];
  const requestControls: Record<string, number | boolean> = {};
  for (const key of controlFields) {
    if (typeof body[key] === 'boolean' || (typeof body[key] === 'number' && Number.isFinite(body[key]))) requestControls[key] = body[key];
  }
  const observations = controlObservations(body);
  const budgets = observations.filter(o => budgetFields.has(o.key));
  const positive = budgets.filter(o => o.jsonType === 'number' && Number.isSafeInteger(o.numericValue) && o.numericValue! > 0);
  const requested = constraints?.maxReasoningTokens ?? null;
  const budgetParameterEvidence: NonNullable<RequestWireEvidence['budgetParameterEvidence']> = {
    version: 1,
    observedBudgetState: !budgets.length ? 'no_recognized_budget_parameter' : positive.length !== budgets.length ? 'contains_non_positive_integer_budget_value' : new Set(positive.map(o => o.numericValue)).size > 1 ? 'multiple_budget_numbers_observed' : 'one_budget_number_observed',
    allObservedBudgetNumbersMatchConstraint: requested === null || !positive.length || positive.length !== budgets.length ? null : positive.every(o => o.numericValue === requested),
    providerAcceptedBudget: 'unknown', independentThinkingActivation: 'unknown',
  };
  return {
    version: 1, sha256: createHash('sha256').update(serialized).digest('hex'), bytes: Buffer.byteLength(serialized), attempt,
    stream: body.stream === true, outputPolicy: params.outputLimitPolicy ?? 'provider-context',
    policySource: params.outputLimitPolicy ? 'model-params' : 'default', fixedCaps, requestControls,
    ...(assistantHistory ? { assistantHistory } : {}),
    requestControlObservations: observations, budgetParameterEvidence,
    capObservations:capObservations(body),captureScope:'client-serialized-request',
    reasoning: { budgetTokens: constraints?.maxReasoningTokens ?? null,
      enforcement: params.reasoningBudgetManagedByProvider ? 'provider-declared' : constraints?.maxReasoningTokens != null ? body.stream === true ? 'client-estimate' : 'prompt-only' : 'unknown' },
    backendObservation: { context: 'unknown', kvCache: 'unknown', concurrency: 'unknown', mtp: 'unknown' },
  };
}
