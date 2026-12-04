import assert from 'node:assert/strict';
// Existing exact cloud profile; this import makes no request.
import { qwen38Request } from '../../../../scripts/next-qwen38-flash-interactive-transport-20261101.mjs';

export const retainedProfiles = {
  qwen: { model: 'qwen3.8-flash', get connectionId(){return process.env.ZXBENCH_RETAINED_QWEN_CONNECTION_ID;},
    endpoint: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions' },
  deepseek: { model: 'deepseek-flash', get connectionId(){return process.env.ZXBENCH_RETAINED_DEEPSEEK_CONNECTION_ID;},
    endpoint: 'https://api.deepseek.com/chat/completions' },
  qwen36_35b: { get model(){return process.env.ZXBENCH_RETAINED_LOCAL_MODEL;} },
} as const;
export type RetainedProfile = keyof typeof retainedProfiles;
export function retainedSingleResponseRequest(profile: RetainedProfile, messages: unknown[]) {
  assert(Object.hasOwn(retainedProfiles, profile), 'SELECTED_PROFILE_REQUIRED');
  assert(messages.length === 1 && (messages[0] as any)?.role === 'user', 'ONE_FROZEN_USER_MESSAGE_REQUIRED');
  const wire: any = profile === 'qwen' ? qwen38Request(messages, []) : profile === 'deepseek' ? {
    model: retainedProfiles.deepseek.model, messages: structuredClone(messages), thinking: { type: 'enabled' },
    reasoning_effort: 'max', stream: true, stream_options: { include_usage: true },
  } : {
    model: retainedProfiles.qwen36_35b.model, messages: structuredClone(messages), stream: true,
    stream_options: { include_usage: true }, thinking_budget_tokens: 98000, reasoning_budget_tokens: 98000,
    reasoning_format: 'deepseek', reasoning_in_content: false,
    chat_template_kwargs: { enable_thinking: true, preserve_thinking: true },
  };
  assert(typeof wire.model==='string'&&wire.model.length>0,'RETAINED_MODEL_NOT_CONFIGURED');
  for (const k of ['max_tokens', 'max_completion_tokens', 'n_predict']) assert(!(k in wire), 'NO_FIXED_TOTAL_CAP');
  return wire;
}
export function claimRetainedRequest(kind: 'model' | 'metadata', counts: { model: number; metadata: number },
  maxima: { model: number; metadata: number }) {
  assert(Number.isInteger(maxima[kind]) && maxima[kind] >= 0, 'EXPLICIT_SCOPE_MAXIMUM_REQUIRED');
  assert(Number.isInteger(counts[kind]) && counts[kind] >= 0 && counts[kind] < maxima[kind], 'SCOPE_REQUEST_LIMIT');
  return { ...counts, [kind]: counts[kind] + 1 };
}
export function retainedGenerationReady(g: { complete?: boolean; finishReason?: string | null; httpStatus?: number;
  captureError?: unknown; requestCount?: number; protectedInput?: boolean | null }) {
  return g.requestCount === 1 && g.complete === true && g.finishReason === 'stop'
    && g.httpStatus === 200 && !g.captureError && g.protectedInput === true;
}
