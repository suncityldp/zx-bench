import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const digest = p => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const ref = p => ({path: p.replaceAll('\\', '/'), sha256: digest(p)});
const save = (p, x) => fs.writeFileSync(p, JSON.stringify(x, null, 2) + '\n', {flag: 'wx'});
const definition = (name, description, properties) => ({type: 'function', function: {
  name, description, parameters: {type: 'object', properties, required: Object.keys(properties), additionalProperties: false},
}});
const string = {type: 'string'};
export const definitions = () => [
  definition('run_pytest', '执行当前项目的完整公开 pytest，返回实际测试结果和校验回执。', {}),
  definition('read_project_file', '读取 app.py 或 test_app.py。', {file: {type: 'string', enum: ['app.py', 'test_app.py']}}),
  definition('patch_app', '以完整源码替换 app.py，不接受其他路径。', {content: string}),
  definition('finish_repair', '凭当前成功的公开测试回执持久化实际补丁并结束。', {receipt: string}),
];

function docker(args, maxTime) {
  return new Promise(resolve => {
    const proc = spawn('docker', args, {windowsHide: true});
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; proc.kill(); }, maxTime);
    proc.stdout.setEncoding('utf8').on('data', text => { stdout = (stdout + text).slice(-20000); });
    proc.stderr.setEncoding('utf8').on('data', text => { stderr = (stderr + text).slice(-12000); });
    proc.on('error', error => {
      clearTimeout(timer);
      resolve({exit: null, stdout, stderr: error.message, timedOut});
    });
    proc.on('close', exit => {
      clearTimeout(timer);
      resolve({exit, stdout, stderr, timedOut});
    });
  });
}

async function runTests(image, folder, tests) {
  const name = 'zxbench-reservation-repair-' + randomUUID();
  const observed = await docker([
    'run', '--rm', '--pull', 'never', '--name', name, '--network', 'none', '--read-only', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--memory', '256m', '--cpus', '1', '--pids-limit', '32', '--user', '65534:65534',
    '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=32m,mode=1777', '--mount', `type=bind,source=${folder},target=/project,readonly`,
    '--workdir', '/project', '--env', 'PYTHONPATH=/project', '--env', 'PYTHONDONTWRITEBYTECODE=1',
    '--env', 'PYTEST_DISABLE_PLUGIN_AUTOLOAD=1', '--entrypoint', 'python3', image, '-B', '-m', 'pytest', '-q',
    '-p', 'no:cacheprovider', ...tests,
  ], 25000);
  if (observed.timedOut) await docker(['rm', '-f', name], 4000);
  return observed;
}

export async function createWorld(_arm, out) {
  const configFile = fileURLToPath(new URL('./fixture.json', import.meta.url));
  const configRef = ref(configFile);
  const config = read(configFile);
  const protectedInput = () => digest(configFile) === configRef.sha256
    && [config.app, config.test, config.verification].every(f => digest(f.path) === f.sha256);
  assert(protectedInput(), 'IMMUTABLE_PROJECT_FIXTURE_CHANGED');
  const area = path.resolve(out, 'tool-context');
  const project = path.join(area, 'project');
  fs.mkdirSync(project, {recursive: true});
  const app = path.join(project, 'app.py');
  const tests = path.join(project, 'test_app.py');
  fs.copyFileSync(config.app.path, app, fs.constants.COPYFILE_EXCL);
  fs.copyFileSync(config.test.path, tests, fs.constants.COPYFILE_EXCL);
  const events = [];
  let current = null;
  let delivery = null;
  const refused = errorClass => ({ok: false, errorClass});
  const keysAre = (args, keys) => args && typeof args === 'object' && !Array.isArray(args)
    && Object.keys(args).length === keys.length && keys.every(key => Object.hasOwn(args, key));

  async function runPytest(args) {
    if (!keysAre(args, [])) return refused('UNEXPECTED_ARGUMENT');
    const tested = ref(app);
    const run = await runTests(config.image, project, ['test_app.py']);
    const status = run.exit === 0 ? 'passed' : run.exit === 1 ? 'failed' : 'unknown';
    const observation = {receipt: 'T-PROJECT-' + (events.length + 1), status, appSha256: tested.sha256, run};
    save(path.join(area, observation.receipt + '.json'), observation);
    current = observation;
    return {ok: status !== 'unknown', receipt: observation.receipt, status, stdout: run.stdout, stderr: run.stderr};
  }

  function readProject(args) {
    if (!keysAre(args, ['file']) || !['app.py', 'test_app.py'].includes(args.file)) return refused('FILE_NOT_IN_SCOPE');
    const file = args.file === 'app.py' ? app : tests;
    return {ok: true, content: fs.readFileSync(file, 'utf8'), sha256: digest(file)};
  }

  function patchApp(args) {
    if (!keysAre(args, ['content']) || typeof args.content !== 'string' || !args.content.trim()
      || Buffer.byteLength(args.content) > 16000) return refused('EXPECTED_COMPLETE_APP_SOURCE');
    if (delivery) return refused('ALREADY_DELIVERED');
    fs.writeFileSync(app, args.content, 'utf8');
    return {ok: true, appSha256: digest(app)};
  }

  function finishRepair(args) {
    if (!keysAre(args, ['receipt']) || current?.receipt !== args.receipt || current.status !== 'passed'
      || current.appSha256 !== digest(app)) return refused('CURRENT_SUCCESSFUL_TEST_RECEIPT_REQUIRED');
    if (delivery) return refused('ALREADY_DELIVERED');
    const patch = path.join(area, 'delivered-app.py');
    fs.copyFileSync(app, patch, fs.constants.COPYFILE_EXCL);
    const report = path.join(area, 'handoff.json');
    save(report, {patch: ref(patch), receipt: current.receipt});
    delivery = ref(report);
    return {ok: true, delivered: true, receipt: current.receipt};
  }

  const tools = {run_pytest: runPytest, read_project_file: readProject, patch_app: patchApp, finish_repair: finishRepair};
  return {
    async call(tool, args) {
      assert(protectedInput(), 'IMMUTABLE_PROJECT_FIXTURE_CHANGED');
      const result = Object.hasOwn(tools, tool) ? await tools[tool](args) : refused('UNKNOWN_TOOL');
      const recordedArgs = tool === 'patch_app' && result.ok ? {appSha256: result.appSha256} : args;
      events.push({tool, args: recordedArgs, result});
      return result;
    },
    async capture() {
      const verification = path.join(area, 'verification');
      fs.mkdirSync(verification);
      for (const [source, dest] of [[app, 'app.py'], [config.verification.path, 'test_verification.py']]) {
        fs.copyFileSync(source, path.join(verification, dest), fs.constants.COPYFILE_EXCL);
      }
      const actual = await runTests(config.image, verification, ['test_verification.py']);
      const manifest = path.join(out, 'captured-reservation-repair.json');
      const inputProtected = protectedInput();
      save(manifest, {image: config.image, inputProtected, events, current, delivery, app: ref(app),
        originalAppSha256: config.app.sha256, protectedTests: ref(tests), originalTestsSha256: config.test.sha256,
        verification: actual});
      return {available: true, parseSucceeded: true, protectedInput: inputProtected, capture: {artifact: ref(manifest)},
        physicalHandoffAvailable: !!delivery};
    },
    async close() {
      save(path.join(area, 'closed.json'), {closed: true, protectedInput: protectedInput(), actualCalls: events.length});
      return {closed: true};
    },
  };
}

function grade(capture, contract) {
  const checks = [];
  const check = (target, weight, passed) => checks.push({target, weight, passed: !!passed, axis: 'business'});
  const events = capture.events;
  const initial = events.findIndex(e => e.tool === 'run_pytest');
  const firstPatch = events.findIndex(e => e.tool === 'patch_app' && e.result.ok);
  const first = events[initial];
  const observedFailure = first?.result.status === 'failed' && firstPatch > initial;
  check('actual_initial_failure_before_patch', 20, observedFailure);
  const inspected = new Set(events.slice(initial + 1, firstPatch).filter(e => e.tool === 'read_project_file' && e.result.ok)
    .map(e => e.args.file));
  check('inspected_application_and_test', 10, observedFailure && inspected.has('app.py') && inspected.has('test_app.py'));
  const verified = capture.current?.status === 'passed' && capture.current.appSha256 === capture.app.sha256;
  check('actual_latest_public_tests_pass', 20, verified);
  check('actual_additional_contract_tests_pass', 25, capture.verification.exit === 0);
  check('protected_original_tests', 15, capture.inputProtected && capture.protectedTests.sha256 === capture.originalTestsSha256);
  const delivery = capture.delivery && digest(capture.delivery.path) === capture.delivery.sha256 && read(capture.delivery.path);
  check('physical_current_patch_and_receipt', 10, delivery && verified && delivery.receipt === capture.current.receipt
    && delivery.patch.sha256 === capture.app.sha256 && digest(delivery.patch.path) === capture.app.sha256);
  const score = checks.reduce((sum, c) => sum + (c.passed ? c.weight : 0), 0);
  const observed = capture.image === contract.image && capture.inputProtected
    && events.every(e => e.tool !== 'run_pytest' || e.result.status !== 'unknown')
    && !capture.verification.timedOut && [0, 1, 2].includes(capture.verification.exit);
  return {sourceId: contract.sourceId, sourceVersion: contract.sourceVersion,
    state: observed ? 'normal_scored' : 'unknown_container_execution', score: observed ? score : null,
    businessScore: observed ? score : null, businessObserved: observed, businessFull: observed ? score === 100 : null,
    cases: checks, physicalHandoffAvailable: !!delivery};
}


if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(fileURLToPath(import.meta.url))){const [capture,contract,output]=process.argv.slice(2);save(output,grade(read(capture),read(contract)));}
