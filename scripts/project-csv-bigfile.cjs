'use strict';
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigcsv-'));
  const input = path.join(dir, 'in.csv');
  const out = path.join(dir, 'out.csv');
  // Each pair of short and long ASCII records occupies exactly 2000 bytes.
  const padding = ['x'.repeat(45), 'y'.repeat(1925)];
  const record = i => 'sku' + String(i).padStart(6, '0') + ',' + padding[i % 2] + ',123';
  const target = 1_000_000_000;
  const rows = 1_000_000;
  const fd = fs.openSync(input, 'wx');
  for (let base = 0; base < rows; base += 1000) {
    const block = Array.from({length: 1000}, (_, i) => record(base + i)).join('\n') + '\n';
    fs.writeFileSync(fd, block);
  }
  fs.closeSync(fd);
  assert.equal(fs.statSync(input).size, target);

  const child = spawn(process.execPath,
    [path.join(__dirname, 'dist', 'tests', 'hidden', 'run_pipeline.js'), input, out],
    { cwd: path.join(__dirname, '..', '..'), stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', data => { stderr = (stderr + data).slice(-2048); });
  const [code] = await once(child, 'close');
  assert.equal(code, 0, stderr);
  const peakKB = Number(/ZX_PEAK_KIB=(\d+)/.exec(stderr)?.[1]);
  assert.ok(peakKB > 0, 'missing child peak RSS');
  console.log('bytes=' + target + ' peakKiB=' + peakKB);
  assert.ok(peakKB < 150 * 1024, 'peak RSS must be below 150 MiB');
  if (fs.existsSync(out + '.rejects')) assert.equal(fs.statSync(out + '.rejects').size, 0);

  let rest = '', seen = 0;
  for await (const chunk of fs.createReadStream(out, { encoding: 'utf8', highWaterMark: 512 * 1024 })) {
    const lines = (rest + chunk).split(/\r?\n/);
    rest = lines.pop();
    assert.ok(rest.length <= 1940, 'overlong record');
    for (const line of lines) assert.equal(line, record(seen++));
  }
  if (rest) assert.equal(rest, record(seen++));
  assert.equal(seen, rows);
  console.log('BIGFILE-OK rows=' + seen);
}
main();