import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { createBasaltGoAdmission } from './basaltAdmission.js';

vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('holds new work while Basalt reports a long active request, then releases it', async () => {
  let runNextPoll!: () => void;
  vi.mocked(delay).mockImplementationOnce(() => new Promise<void>(resolve => { runNextPoll = resolve; }));
  const read = vi.fn()
    .mockResolvedValueOnce(Response.json({ basalt: { version: 'fixture' } }))
    .mockResolvedValueOnce(Response.json([{ is_processing: true, ctx_used: 119_000 }]))
    .mockResolvedValueOnce(Response.json([{ is_processing: false, ctx_used: 119_000 }]));
  vi.stubGlobal('fetch', read);
  const wait = createBasaltGoAdmission('http://127.0.0.1:8281/v1')!;
  let admitted = false;
  const pending = wait(new AbortController().signal, () => true).then(() => { admitted = true; });
  await vi.waitFor(() => expect(delay).toHaveBeenCalledOnce());
  expect(admitted).toBe(false);
  runNextPoll();
  await pending;
  expect(admitted).toBe(true);
  expect(read.mock.calls.map(([url]) => url.pathname)).toEqual(['/props', '/slots', '/slots']);
});

it('leaves remote providers and local servers without Basalt telemetry alone', async () => {
  const read = vi.fn().mockResolvedValue(Response.json({ total_slots: 2 }));
  vi.stubGlobal('fetch', read);
  expect(createBasaltGoAdmission('https://example.invalid/v1')).toBeUndefined();
  await createBasaltGoAdmission('http://localhost:8080/v1')!(new AbortController().signal, () => true);
  expect(read.mock.calls.map(([url]) => url.pathname)).toEqual(['/props']);
});
