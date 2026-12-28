// MIT. Run from the ZXBench v0.4.2 source root. Only "run" makes model requests.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, rmdirSync, unlinkSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';

const [command, modelId, batchId, ...extra] = process.argv.slice(2);
const suite = 'formal-2.1.3';
const root = process.cwd();
const server = resolve('apps/server');
const dist = file => pathToFileURL(join(server, 'dist', file)).href;
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const usage = 'node run-office-2.1.3.mjs check | models | run MODEL_CONFIG_ID BATCH_ID';
const fail = message => { throw new Error(message); };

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
  process.loadEnvFile('apps/server/.env');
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
  if (run && !model) fail('Unknown tested model. List eligible configurations with the models command.');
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
  const initial = await report();
  if (initial?.cases?.length !== 60) fail('Office results service could not load the 60 tasks.');
  console.log('Office 2.1.3 ready: 60 tasks, storage writable, Docker images verified.');
  if (!run) return;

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
  for (const [i,entry] of release.cases.entries()) {
    if (done.has(entry.id)) continue;
    console.log(batchId, (i+1)+'/60', entry.id);
    exec(process.execPath,['apps/server/node_modules/tsx/dist/cli.mjs','scripts/office-anchor-file-run.mts',
      entry.id,modelId,suite,'--batch='+batchId]);
  }
  const results = await report();
  const scores = results.modelScores.filter(s => s.batchId === batchId && s.cohort === 'formal' && s.requestProfile === profile);
  console.log(JSON.stringify(scores, null, 2));
  const total = scores[0];
  if (scores.length !== 1 || total.requiredCases !== 60 || total.measuredCases !== 60 || !Number.isFinite(total.officeScore))
    fail('Incomplete batch. Review invalid measurements in Office results before resuming.');
}

main().catch(e => { console.error(e.message); process.exitCode = 1; });
