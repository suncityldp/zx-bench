import {QUOTA_RETRY_MS, rejectedBeforeGeneration, waitForCooldown} from '../packages/core/dist/model/quota.js';
import type {ModelResponse} from '@zxbench/types';

/** Keep the same workspace and history. Only a trace-proven, empty rejection
 * can be retried without counting the cooldown as work on the task. */
export async function waitForOfficeQuota(error: unknown, traceName: string,
    save: (file:string, data:unknown) => Promise<void>, signal?: AbortSignal): Promise<number> {
  signal?.throwIfAborted();
  if (!rejectedBeforeGeneration(error)) return 0;
  const terminal = (error as {partialResponse:ModelResponse}).partialResponse.generationDiagnostics!.at(-1)!;
  const start = Date.now();
  console.warn('[office] HTTP 429, retrying the same turn in 15 minutes');
  await waitForCooldown(QUOTA_RETRY_MS, signal);
  signal?.throwIfAborted();
  const end = Date.now();
  if (end - start < QUOTA_RETRY_MS) throw error;
  await save(traceName+'-rate-limit.json', {
    httpStatus:429, callId:terminal.callId, start, end, waitMs:QUOTA_RETRY_MS,
  });
  return QUOTA_RETRY_MS;
}

export function officeCacheOptions(enabled:boolean, baseUrl:string) {
  if (!enabled) return {};
  if (!['127.0.0.1','localhost','[::1]'].includes(new URL(baseUrl).hostname))
    throw Error('--cache-prompt requires a compatible loopback server');
  return {cache_prompt:true};
}
