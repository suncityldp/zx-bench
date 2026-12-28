import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfficeAutomation } from './automation.js';
import { registerOfficeWorkflowRoutes } from './workflow-routes.js';

const model = {
  name: 'fixture', displayName: null, provider: 'openai', modelType: 'tested', reasoningModel: false,
  baseUrl: 'http://localhost/v1?key=private', defaultParams: '{"temperature":0}',
};
const start = { action: 'start' as const, modelId: 'fixture' };
const lookup = async () => model;
const setup = async () => {};
let directory: string, file: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'office-automation-'));
  file = join(directory, 'fixture.db.office-jobs.json');
});
afterEach(() => { rmSync(directory, { recursive: true, force: true }); });

it('accepts only same-origin, explicit operations and can prepare without a model', async () => {
  const app = Fastify();
  const read = vi.fn(lookup), run = vi.fn(), install = vi.fn(setup);
  await registerOfficeWorkflowRoutes(app, undefined, new OfficeAutomation(read, file, install, run));
  const url = '/api/office/automation';
  const headers = { 'x-zxbench-office-action': '1' };
  const payload = { action: 'prepare' };
  expect((await app.inject({ method: 'GET', url })).json().data).toEqual({ ready: false, active: null, recent: [] });
  expect((await app.inject({ method: 'POST', url, payload })).statusCode).toBe(403);
  expect((await app.inject({ method: 'POST', url, headers: { ...headers, origin: 'https://other.invalid' }, payload })).statusCode).toBe(403);
  for (const bad of [{ ...start, path: '/tmp' }, { ...payload, url: 'http://other.invalid' }, { action: 'resume', modelId: 'fixture' }, { ...start, modelId: '-test' }])
    expect((await app.inject({ method: 'POST', url, headers, payload: bad })).statusCode).toBe(400);
  expect(install).not.toHaveBeenCalled();
  expect((await app.inject({ method: 'POST', url, headers, payload })).statusCode).toBe(200);
  expect((await app.inject({ method: 'GET', url })).json().data.ready).toBe(true);
  expect(install).toHaveBeenCalledOnce();
  expect(read).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  await app.close();
});

it('claims one slot, waits for the in-flight task and resumes the same batch after restart', async () => {
  const manager = new OfficeAutomation(lookup, file, setup, async (_, __, progress, signal) => {
    progress({ type: 'progress', measured: 10, delivered: 4, caseId: 'OFF-V2-001' });
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    return { type: 'paused', measured: 11, delivered: 4 };
  });
  const responses = await Promise.allSettled([manager.action(start), manager.action(start)]);
  expect(responses.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  await vi.waitFor(() => expect(manager.state().active?.measured).toBe(10));
  const id = manager.state().active!.id;
  expect(manager.usesModel('fixture')).toBe(true);
  const recovered = new OfficeAutomation(lookup, file);
  expect(recovered.state().recent[0]).toMatchObject({ id, phase: 'paused', measured: 10 });
  expect((await manager.action({ action: 'pause', id })).active?.phase).toBe('pausing');
  await vi.waitFor(() => expect(manager.state().active).toBeNull());
  expect(manager.usesModel('fixture')).toBe(false);
  expect(readFileSync(file, 'utf8')).not.toContain('private');
  expect(JSON.stringify(manager.state())).not.toContain('signature');
  const altered = new OfficeAutomation(async () => ({ ...model, baseUrl: 'http://other' }), file);
  await expect(altered.action({ action: 'resume', id })).rejects.toThrow('改变');
  const run = vi.fn(async () => ({ type: 'completed' as const, measured: 60, delivered: 4, score: 0 }));
  const restart = new OfficeAutomation(lookup, file, setup, run);
  expect(restart.state().recent[0]).toMatchObject({ id, phase: 'paused', measured: 11 });
  await restart.action({ action: 'resume', id });
  await vi.waitFor(() => expect(restart.state().active).toBeNull());
  expect(run).toHaveBeenCalledWith('fixture', id, expect.any(Function), expect.any(AbortSignal));
  expect(restart.state().recent).toMatchObject([{ id, phase: 'completed', measured: 60, score: 0 }]);
  await expect(restart.action({ action: 'resume', id })).rejects.toThrow('可续跑');
});

it('does not call a model after a cancelled download, failed check or invalid selection', async () => {
  const run = vi.fn();
  const manager = new OfficeAutomation(lookup, file, async (progress, signal) => {
    progress('images', '镜像', 10, 20);
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  }, run);
  const { active } = await manager.action(start);
  expect(active).toMatchObject({ phase: 'images', received: 10, total: 20 });
  await manager.action({ action: 'pause', id: active!.id });
  await vi.waitFor(() => expect(manager.state().recent[0]?.phase).toBe('paused'));
  const failed = new OfficeAutomation(lookup, file, async () => { throw Error('Docker: https://token@example.org sk-private'); }, run);
  await failed.action({ action: 'resume', id: active!.id });
  await vi.waitFor(() => expect(failed.state().recent[0]?.phase).toBe('failed'));
  expect(readFileSync(file, 'utf8')).not.toMatch(/sk-private|token@/);
  const judge = new OfficeAutomation(async () => ({ ...model, modelType: 'judge' }), file, setup, run);
  await expect(judge.action(start)).rejects.toThrow('被测模型');
  expect(run).not.toHaveBeenCalled();
});

it('does not report completion without 60 measured tasks and a score', async () => {
  const manager = new OfficeAutomation(lookup, file, setup, async () => ({ type: 'completed', measured: 59, delivered: 59 }));
  await manager.action(start);
  await vi.waitFor(() => expect(manager.state().recent[0]?.phase).toBe('failed'));
  expect(manager.state().recent[0]?.score).toBeUndefined();
});
