import { fork, type ForkOptions } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import type { ModelConfig } from '@prisma/client';
import type { OfficeAutomationAction, OfficeAutomationJob, OfficeAutomationState } from '@zxbench/types';
import { ensureOfficeEnvironment } from './setup.js';
import { OFFICE_COMPOSITE_RELEASE } from '../officeComposite.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
type Model = Pick<ModelConfig, 'name' | 'displayName' | 'provider' | 'baseUrl' | 'modelType' | 'defaultParams' | 'reasoningModel'>;
type Entry = { job: OfficeAutomationJob; signature?: string };
type Report = Pick<OfficeAutomationJob, 'measured' | 'delivered' | 'caseId' | 'score'> & {
  type: 'progress' | 'paused' | 'completed' | 'failed'; message?: string;
};
type Runner = (model: string, batch: string, update: (report: Report) => void, signal: AbortSignal) => Promise<Report>;
const finished = new Set(['paused', 'completed', 'failed', 'cancelled']);

function checkpoint() {
  const db = (process.env.DATABASE_URL || 'file:../../data/zxbench.db').replace(/^file:/, '').split('?')[0];
  return resolve(root, 'apps/server/prisma', db) + '.office-jobs.json';
}

const runBatch: Runner = (model, batch, update, signal) => new Promise((resolveRun, reject) => {
  signal.throwIfAborted();
  const options: ForkOptions & { windowsHide: boolean } = {
    cwd: root, execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  };
  const child = fork(join(root, 'scripts/run-office-2.1.3.mjs'), ['run', model, batch], options);
  // Child output may contain provider errors. Only consume the runner's structured receipts.
  let result: Report | undefined;
  const pause = () => { if (child.connected) child.send({ type: 'pause' }, () => {}); };
  signal.addEventListener('abort', pause, { once: true });
  child.on('message', (report: Report) => {
    if (report.type === 'progress') update(report);
    else result = report;
  });
  const failed = () => reject(Error('办公执行进程中断，已保存的有效成绩可继续使用。'));
  child.once('error', failed);
  child.once('exit', code => {
    signal.removeEventListener('abort', pause);
    if (result && (code === 0 || result.type === 'failed')) resolveRun(result);
    else failed();
  });
});

class Conflict extends Error {}
const missing = '请选择已配置的 OpenAI 兼容被测模型。';
const changed = '原模型配置或办公版本已改变，请恢复原配置后续跑，或开始新批次。';
const saveError = '无法保存办公进度，请检查数据库目录权限和磁盘空间。';

export class OfficeAutomation {
  private entries?: Entry[];
  private active?: { entry: Entry; control: AbortController };
  private ready = false;

  constructor(
    private readonly lookup: (id: string) => Promise<Model | null>,
    private readonly file = checkpoint(),
    private readonly setup = ensureOfficeEnvironment,
    private readonly run = runBatch,
  ) {}

  private history(): Entry[] {
    if (this.entries) return this.entries;
    let data: Entry[];
    try {
      data = JSON.parse(readFileSync(this.file, 'utf8'));
      if (!Array.isArray(data)) throw Error();
      for (const { job } of data) {
        if (!finished.has(job.phase)) {
          job.phase = job.kind === 'run' ? 'paused' : 'cancelled';
          job.message = job.kind === 'run' ? '服务上次中断，续跑时会重新核对有效成绩。' : '环境准备已中断，可重新检查。';
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Conflict('办公任务记录读取失败，请检查数据库旁的 .office-jobs.json 文件。');
      data = [];
    }
    return this.entries = data;
  }

  private save() {
    const tmp = this.file + '.tmp';
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(tmp, JSON.stringify(this.history()), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch { throw new Conflict(saveError); }
  }

  state(): OfficeAutomationState {
    const current = this.active?.entry;
    return {
      ready: this.ready, active: current ? { ...current.job } : null,
      recent: this.history().filter(item => item !== current).map(({ job }) => ({ ...job })),
    };
  }

  usesModel(id: string) { return this.active?.entry.job.modelId === id; }
  close() { this.active?.control.abort(); }

  private async model(id: string) {
    const model = await this.lookup(id).catch(() => { throw new Conflict('无法读取模型配置，请检查数据库。'); });
    if (!model || model.provider !== 'openai' || model.modelType !== 'tested') throw new Conflict(missing);
    const { name, displayName, baseUrl, provider, defaultParams, reasoningModel } = model;
    const signature = createHash('sha256').update(JSON.stringify([
      OFFICE_COMPOSITE_RELEASE, name, baseUrl, provider, defaultParams, reasoningModel,
    ])).digest('hex');
    return { signature, modelName: displayName || name };
  }

  async action(request: OfficeAutomationAction) {
    if (request.action === 'pause') {
      const live = this.active;
      if (!live || live.entry.job.id !== request.id) throw new Conflict('该任务当前未运行。');
      const job = live.entry.job;
      if (!live.control.signal.aborted) {
        job.message = job.phase === 'running' ? '正在等待当前题保存结果。' : '正在停止环境准备。';
        job.phase = 'pausing';
        job.updatedAt = new Date().toISOString();
        live.control.abort();
      }
      return this.state();
    }
    if (this.active) throw new Conflict('已有办公任务在进行，请等待或暂停当前任务。');
    const previous = this.history();
    const resume = request.action === 'resume' ? previous.find(e => e.job.id === request.id) : undefined;
    if (request.action === 'resume' && (!resume || resume.job.kind !== 'run' || !resume.job.modelId ||
        !['paused', 'failed'].includes(resume.job.phase))) throw new Conflict('找不到可续跑的办公批次。');
    const modelId = request.action === 'start' ? request.modelId : resume?.job.modelId;
    const model = modelId ? await this.model(modelId) : undefined;
    // No await between this guard and claiming the slot, including concurrent resume requests.
    if (this.active || this.entries !== previous) throw new Conflict('办公任务状态已变化，请刷新。');
    if (resume && resume.signature !== model?.signature) throw new Conflict(changed);
    const now = new Date().toISOString();
    const entry: Entry = {
      signature: model?.signature,
      job: {
        id: resume?.job.id ?? 'web-' + randomUUID(), kind: model ? 'run' : 'prepare',
        modelId, modelName: model?.modelName, phase: 'checking', message: '正在检查办公环境',
        measured: resume?.job.measured ?? 0, delivered: resume?.job.delivered ?? 0,
        createdAt: resume?.job.createdAt ?? now, updatedAt: now,
      },
    };
    let complete = 0;
    this.entries = [entry, ...previous.filter(e => e !== resume && e.job.kind === 'run' &&
      (e.job.phase !== 'completed' || ++complete <= 20))];
    try { this.save(); }
    catch (error) { this.entries = previous; throw error; }
    this.ready = false;
    const control = new AbortController();
    this.active = { entry, control };
    void this.execute(entry, control);
    return this.state();
  }

  private async execute(entry: Entry, control: AbortController) {
    const { job } = entry;
    const { signal } = control;
    const update = (values: Partial<OfficeAutomationJob>) =>
      Object.assign(job, values, { updatedAt: new Date().toISOString() });
    const counts = ({ measured, delivered }: Report) => ({ measured, delivered });
    let writingFailed = false;
    try {
      await this.setup((phase, message, received, total) => {
        if (!signal.aborted) update({ phase, message, received, total });
      }, signal);
      signal.throwIfAborted();
      this.ready = true;
      update({ received: undefined, total: undefined });
      if (!job.modelId) {
        update({ phase: 'completed', message: '60 题材料、三个 Docker 镜像和运行环境已就绪。' });
        return;
      }
      if ((await this.model(job.modelId)).signature !== entry.signature) throw Error(changed);
      signal.throwIfAborted();
      update({ phase: 'running', message: '正在核对已有成绩' });
      const end = await this.run(job.modelId, job.id, report => {
        update({ ...counts(report), caseId: report.caseId, ...(!signal.aborted && { message: '正在评测 ' + report.caseId }) });
        try { this.save(); }
        catch { writingFailed = true; control.abort(); }
      }, signal);
      update(counts(end));
      if (writingFailed) throw Error(saveError);
      if (end.type === 'completed' && end.measured === 60 && Number.isFinite(end.score))
        update({ phase: 'completed', caseId: undefined, score: end.score, message: '60 题已全部计分。' });
      else if (end.type === 'paused') update({ phase: 'paused', caseId: undefined, message: '进度已保存，续跑会跳过所有有效成绩。' });
      else throw Error(end.message || '批次尚未取得 60 个有效成绩，请检查后续跑。');
    } catch (error) {
      if (signal.aborted && !writingFailed && error === signal.reason) {
        update({ phase: job.kind === 'run' ? 'paused' : 'cancelled', message: '已停止环境准备。' });
      } else {
        const detail = error instanceof Error ? error.message : '请检查运行环境后重试。';
        update({ phase: 'failed', message: detail.replace(/https?:\/\/\S+|(?:Bearer\s+|sk-)\S+/gi, '[已隐藏]').slice(0, 500) });
      }
    } finally {
      this.active = undefined;
      try { this.save(); }
      catch { update({ phase: 'failed', message: saveError }); }
    }
  }
}

export function registerOfficeAutomationRoutes(app: FastifyInstance, automation: OfficeAutomation) {
  app.addHook('onClose', async () => automation.close());
  const url = '/api/office/automation';
  app.get(url, async (_, reply) => {
    try { return { success: true, data: automation.state() }; }
    catch { return reply.code(500).send({ success: false, error: '无法读取办公任务记录，请检查数据库旁的 .office-jobs.json 文件。' }); }
  });
  app.post(url, { bodyLimit: 1024 }, async (req, reply) => {
    const body = req.body as OfficeAutomationAction;
    const validId = (id: unknown) => typeof id === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(id);
    if (!body || typeof body !== 'object' || Object.keys(body).length !== (body.action === 'prepare' ? 1 : 2) ||
        !(body.action === 'prepare' || (body.action === 'start' && validId(body.modelId)) ||
          (['resume', 'pause'].includes(body.action) && 'id' in body && validId(body.id))))
      return reply.code(400).send({ success: false, error: '无效的办公操作或参数。' });
    try { return { success: true, data: await automation.action(body) }; }
    catch (error) {
      if (error instanceof Conflict) return reply.code(409).send({ success: false, error: error.message });
      return reply.code(500).send({ success: false, error: '无法启动办公任务，请检查数据库。' });
    }
  });
}
