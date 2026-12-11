import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {materializeProjectV3,witnessedSuiteV3,benchmarkOutputV3} from './project-evidence-v3.mjs';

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
  const hiddenSpec = readJson(path.join(DIR, 'reviewed-hidden-v6.1', task + '.json'));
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

  const parent=process.env.TEMP??process.env.TMP;
  assert(parent,'Project qualification requires an explicit temporary directory');
  const containerFiles=['unittest-witness-v3.py','node-witness-v3.mjs'].map(name=>({path:name,content:fs.readFileSync(path.join(DIR,name),'utf8')}));

  const { runInContainer } = await import(pathToFileURL(path.join(WT, 'packages/core/dist/execution/containerRunner.js')).href);

  // 1. Run 6 hidden functional correctness suites (10 pts each = 60 pts max)
  const testResults = [];
  let passedCount = 0;
  for (const t of hiddenSpec.correctnessTests) {
    const executions=[];
    for(const [configuration,script]of [['valgrind_ubsan',t.script],['asan_lsan_ubsan',t.sanitizerScript]]){
      assert(typeof script==='string'&&script.length>0,'Missing required sanitizer command');
      const witness=witnessedSuiteV3(script,hiddenSpec.hiddenFiles);
      const project=materializeProjectV3(captured,witness.files,parent);
      try{
        const res=await runInContainer({image:bundle.image,command:['sh','-c','cd /project && '+witness.command],files:containerFiles,
          timeoutMs:t.timeoutMs??90000,memoryMb:bundle.memoryMb??1024,pidsLimit:256,networkDisabled:true,readOnly:true,mounts:[{src:project,dst:'/project'}]});
        executions.push({configuration,passed:witness.check(res),completionWitness:witness.check(res),witnessKind:witness.kind,
          exitCode:res.exitCode,timedOut:res.timedOut,stdout:(res.stdout??'').slice(0,1500),stderr:(res.stderr??'').slice(0,3000)});
      }finally{
        assert(path.resolve(project).startsWith(path.resolve(parent)+path.sep+'native-project-v3-'));
        await fs.promises.rm(project,{recursive:true,force:true});
      }
    }
    const passed=executions.every(run=>run.passed);
    if(passed)passedCount++;
    testResults.push({id:t.id,description:t.description,passed,completionWitness:passed,executions});
  }
  const correctnessPoints = Number(((passedCount / hiddenSpec.correctnessTests.length) * 60).toFixed(2));
  const allCorrect = passedCount === hiddenSpec.correctnessTests.length;

  // 2. Run continuous performance & efficiency benchmark ONLY when functional correctness == 60/60
  let performancePoints = 0;
  let perfMetrics = null;
  if (allCorrect && hiddenSpec.performanceBenchmark) {
    const pb = hiddenSpec.performanceBenchmark;
    const witness=witnessedSuiteV3(pb.script,hiddenSpec.hiddenFiles);
    const project=materializeProjectV3(captured,witness.files,parent);
    const res = await runInContainer({
      image: bundle.image,
      command: ['sh', '-c', `export HOME=/tmp GOCACHE=/tmp/go-build GOPATH=/tmp/gopath GOMAXPROCS=2; cd /project && ${witness.command}`],
      files: containerFiles,
      timeoutMs: pb.timeoutMs ?? 90_000,
      memoryMb: bundle.memoryMb ?? 1024,
      pidsLimit: 256,
      networkDisabled: true,
      readOnly: true,
      mounts:[{src:project,dst:'/project'}],
    });
    assert(path.resolve(project).startsWith(path.resolve(parent)+path.sep+'native-project-v3-'));
    await fs.promises.rm(project,{recursive:true,force:true});
    if (witness.check(res)) {
      const lastJsonLine = benchmarkOutputV3(res);
      if (lastJsonLine) {
        try {
          perfMetrics = JSON.parse(lastJsonLine.trim());
          assert(typeof perfMetrics.perf_points==='number'&&Number.isFinite(perfMetrics.perf_points),'Invalid benchmark points');
          performancePoints = Math.max(0, Math.min(40, perfMetrics.perf_points));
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
