import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, statSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
import { OFFICE_COMPOSITE_URL as composite } from '@zxbench/types';
const views = [composite, '/api/leaderboard?scope=latest', '/api/difficulty-profiles', '/api/leaderboard?scope=best'];
const adoptions = new URL('../../../data/report-adoptions/', import.meta.url);
const catalog = new URL('../../../data/calibration/difficulty-profiles-v1-20261020.json', import.meta.url);

type Result = { status: number; body: string };

// Run the actual GET handler off the HTTP thread. No second listener or recovery writes.
function compute(url: string) {
  return new Promise<Result>((resolve, reject) => {
    const worker = new Worker(new URL('./index.js', import.meta.url), { workerData: { url } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error('Snapshot worker exited without a response: ' + code)));
  });
}

export async function installReadSnapshots(app: FastifyInstance, prisma: PrismaClient) {
  const databases = await prisma.$queryRawUnsafe<Array<{name: string; file: string}>>('PRAGMA database_list');
  const file = databases.find(row => row.name === 'main')?.file;
  if (!file) return;
  // data_version is comparable only across reads on the same connection.
  const observer = new DatabaseSync(file, { readOnly: true });
  const version = observer.prepare('PRAGMA data_version');
  const stamp = (url: URL) => statSync(url, { throwIfNoEntry: false })?.mtimeMs;
  function revision(url: string) {
    const epoch = String(version.get()!.data_version);
    if (url === '/api/difficulty-profiles') return epoch + '/' + stamp(catalog);
    const files = existsSync(adoptions) ? readdirSync(adoptions).filter(f => f.endsWith('.json')) : [];
    return epoch + JSON.stringify(files.map(f => [f, stamp(new URL(f, adoptions))]));
  }

  const saved = new Map<string, { revision: string; result: Result }>();
  const pending = new Map<string, { revision: string; work: Promise<Result> }>();
  let closed = false;
  async function read(url: string): Promise<Result> {
    const start = revision(url);
    const cached = saved.get(url);
    if (cached?.revision === start) return cached.result;
    const existing = pending.get(url);
    if (existing) {
      if (existing.revision === start) return existing.work;
      await existing.work;
      return read(url);
    }
    const work = compute(url).then(result => {
      if (!closed && result.status === 200 && start === revision(url)) {
        const response = JSON.parse(result.body);
        // Once eligible candidates exist, the composite also depends on external office receipts.
        if (response.success && (url !== composite || (!response.data.length && !response.excludedRuns.length))) {
          saved.set(url, { revision: start, result });
        }
      }
      return result;
    }).finally(() => pending.delete(url));
    pending.set(url, { revision: start, work });
    return work;
  }
  // These projections have no external evidence files. Cache only successful, serialized responses.
  const lists = new Set(['/api/runs/overview', '/api/scenarios?view=list']);
  const started = new WeakMap<object, string>();
  app.addHook('onSend', async (request, reply, payload) => {
    const start = started.get(request);
    if (start && reply.statusCode === 200 && typeof payload === 'string' && start === revision(request.url)) {
      saved.set(request.url, { revision: start, result: { status: 200, body: payload } });
    }
    return payload;
  });
  app.addHook('preHandler', async (request, reply) => {
    if (request.method !== 'GET') return;
    const url = request.url === '/api/leaderboard' ? views[1] : request.url;
    if (lists.has(url)) {
      const start = revision(url);
      const cached = saved.get(url);
      if (cached?.revision === start) return reply.type('application/json; charset=utf-8').send(cached.result.body);
      started.set(request, start);
      return;
    }
    if (!views.includes(url)) return;
    const result = await read(url);
    return reply.code(result.status).type('application/json; charset=utf-8').send(result.body);
  });
  let timer: NodeJS.Timeout;
  let warming = false;
  async function warm() {
    if (warming) return;
    warming = true;
    try {
      const start = revision(views[1]);
      for (const url of views) {
        if (closed || revision(views[1]) !== start) break;
        await read(url);
      }
    } catch (err) {
      app.log.warn({ err }, 'Snapshot warm-up failed');
    } finally {
      warming = false;
    }
  }
  app.addHook('onClose', async () => { closed = true; clearInterval(timer); observer.close(); });
  app.addHook('onListen', async () => {
    let previous = revision(views[1]);
    let dirty = false;
    void warm();
    // Wait for writes to settle. Never keep rebuilding while a benchmark is running.
    timer = setInterval(async () => {
      const current = revision(views[1]);
      if (current !== previous) { dirty = true; previous = current; return; }
      if (!dirty || warming) return;
      if (await prisma.evalRun.count({ where: { status: 'running' } })) return;
      dirty = false;
      await warm();
    }, 5000).unref();
  });
}
