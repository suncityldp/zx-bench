import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { collectImageContracts, defaultDockerBank } from './check-docker-images.mjs';
import { verifySavedArchive } from './export-docker-images.mjs';
import { ensureArchive, planPreparation, prepareDockerImages, selectScenarios, validateRuntimeManifest } from './prepare-docker-images.mjs';

const id = `sha256:${'a'.repeat(64)}`, config = `sha256:${'b'.repeat(64)}`;
const spec = { image: 'python:test', imageId: id, configDigest: config, imageIdKind: 'oci_index', platform: 'linux/amd64',
  source: { type: 'registry', repository: 'python', digest: id } };
const manifest = { schemaVersion: 1, images: [spec] };
const contracts = [{ image: spec.image, expectedImageId: id, scenarioIds: ['a'] }];
const makeHost = (current, store = 'containerd') => {
  const state = new Map(current ? [[spec.image, current]] : []), calls = [], mutations = [];
  const run = args => {
    calls.push(args);
    if (args[0] === 'version') return { status: 0, stdout: JSON.stringify({ Os: 'linux', Arch: 'amd64' }) };
    if (args[0] === 'info') return { status: 0, stdout: JSON.stringify(store === 'containerd' ? [['driver-type', 'io.containerd.snapshotter.v1']] : []) };
    const value = state.get(args[2]);
    return value ? { status: 0, stdout: JSON.stringify([{ Id: value, Os: 'linux', Architecture: 'amd64' }]) }
      : { status: 1, stderr: 'No such image' };
  };
  const command = async args => {
    mutations.push(args);
    if (args[0] === 'pull') state.set(args[1], id);
    if (args[1] === 'tag') state.set(args[3], state.get(args[2]));
    if (args[1] === 'load') state.set(spec.image, id);
  };
  return { run, command, state, calls, mutations, log: () => {} };
};

test('ready images and dry-run plans perform no downloads or mutations', async () => {
  const ready = makeHost(id);
  assert.equal((await prepareDockerImages({ contracts, manifest }, ready)).ready, true);
  assert.equal(ready.mutations.length, 0);
  const missing = makeHost();
  const plan = await prepareDockerImages({ contracts, manifest, checkOnly: true }, missing);
  assert.equal(plan.entries[0].action, 'pull');
  assert.equal(missing.mutations.length, 0);
});

test('an unavailable daemon stops before cached image inspection or network work', async () => {
  const calls = [];
  const host = { run: args => { calls.push(args); return { status: 1, stdout: '', stderr: 'Docker unavailable' }; },
    command: async () => { throw new Error('No mutations allowed'); }, log: () => {} };
  const plan = await prepareDockerImages({ contracts, manifest, checkOnly: true }, host);
  assert.equal(plan.blocked, true);
  assert(calls.every(args => ['info', 'version'].includes(args[0])));
});

test('pulls by immutable digest, validates before retagging, and skips on subsequent runs', async () => {
  const host = makeHost('wrong');
  assert.equal((await prepareDockerImages({ contracts, manifest }, host)).ready, true);
  assert.deepEqual(host.mutations, [['pull', `python@${id}`], ['image', 'tag', `python@${id}`, 'python:test']]);
  await prepareDockerImages({ contracts, manifest }, host);
  assert.equal(host.mutations.length, 2);
});

test('restores a missing/wrong tag from a cached frozen ID without any registry or archive download', async () => {
  const host = makeHost('wrong');
  host.state.set(id, id);
  host.archive = async () => { throw new Error('Archive must not be downloaded'); };
  const plan = await prepareDockerImages({ contracts, manifest, checkOnly: true }, host);
  assert.equal(plan.entries[0].action, 'retag');
  assert.equal((await prepareDockerImages({ contracts, manifest }, host)).ready, true);
  assert.deepEqual(host.mutations, [['image', 'tag', id, 'python:test']]);
});

test('classic store, config-versus-index mismatch and unknown frozen versions fail before network actions', async () => {
  for (const host of [makeHost(undefined, 'classic'), makeHost(config)]) {
    await assert.rejects(prepareDockerImages({ contracts, manifest }, host), /IMAGE_STORE_IDENTITY/);
    assert.equal(host.mutations.length, 0);
  }
  const host = makeHost();
  await assert.rejects(prepareDockerImages({ contracts: [{ ...contracts[0], expectedImageId: config }], manifest }, host), /No published source/);
  assert.equal(host.mutations.length, 0);
});

test('wrong pulled content is never tagged as the frozen runtime', async () => {
  const host = makeHost();
  host.command = async args => { host.mutations.push(args); host.state.set(args[1], config); };
  await assert.rejects(prepareDockerImages({ contracts, manifest }, host), /Pulled image/);
  assert.equal(host.mutations.length, 1);
  assert(!host.state.has(spec.image));
});

test('archive failures stop before load; successful loads still require image ID verification', async () => {
  const source = { type: 'archive', asset: 'image.tar', url: 'https://example.invalid/image.tar', sha256: 'c'.repeat(64), bytes: 42 };
  const archiveManifest = { schemaVersion: 1, images: [{ ...spec, source }] };
  const host = makeHost();
  host.archive = async () => { throw new Error('checksum mismatch'); };
  await assert.rejects(prepareDockerImages({ contracts, manifest: archiveManifest }, host), /checksum/);
  assert.equal(host.mutations.length, 0);
  host.archive = async () => '/cache/image.tar';
  assert.equal((await prepareDockerImages({ contracts, manifest: archiveManifest }, host)).ready, true);
  assert.deepEqual(host.mutations, [['image', 'load', '--input', '/cache/image.tar']]);
});

test('selection is exact and malformed manifests are rejected before any commands', () => {
  const bank = [{ id: 'a', dimension: 'one' }, { id: 'b', dimension: 'two' }];
  assert.deepEqual(selectScenarios(bank, { dimensions: ['one'] }), [bank[0]]);
  assert.deepEqual(selectScenarios(bank, { scenarios: ['b'] }), [bank[1]]);
  assert.throws(() => selectScenarios(bank, { scenarios: ['missing'] }), /Unknown scenario/);
  assert.throws(() => selectScenarios(bank, { dimensions: ['missing'] }), /Unknown dimension/);
  assert.throws(() => validateRuntimeManifest({ ...manifest, images: [spec, spec] }), /Invalid runtime/);
  const offline = { daemon: { status: 'unavailable' }, images: [] };
  assert.equal(planPreparation(contracts, offline, manifest, 'unknown').blocked, true);
});

test('downloads are bounded and hashed before cache promotion, and verified cache avoids another fetch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zxbench-runtime-'));
  const body = Buffer.from('verified tar bytes');
  const source = { asset: 'image.tar', url: 'https://example.invalid', bytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex') };
  let downloads = 0;
  const fetchImpl = async () => { downloads++; return new Response(body); };
  try {
    const path = await ensureArchive(source, dir, fetchImpl);
    assert.equal(readFileSync(path).toString(), body.toString());
    await ensureArchive(source, dir, fetchImpl);
    assert.equal(downloads, 1);
    writeFileSync(path, 'corrupt');
    await assert.rejects(ensureArchive(source, dir, async () => new Response('wrong')), /checksum|size/);
    assert.equal(readFileSync(path, 'utf8'), 'corrupt');
    assert.deepEqual(readdirSync(dir), ['image.tar']);
    await ensureArchive(source, dir, fetchImpl);
    assert.equal(downloads, 2);
  } finally { for (const file of readdirSync(dir)) unlinkSync(join(dir, file)); rmdirSync(dir); }
});

test('real archive transport honors proxy environment without external network requests', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zxbench-runtime-proxy-'));
  const bytes = Buffer.from('proxied archive');
  const target = createServer((req, res) => { res.end(bytes); });
  const proxy = createServer();
  let tunnels = 0;
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
  proxy.on('connect', (request, client, head) => {
    tunnels++;
    const upstream = connect(target.address().port, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      client.pipe(upstream); upstream.pipe(client);
    });
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const keys = ['http_proxy', 'HTTP_PROXY', 'https_proxy', 'HTTPS_PROXY', 'no_proxy', 'NO_PROXY'];
  const prior = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    for (const key of keys) process.env[key] = key.toLowerCase() === 'no_proxy' ? '' : `http://127.0.0.1:${proxy.address().port}`;
    const path = await ensureArchive({ asset: 'image.tar', url: 'http://archive.example.invalid/test.tar', bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') }, dir);
    assert.equal(readFileSync(path).toString(), bytes.toString());
    assert.equal(tunnels, 1);
  } finally {
    for (const key of keys) { if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key]; }
    await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => target.close(resolve))]);
    for (const file of readdirSync(dir)) unlinkSync(join(dir, file)); rmdirSync(dir);
  }
});

test('040 uses the bundled Bash image for all 26 pinned CLI and tool tasks', async t => {
  const previous = process.env.ZXBENCH_EDITION;
  t.after(() => {
    if (previous === undefined) delete process.env.ZXBENCH_EDITION;
    else process.env.ZXBENCH_EDITION = previous;
  });
  process.env.ZXBENCH_EDITION = '040';
  const bank = JSON.parse(readFileSync(defaultDockerBank(), 'utf8'));
  const runtime = JSON.parse(readFileSync(new URL('../docker/execution-images/runtime.json', import.meta.url), 'utf8'));
  const host = makeHost();
  const rows = collectImageContracts(bank).filter(row => row.expectedImageId);
  const plan = await prepareDockerImages({ contracts: rows, manifest: runtime, checkOnly: true }, host);
  assert.equal(plan.blocked, false);
  const cli = plan.entries.find(row => row.image === 'zxbench/cli-alpine-bash:audit-v1');
  assert.equal(cli.action, 'load');
  assert.equal(cli.scenarioIds.length, 26);
  const { image, imageId, configDigest, imageIdKind, source } = cli.spec;
  assert.equal(imageId, cli.expectedImageId);
  const archive = await ensureArchive(source);
  const verified = await verifySavedArchive(archive, [{ image, actualImageId: imageId, os: 'linux', architecture: 'amd64' }]);
  assert.deepEqual(verified.identities, [{ image, imageId, configDigest, idKind: imageIdKind }]);
  await assert.rejects(ensureArchive({ ...source, sha256: '0'.repeat(64) }), /checksum/);
  assert.deepEqual(host.mutations, []);
});
