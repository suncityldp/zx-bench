import { setTimeout as delay } from 'node:timers/promises';

const ADMISSION_CONTEXT_TOKENS = 110_000;
const SLOT_POLL_MS = 2_000;

type BasaltSlots = Array<{ is_processing?: boolean; ctx_used?: number }>;

export function createBasaltGoAdmission(baseUrl: string) {
  if (!URL.canParse(baseUrl)) return undefined;
  const base = new URL(baseUrl);
  if (!['http:', 'https:'].includes(base.protocol)
      || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) return undefined;

  async function readStatus(path: string, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(1_000);
    try {
      const response = await fetch(new URL(path, base), {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        redirect: 'error',
      });
      return response.ok ? await response.json() : undefined;
    } catch {
      // Scheduling can only use fresh observations. Model requests still own their errors.
      return undefined;
    }
  }

  let capability: Promise<boolean> | undefined;
  return async (signal: AbortSignal, isRunning: () => boolean) => {
    capability ??= readStatus('/props').then(props =>
      typeof props === 'object' && props != null && 'basalt' in props);
    if (!await capability || signal.aborted) return;

    while (isRunning() && !signal.aborted) {
      const slots = await readStatus('/slots', signal) as BasaltSlots | undefined;
      if (!Array.isArray(slots) || !slots.some(slot => slot?.is_processing === true
        && typeof slot.ctx_used === 'number' && slot.ctx_used >= ADMISSION_CONTEXT_TOKENS)) return;
      try {
        await delay(SLOT_POLL_MS, undefined, { signal });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    }
  };
}
