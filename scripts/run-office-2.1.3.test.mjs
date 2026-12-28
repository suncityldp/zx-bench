import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const runner = fileURLToPath(new URL('./run-office-2.1.3.mjs', import.meta.url));

// Run the actual CLI and IPC protocol with a local test catalogue and no model, database or Docker.
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'office-runner-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (name, body = '') => {
    const file = join(cwd, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  };
  const cases = Array.from({length:60}, (_, i) => ({id:'OFF-' + (i + 1)}));
  const release = JSON.stringify({cases, candidateImageId:'image'});
  write('OFFICE_STORAGE.json', JSON.stringify({officeDataRoot:cwd}));
  write('data/office/file-release-2.1.3.json', release);
  write('apps/server/package.json', '{"type":"module"}');
  write('apps/server/node_modules/@prisma/client/index.js', `
    exports.PrismaClient = class {
      modelConfig = {findMany: async () => [{id:'model', name:'test', baseUrl:'https://private.invalid'}]};
      $disconnect() {}
    };
  `);
  write('apps/server/dist/officeComposite.js', `
    export const OFFICE_COMPOSITE_RELEASE = '${createHash('sha256').update(release).digest('hex')}';
    export const officeProfile = () => 'p';
  `);
  write('apps/server/dist/office/workflow.js', 'export class OfficeWorkflow {}');
  write('apps/server/dist/office/file-results.js', `
    import { existsSync } from 'node:fs';
    export function officeFileResults() {
      const {cases} = ${release};
      const group = {batchId:'batch', cohort:'formal', requestProfile:'p'};
      const runs = cases.map(({id}, i) => ({
        ...group, caseId:id, provenance:'candidate', score:{totalScore:0},
        measurementIssue:i >= 58 && !existsSync('done-' + id)
      }));
      const n = runs.filter(r => !r.measurementIssue).length;
      return {cases, runs, modelRequests:[], modelScores:[{...group, requiredCases:60,
        measuredCases:n, deliveredCases:n-58, officeScore:n === 60 ? 0 : null}]};
    }
  `);
  write('mock-preflight.mjs', `
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    import { writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    cp.spawnSync = (bin, args) => {
      if (bin === 'docker' && args[0] === 'run') {
        const mount = args[args.indexOf('--mount') + 1];
        writeFileSync(join(mount.slice('type=bind,src='.length, -',dst=/output'.length), 'ok'), 'ready');
      }
      return {status:0, stdout:'image'};
    };
    syncBuiltinESMExports();
  `);
  write('apps/server/node_modules/tsx/dist/cli.mjs', `
    import { existsSync, writeFileSync } from 'node:fs';
    import { setTimeout } from 'node:timers/promises';
    const id = process.argv[3];
    writeFileSync('started-' + id, '', {flag:'wx'});
    for (let i = 0; !existsSync('release-' + id); i++) {
      if (i > 500) throw new Error('Timeout');
      await setTimeout(10);
    }
    if (existsSync('fail')) throw new Error('private response or token');
    writeFileSync('done-' + id, '');
  `);
  const env = {...process.env, DATABASE_URL:'file:mock'};
  const execArgv = ['--import', pathToFileURL(join(cwd, 'mock-preflight.mjs')).href];
  function start() {
    const child = fork(runner, ['run', 'model', 'batch'], {cwd, env, execArgv, silent:true});
    const messages = [];
    child.on('message', message => messages.push(message));
    // On Windows, a parent-initiated disconnect may emit exit without close.
    const exit = once(child, 'exit').then(([code]) => code);
    return {child, messages, exit};
  }
  return {write, start, cwd, env, execArgv};
}

test('pause finishes one case, excludes concurrent runners and resumes past valid zeroes', async t => {
  const {write, start, cwd} = fixture(t);
  const first = start();
  const [progress] = await once(first.child, 'message');
  assert.deepEqual(progress, {type:'progress', caseId:'OFF-59', measured:58, delivered:0});
  first.child.send({type:'pause'});
  const duplicate = start();
  assert.equal(await duplicate.exit, 1);
  assert.equal(duplicate.messages[0].type, 'failed');
  assert.match(duplicate.messages[0].message, /当前批次/);
  write('release-OFF-59');
  assert.equal(await first.exit, 0);
  assert.deepEqual(first.messages[1], {type:'paused', measured:59, delivered:1});
  assert.equal(existsSync(join(cwd, 'started-OFF-60')), false);

  const last = start();
  await once(last.child, 'message');
  last.child.send({type:'pause'});
  write('release-OFF-60');
  assert.equal(await last.exit, 0);
  assert.deepEqual(last.messages, [
    {type:'progress', caseId:'OFF-60', measured:59, delivered:1},
    {type:'completed', measured:60, delivered:2, score:0}
  ]);
});

test('IPC disconnect stops dispatch after the active case', async t => {
  const {write, start, cwd} = fixture(t);
  const run = start();
  await once(run.child, 'message');
  run.child.disconnect();
  write('release-OFF-59');
  assert.equal(await run.exit, 0);
  assert.equal(existsSync(join(cwd, 'done-OFF-59')), true);
  assert.equal(existsSync(join(cwd, 'started-OFF-60')), false);
});

test('worker error preserves progress and hides provider details', async t => {
  const {write, start} = fixture(t);
  write('fail');
  write('release-OFF-59');
  const run = start();
  assert.equal(await run.exit, 1);
  const failure = run.messages.at(-1);
  assert.equal(failure.type, 'failed');
  assert.equal(failure.measured, 58);
  assert.match(failure.message, /OFF-59/);
  assert.doesNotMatch(JSON.stringify(run.messages), /private|token|https:/);
});

test('standalone check works with environment-only configuration and reports missing database', t => {
  const {cwd, env, execArgv} = fixture(t);
  const check = () => spawnSync(process.execPath, [...execArgv, runner, 'check'], {cwd, env, encoding:'utf8'});
  assert.equal(check().status, 0);
  delete env.DATABASE_URL;
  const missing = check();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /DATABASE_URL/);
});
