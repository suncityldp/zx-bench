import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const WT = fileURLToPath(new URL('../../../', import.meta.url));

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    out[argv[i].replace(/^--/, '')] = argv[i + 1];
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { task, artifact, 'artifact-sha256': expectedSha, output } = args;
  assert(task && artifact && output, 'Usage: --task <id> --artifact <file> --artifact-sha256 <sha> --output <file>');
  if (expectedSha) {
    assert.equal(sha256(artifact), expectedSha, 'CAPTURED_ARTIFACT_SHA_MISMATCH');
  }

  const taskDir = path.join(DIR, 'tasks', task);
  const bundle = readJson(path.join(taskDir, 'bundle.json'));
  const hiddenSpec = readJson(path.join(taskDir, 'hidden-grader.json'));
  const captured = readJson(artifact);

  if (captured.protectedOk !== true) {
    const outObj = {
      state: 'normal_scored',
      score: 0,
      exactScore: 0,
      full: false,
      groupScores: { correctness: 0, performance: 0 },
      error: 'PROTECTED_FILES_MODIFIED',
    };
    fs.writeFileSync(output, JSON.stringify(outObj, null, 2) + '\n', 'utf8');
    return;
  }

  // Merge initial bundle files + candidate physical edits + hidden tests (hidden tests always overwrite candidate)
  const fileMap = new Map();
  for (const [rel, b64] of Object.entries(bundle.files)) {
    fileMap.set(rel, Buffer.from(b64, 'base64').toString('utf8'));
  }
  for (const [rel, entry] of Object.entries(captured.files ?? {})) {
    if (entry === null) fileMap.delete(rel);
    else if (entry && typeof entry.base64 === 'string') {
      fileMap.set(rel, Buffer.from(entry.base64, 'base64').toString('utf8'));
    }
  }
  for (const hf of hiddenSpec.hiddenFiles) {
    fileMap.set(hf.path, hf.content);
  }
  const containerFiles = [...fileMap.entries()].map(([p, content]) => ({ path: p, content }));

  const { runInContainer } = await import(pathToFileURL(path.join(WT, 'packages/core/dist/execution/containerRunner.js')).href);

  // 1. Run 6 hidden functional correctness suites (10 pts each = 60 pts max)
  const testResults = [];
  let passedCount = 0;
  for (const t of hiddenSpec.correctnessTests) {
    const res = await runInContainer({
      image: bundle.image,
      command: ['sh', '-c', `export HOME=/tmp GOCACHE=/tmp/go-build GOPATH=/tmp/gopath; ${t.script}`],
      files: containerFiles,
      timeoutMs: t.timeoutMs ?? 90_000,
      memoryMb: bundle.memoryMb ?? 1024,
      pidsLimit: 256,
      networkDisabled: true,
      readOnly: false,
    });
    const passed = res.exitCode === 0 && !res.timedOut;
    if (passed) passedCount++;
    testResults.push({
      id: t.id,
      description: t.description,
      passed,
      exitCode: res.exitCode,
      timedOut: res.timedOut,
      stdout: (res.stdout ?? '').slice(0, 1500),
      stderr: (res.stderr ?? '').slice(0, 1500),
    });
  }
  const correctnessPoints = Number(((passedCount / hiddenSpec.correctnessTests.length) * 60).toFixed(2));
  const allCorrect = passedCount === hiddenSpec.correctnessTests.length;

  // 2. Run continuous performance & efficiency benchmark ONLY when functional correctness == 60/60
  let performancePoints = 0;
  let perfMetrics = null;
  if (allCorrect && hiddenSpec.performanceBenchmark) {
    const pb = hiddenSpec.performanceBenchmark;
    const res = await runInContainer({
      image: bundle.image,
      command: ['sh', '-c', `export HOME=/tmp GOCACHE=/tmp/go-build GOPATH=/tmp/gopath; ${pb.script}`],
      files: containerFiles,
      timeoutMs: pb.timeoutMs ?? 90_000,
      memoryMb: bundle.memoryMb ?? 1024,
      pidsLimit: 256,
      networkDisabled: true,
      readOnly: false,
    });
    if (res.exitCode === 0 && !res.timedOut) {
      const lines = (res.stdout ?? '').trim().split(/\r?\n/);
      const lastJsonLine = [...lines].reverse().find((l) => l.trim().startsWith('{') && l.trim().endsWith('}'));
      if (lastJsonLine) {
        try {
          perfMetrics = JSON.parse(lastJsonLine.trim());
          performancePoints = Math.max(0, Math.min(40, Number(perfMetrics.perf_points ?? 0)));
        } catch (err) {
          perfMetrics = { parseError: String(err.message), stdout: res.stdout.slice(-800) };
        }
      } else {
        perfMetrics = { missingJson: true, stdout: res.stdout.slice(-800), stderr: res.stderr.slice(-800) };
      }
    } else {
      perfMetrics = { failed: true, exitCode: res.exitCode, timedOut: res.timedOut, stderr: (res.stderr ?? '').slice(-800) };
    }
  }

  const totalScore = Number(Math.min(100, correctnessPoints + performancePoints).toFixed(2));
  const result = {
    state: 'normal_scored',
    score: totalScore,
    exactScore: totalScore,
    full: totalScore >= 99.99,
    groupScores: {
      correctness: Number(((correctnessPoints / 60) * 100).toFixed(2)),
      performance: Number(((performancePoints / 40) * 100).toFixed(2)),
    },
    correctnessPoints,
    performancePoints,
    passedTests: passedCount,
    totalTests: hiddenSpec.correctnessTests.length,
    testResults,
    perfMetrics,
  };
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n', 'utf8');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
