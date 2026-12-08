import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {writeRuntimeJson} from './lib/atomic-runtime-json.mjs';
test('concurrent runtime writers cannot expose partial JSON or collide on a shared temp file', async t => {
  fs.mkdirSync('work/atomic-runtime-test', { recursive: true });
  const directory = fs.mkdtempSync('work/atomic-runtime-test/case-');
  const file = path.resolve(directory, 'state.json');
  writeRuntimeJson(file, { writer: -1, text: '完整状态' });
  const module = new URL('./lib/atomic-runtime-json.mjs', import.meta.url).href;
  const code = `const { writeRuntimeJson } = await import(process.argv[1]);
    let saved = 0, contention = 0;
    for (let i = 0; i < 100; i++) {
      try {
        writeRuntimeJson(process.argv[2], { writer: Number(process.argv[3]), iteration: i, text: '完整状态' });
        saved++;
      } catch (error) {
        if (process.platform !== 'win32' || error.syscall !== 'rename' || !['EPERM','EACCES','EBUSY'].includes(error.code)) throw error;
        contention++;
      }
    }
    console.log(JSON.stringify({ saved, contention }));`;
  const children = [0, 1, 2].map(writer => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, module, file, String(writer)],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { errors += data; });
    return once(child, 'close').then(([status]) => {
      assert.equal(status, 0, errors);
      const result = JSON.parse(output);
      assert.equal(result.saved + result.contention, 100);
      assert.ok(result.saved > 0, 'Every writer must publish a snapshot');
      return result;
    });
  });
  let done = false, error;
  const writes = Promise.all(children).catch(failure => { error = failure; }).finally(() => { done = true; });
  let reads = 0;
  while (!done) {
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).text, '完整状态');
    reads++;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  const results = await writes;
  if (error) throw error;
  const contention = results.reduce((total, item) => total + item.contention, 0);
  if (contention) t.diagnostic('Bounded Windows rename failures: ' + contention);
  assert.ok(reads > 0);
  assert.equal(fs.readdirSync(directory).filter(name => name.includes('.tmp-')).length, 0);
});

test('snapshot replacement stays atomic through a transient Windows file lock', t => {
  fs.mkdirSync('work/atomic-runtime-test', { recursive: true });
  const directory = fs.mkdtempSync('work/atomic-runtime-test/case-');
  const file = path.resolve(directory, 'state.json');
  const oldValue = { writer: 1 };
  const newValue = { writer: 2 };
  writeRuntimeJson(file, oldValue);
  const rename = fs.renameSync;
  let attempts = 0;
  const sleep = t.mock.method(Atomics, 'wait', () => {
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), oldValue);
    return 'timed-out';
  });
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (++attempts <= 6) throw Object.assign(new Error('temporarily locked'), { code: 'EPERM' });
    return rename(from, to);
  });
  writeRuntimeJson(file, newValue);
  assert.equal(sleep.mock.callCount(), 6);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), newValue);
  assert.deepEqual(fs.readdirSync(directory), ['state.json']);
});

test('a persistent Windows lock preserves the published snapshot and cleans its temporary file', t => {
  fs.mkdirSync('work/atomic-runtime-test', { recursive: true });
  const directory = fs.mkdtempSync('work/atomic-runtime-test/case-');
  const file = path.resolve(directory, 'state.json');
  writeRuntimeJson(file, { writer: 1 });
  t.mock.method(Atomics, 'wait', () => 'timed-out');
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('locked'), { code: 'EPERM' }); });
  assert.throws(() => writeRuntimeJson(file, { writer: 2 }), { code: 'EPERM' });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { writer: 1 });
  assert.deepEqual(fs.readdirSync(directory), ['state.json']);
});
