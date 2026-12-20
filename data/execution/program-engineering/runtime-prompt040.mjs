import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const WT = fileURLToPath(new URL('../../../', import.meta.url));

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const saveJson = (p, obj) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', { flag: 'wx' });
};

let cachedSessionClass = null;
async function getSessionClass() {
  if (cachedSessionClass) return cachedSessionClass;
  const mod = await import(pathToFileURL(path.join(WT, 'packages/core/dist/execution/sessionRunner.js')).href);
  cachedSessionClass = mod.DockerSession;
  return cachedSessionClass;
}

function dockerExec(container, args, timeoutMs = 120_000, maxOutputChars = 64_000) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    execFile(
      'docker',
      ['exec', container, ...args],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        resolve({
          exitCode: err ? (typeof err.code === 'number' ? err.code : null) : 0,
          timedOut: Boolean(err?.killed),
          outputLimitExceeded: err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
          stdout: maxOutputChars ? (stdout ?? '').slice(0, maxOutputChars) : (stdout ?? ''),
          stderr: maxOutputChars ? (stderr ?? '').slice(0, maxOutputChars) : (stderr ?? ''),
          durationMs: Date.now() - t0,
        });
      },
    );
  });
}

export function definitions() {
  return [
    {
      type: 'function',
      function: {
        name: 'run_sh',
        description:
          'Execute a shell command inside the isolated Docker container in /workspace/project. ' +
          'Use standard CLI tools (ls, find, grep, cat, sed, python3, node, go, etc.) to inspect files, reproduce incidents, edit project source files in place, and run tests/benchmarks. ' +
          'No network access. Final physical files under /workspace/project are captured and graded in a fresh container.',
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: 'Shell command executed via sh -c in /workspace/project' },
          },
          required: ['command'],
          additionalProperties: false,
        },
      },
    },
  ];
}

export async function createWorld(arm, out) {
  const taskDir = path.join(DIR, 'tasks', arm);
  const bundlePath = path.join(taskDir, 'bundle-prompt040.json');
  assert(fs.existsSync(bundlePath), `Missing task bundle: ${bundlePath}`);
  const bundle = readJson(bundlePath);

  fs.mkdirSync(path.join(out, 'temp'), { recursive: true });
  process.env.TEMP = path.join(out, 'temp');
  process.env.TMP = path.join(out, 'temp');

  const DockerSession = await getSessionClass();
  const s = await DockerSession.create({
    image: bundle.image,
    memoryMb: bundle.memoryMb ?? 1024,
    pidsLimit:256,
    workspaceMb: 512,
    timeoutMs: 1_500_000,
    maxOutputBytes: 16 * 1024 * 1024,
    files: [{ path: 'bundle.json', content: fs.readFileSync(bundlePath, 'utf8') }],
  });

  saveJson(path.join(out, 'owned-world.json'), {
    task: arm,
    containerName: s.containerName,
    workspaceRoot: s.workspaceRoot,
    image: bundle.image,
    imageId: s.imageId,
    goldMounted: false,
  });

  // Unpack bundle.json into /workspace/project using python3 or node (available across all 3 images, or sh+base64!)
  const unpackScript = [
    'set -e',
    'mkdir -p /workspace/project',
    'mkdir -p /workspace/zxb-gotmp /workspace/zxb-gocache /workspace/zxb-gopath',
    bundle.unpackCmd,
  ].join('\n');
  const boot = await dockerExec(s.containerName, ['sh', '-c', unpackScript], 60_000);
  saveJson(path.join(out, 'setup.json'), boot);
  if (boot.exitCode !== 0) {
    await s.close();
    saveJson(path.join(out, 'world-closed.json'), { containerName: s.containerName, closeReturned: true });
    throw new Error('Failed to unpack task bundle: ' + boot.stderr);
  }

  const startedAt = Date.now();
  let ordinal = 0;
  let closed = false;

  return {
    session: s,
    async call(tool, args, _remainingMs, budget) {
      assert.equal(tool, 'run_sh');
      assert.equal(typeof args?.command, 'string');
      const left = Math.max(1000, (budget?.deadlineAt ?? startedAt + 1_200_000) - Date.now());
      const i = ++ordinal;
      saveJson(path.join(out, `tool-${i}.request.json`), {
        tool,
        command: args.command,
        at: new Date().toISOString(),
        remainingMs: left,
      });
      const res = await dockerExec(
        s.containerName,
        ['sh', '-c', `export HOME=/tmp GOCACHE=/workspace/zxb-gocache GOPATH=/workspace/zxb-gopath GOTMPDIR=/workspace/zxb-gotmp GOMAXPROCS=2 GOFLAGS=-p=1; cd /workspace/project && ${args.command}`],
        Math.min(120_000, left),
      );
      saveJson(path.join(out, `tool-${i}.result.json`), res);
      return {
        ...res,
        ok: res.exitCode === 0 && !res.timedOut,
        errorClass: res.timedOut ? 'timeout' : res.exitCode !== 0 ? 'non_zero_exit' : null,
        executionBudget: {
          remainingAssistantReplies: budget?.remainingReplies ?? null,
          trajectoryMillisecondsRemaining: Math.max(0, (budget?.deadlineAt ?? startedAt + 1_200_000) - Date.now()),
        },
      };
    },

    async capture() {
      // Docker copies bytes outside the candidate interpreter; source deletion,
      // binary resources and startup modules cannot alter the capture program.
      const archivePath=path.join(out,'physical-project.tar');
      const archive=await new Promise((resolve,reject)=>execFile('docker',['exec','--user','0',s.containerName,'/bin/tar','-c','-C','/workspace/project','.'],
        {timeout:60000,windowsHide:true,maxBuffer:256*1024*1024,encoding:null},(error,stdout)=>error?reject(error):resolve(stdout)));
      fs.writeFileSync(archivePath,archive,{flag:'wx'});
      const manifestPath=path.join(out,'physical-project-manifest.json');
      const {resolveFrozenGraderCommand}=await import(pathToFileURL(path.join(WT,'packages/core/dist/evaluators/structuredPythonRuntime.js')).href);
      await new Promise((resolve,reject)=>execFile(resolveFrozenGraderCommand('python'),['-I',path.join(DIR,'capture-project-v3.py'),archivePath,manifestPath],
        {timeout:60000,windowsHide:true},error=>error?reject(error):resolve()));
      const parsed=readJson(manifestPath);
      parsed.protectedOk=bundle.protectedFiles.every(rel=>parsed.files[rel]?.type==='file'
        &&crypto.createHash('sha256').update(Buffer.from(parsed.files[rel].base64,'base64')).digest('hex')
          ===crypto.createHash('sha256').update(Buffer.from(bundle.files[rel],'base64')).digest('hex'));
      const artifactPath=path.join(out,'captured-project.json');saveJson(artifactPath,{task:arm,...parsed});
      return {available:true,parseSucceeded:true,protectedInput:true,protectedFilesIntact:parsed.protectedOk,
        state:'physical_project_captured_v3',capture:{artifact:{path:artifactPath,sha256:sha256(artifactPath)},archive:{path:archivePath,sha256:sha256(archivePath)}}};
    },

    async close() {
      if (closed) return;
      closed = true;
      await s.close();
      saveJson(path.join(out, 'world-closed.json'), { containerName: s.containerName, closeReturned: true });
    },
  };
}
