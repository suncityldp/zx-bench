// MIT. Run from the ZXBench v0.4.2 source root. Only "run" makes model requests.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, rmdirSync, unlinkSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';

const [command, modelId, batchId, ...extra] = process.argv.slice(2);
const suite = 'formal-2.1.3';
const root = process.cwd();
const server = resolve('apps/server');
const dist = file => pathToFileURL(join(server, 'dist', file)).href;
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const usage = 'node run-office-2.1.3.mjs check | models | run MODEL_CONFIG_ID BATCH_ID';
const fail = message => { throw new Error(message); };
const managed = typeof process.send === 'function';
let pausing = managed && !process.connected;
let failure = '办公运行环境检查失败，请检查数据库、材料和 Docker。';
let progress = { measured: 0, delivered: 0 };
if (managed) {
  const pause = () => { pausing = true; };
  process.on('message', message => { if (message?.type === 'pause') pause(); });
  process.once('disconnect', pause);
  process.on('SIGTERM', pause);
  process.on('SIGINT', pause);
}
function notify(type, fields = {}) {
  if (process.connected) process.send({ type, ...progress, ...fields }, error => { if (error) pausing = true; });
}

// Claim before reading receipts. An old worker may still be sealing its last case after a server restart.
function claimBatch(store) {
  const prefix = '.office-batch-' + createHash('sha256').update(batchId).digest('hex') + '-';
  const claim = prefix + process.pid + '-' + randomUUID();
  const lock = join(store, claim);
  writeFileSync(lock, '', {flag:'wx'});
  const release = () => unlinkSync(lock);
  try {
    for (const name of readdirSync(store)) {
      if (!name.startsWith(prefix) || name === claim) continue;
      const owner = Number(name.slice(prefix.length).split('-')[0]);
      if (!Number.isSafeInteger(owner) || owner <= 0) fail('Invalid office batch lock.');
      if (owner === process.pid) continue; // Left by a previous process with a recycled PID.
      try { process.kill(owner, 0); } catch (error) { if (error.code === 'ESRCH') continue; throw error; }
      failure = '当前批次仍在执行或保存上一题，请稍后续跑。';
      fail('Office batch already running.');
    }
    return release;
  } catch (error) { release(); throw error; }
}

function runCase(caseId) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['apps/server/node_modules/tsx/dist/cli.mjs',
      'scripts/office-anchor-file-run.mts', caseId, modelId, suite, '--batch='+batchId],
      {cwd:root, stdio:managed ? 'ignore' : 'inherit', windowsHide:true});
    child.once('error', reject);
    child.once('close', (code, signal) => code === 0 ? resolve() :
      reject(new Error(caseId + ' stopped (' + (signal || code) + ')')));
  });
}

function exec(bin, args) {
  const child = spawnSync(bin, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (child.error) throw child.error;
  if (child.status !== 0) fail(bin + ' stopped (' + (child.signal || child.status) + ')');
}

async function main() {
  const run = command === 'run';
  if (extra.length || (run ? (!modelId || modelId.startsWith('-') ||
      !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(batchId ?? '')) :
      (!['models','check'].includes(command) || modelId))) fail(usage);
  if (!existsSync('apps/server/dist/office/file-results.js')) fail('Run pnpm build in the ZXBench project root first.');
  if (existsSync('apps/server/.env')) process.loadEnvFile('apps/server/.env');
  if (!process.env.DATABASE_URL) {
    failure = '缺少数据库配置，请先设置 DATABASE_URL 或初始化 apps/server/.env。';
    fail('Set DATABASE_URL or configure apps/server/.env first.');
  }
  const { PrismaClient } = createRequire(join(server, 'package.json'))('@prisma/client');
  const db = new PrismaClient();
  const models = await db.modelConfig.findMany({
    where: {provider:'openai',modelType:'tested'}, select:{id:true,name:true,baseUrl:true}
  }).finally(() => db.$disconnect());
  if (command === 'models') {
    for (const m of models) console.log(m.id, m.name);
    if (!models.length) console.log('Save an OpenAI-compatible tested model in Settings.');
    return;
  }
  const model = models.find(m => m.id === modelId);
  if (run && !model) {
    failure = '找不到已保存的 OpenAI 兼容被测模型，请重新选择。';
    fail('Unknown tested model. List eligible configurations with the models command.');
  }
  const store = resolve(read('OFFICE_STORAGE.json').officeDataRoot);
  const bytes = readFileSync('data/office/file-release-2.1.3.json');
  const release = JSON.parse(bytes);
  const { OFFICE_COMPOSITE_RELEASE, officeProfile } = await import(dist('officeComposite.js'));
  if (createHash('sha256').update(bytes).digest('hex') !== OFFICE_COMPOSITE_RELEASE ||
      release.cases.length !== 60 || new Set(release.cases.map(c => c.id)).size !== 60)
    fail('Expected the official Office 2.1.3 catalogue.');
  const python = process.env.ZXBENCH_OFFICE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  exec(python, ['-B','-X','utf8','scripts/verify_office_2_1.py','--suite',suite,'--preflight']);
  const image = spawnSync('docker', ['image','inspect','--format','{{.Id}}',release.candidateImage], {encoding:'utf8'});
  if (image.status !== 0 || image.stdout.trim() !== release.candidateImageId)
    fail('Candidate tag does not match the release. Check containerd image storage and reload the complete TAR.');
  // Match the runner's mkdir permissions and inherited ACLs for bind mounts.
  const temp = join(store,'zxbench-probe-' + randomUUID());
  mkdirSync(temp);
  const probe = join(temp,'ok');
  try {
    exec('docker', ['run','--rm','--pull','never','--network','none','--read-only','--user','65534:65534',
      '--cap-drop','ALL','--security-opt','no-new-privileges','--cpus','2','--memory','1g','--pids-limit','64',
      '--mount','type=bind,src='+temp+',dst=/output',
      '--entrypoint','python',release.candidateImageId,'-B','-c','open("/output/ok","w").write("ready")']);
    if (readFileSync(probe,'utf8') !== 'ready') fail('Office storage is not shared with Docker.');
  } finally {
    if (existsSync(probe)) unlinkSync(probe);
    rmdirSync(temp);
  }
  const { officeFileResults } = await import(dist('office/file-results.js'));
  const { OfficeWorkflow } = await import(dist('office/workflow.js'));
  const workflow = new OfficeWorkflow();
  const report = () => officeFileResults(id => workflow.call('get',{id}),suite);
  const releaseClaim = run ? claimBatch(store) : undefined;
  try {
    const initial = await report();
    if (initial?.cases?.length !== 60) fail('Office results service could not load the 60 tasks.');
    console.log('Office 2.1.3 ready: 60 tasks, storage writable, Docker images verified.');
    if (run) await runBatch({ model, store, release, officeProfile, OFFICE_COMPOSITE_RELEASE, initial, report });
  } finally { releaseClaim?.(); }
}

async function runBatch({ model, store, release, officeProfile, OFFICE_COMPOSITE_RELEASE, initial, report }) {
  failure = '已保存的批次与当前配置或办公套件不匹配，请使用原配置或新批次。';
  const profile = officeProfile(model.name,model.baseUrl);
  const rows = data => data.runs.filter(r => r.cohort === 'formal' && r.provenance === 'candidate' && r.batchId === batchId);
  for (const req of initial.modelRequests.filter(r => r.batchId === batchId)) {
    const saved = read(join(store,req.id,'request.json'));
    if (saved.modelConfigId !== modelId || officeProfile(saved.name, saved.baseUrl) !== profile ||
        saved.fileReleaseSha256 !== OFFICE_COMPOSITE_RELEASE) fail('Batch belongs to a different configuration or release.');
  }
  const done = new Set();
  for (const r of rows(initial)) {
    if (r.requestProfile !== profile) fail('Choose a separate batch ID for each endpoint.');
    if (!r.measurementIssue && Number.isFinite(r.score?.totalScore)) done.add(r.caseId);
  }
  console.log(batchId, 'measured', done.size, '/ 60');
  const scoresFor = data => {
    const scores = data.modelScores.filter(s => s.batchId === batchId && s.cohort === 'formal' && s.requestProfile === profile);
    if (scores.length > 1) fail('Multiple scoring groups for one office batch.');
    progress = {measured:scores[0]?.measuredCases ?? 0, delivered:scores[0]?.deliveredCases ?? 0};
    return scores;
  };
  let scores = scoresFor(initial);
  for (const [i,entry] of release.cases.entries()) {
    if (done.has(entry.id)) continue;
    if (pausing) return notify('paused');
    console.log(batchId, (i+1)+'/60', entry.id);
    failure = entry.id + ' 执行失败，请检查模型服务与办公执行记录后续跑。';
    notify('progress',{caseId:entry.id});
    await runCase(entry.id);
    failure = entry.id + ' 计分回执核验失败，请检查办公执行记录。';
    if (managed) scores = scoresFor(await report());
  }
  if (!managed) scores = scoresFor(await report());
  if (!managed) console.log(JSON.stringify(scores, null, 2));
  const total = scores[0];
  if (pausing && progress.measured < 60) return notify('paused');
  failure = '批次未取得全部 60 题的有效成绩，请检查无效测量后续跑。';
  if (scores.length !== 1 || total.requiredCases !== 60 || total.measuredCases !== 60 || !Number.isFinite(total.officeScore))
    fail('Incomplete batch. Review invalid measurements in Office results before resuming.');
  notify('completed',{score:total.officeScore});
}

main().catch(error => {
  if (managed) notify('failed',{message:failure});
  else console.error(error.message);
  process.exitCode = 1;
}).finally(() => { if (process.connected) process.disconnect(); });
