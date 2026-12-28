import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ensureOfficeEnvironment } from './setup.js';

const download = vi.hoisted(() => vi.fn());
vi.mock('undici', async original => ({...await original<typeof import('undici')>(), fetch: download}));
// Exercise the real streaming, integrity and cache paths with tiny synthetic archives.
vi.mock('../../../../scripts/prepare-docker-images.mjs', async original => {
  const { ensureArchive } = await original<typeof import('../../../../scripts/prepare-docker-images.mjs')>();
  return {ensureArchive: (source: {asset:string}, directory: string, fetch: Function) =>
    ensureArchive({...source, bytes: 2, sha256: createHash('sha256').update('ok').digest('hex')}, directory, fetch)};
});

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const ids = {
  'zxbench/office-files:2': 'sha256:1ae282976f002726ffd4c53394d3a041c1d7faa7d89794a37b5c4dfd34c04430',
  'zxbench/office-files:1': 'sha256:76bf508dffecc441beab9f28cf964995129dcc66895ac551b8c68c74efbe792b',
  'zxbench/office-verifier-calc:2': 'sha256:e9ca65c7e93305ca94f265d7b8ef3d14eba3f076a5a1a75ca3dbe745dd4af601',
};
let root: string;
const setup = (run: (cmd: string, args: string[]) => Promise<string>) =>
  ensureOfficeEnvironment(vi.fn(),new AbortController().signal,root,run);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(),'office-setup-'));
  vi.stubEnv('ZXBENCH_OFFICE_DATA_ROOT', 'office');
  await mkdir(join(root,'data/office'), {recursive:true});
  const catalog = 'data/office/file-release-2.1.3.json';
  await copyFile(join(repo,catalog),join(root,catalog));
  download.mockReset().mockImplementation(async () => new Response('ok'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root,{recursive:true,force:true});
});

function host(options = {materials:false, images:false}) {
  const state = {...options, conflict:false, loads:0, installs:0, checks:0};
  const run = async (cmd: string, args: string[]) => {
    if (args[0] === 'info') return 'linux/x86_64 [["driver-type","io.containerd.snapshotter.v1"]]';
    if (args[1] === 'inspect') {
      const tag = args.at(-1) as keyof typeof ids;
      if (state.conflict && tag === 'zxbench/office-files:1') return 'different';
      if (!state.images) throw Error('No such image: ' + tag);
      return ids[tag];
    }
    if (args[1] === 'load') {
      state.loads++;
      state.images = true;
    } else if (args.includes('scripts/office-install.py')) {
      if (args.at(-2)?.endsWith('.zip')) {
        state.installs++;
        state.materials = true;
      }
      return state.materials ? 'ready' : 'missing';
    } else if (cmd === process.execPath && args[1] === 'check') state.checks++;
    return '';
  };
  return {run,state};
}

it('downloads pinned assets once, restores missing resources from cache and runs preflight', async () => {
  const {run,state} = host();
  await setup(run);
  expect(state).toMatchObject({checks:1,installs:1,loads:1});
  const release = 'https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/';
  expect(download.mock.calls.map(([url]) => url)).toEqual([
    release + 'zxbench-office-files-2.1.3-full.zip', release + 'zxbench-office-images-2.1.3-linux-amd64.tar',
  ]);
  state.images = state.materials = false;
  await setup(run);
  expect(state).toMatchObject({checks:2,installs:2,loads:2});
  expect(download).toHaveBeenCalledTimes(2);
});

it('preserves existing storage settings and reuses a complete installation offline', async () => {
  const {run,state} = host({materials:true,images:true});
  const settings = '{"officeDataRoot":"previous","keep":true}';
  await writeFile(join(root,'OFFICE_STORAGE.json'),settings);
  await setup(run);
  expect(await readFile(join(root,'OFFICE_STORAGE.json'),'utf8')).toBe(settings);
  expect(await readdir(root)).toContain('previous');
  expect(state).toMatchObject({checks:1,installs:0,loads:0});
  expect(download).not.toHaveBeenCalled();
});

it('never overwrites conflicting tags even when another image is missing', async () => {
  const {run,state} = host();
  state.conflict = true;
  await expect(setup(run)).rejects.toThrow('标签冲突');
  expect(state.loads).toBe(0);
  expect(download).not.toHaveBeenCalled();
});

it.each([false,true])('rejects a bad SHA-256 before installing or loading (materials=%s)', async materials => {
  const {run,state} = host({materials,images:false});
  download.mockImplementationOnce(async () => new Response('no'));
  await expect(setup(run)).rejects.toThrow('校验失败');
  expect(state).toMatchObject({checks:0,installs:0,loads:0});
  expect(await readdir(join(root,'office/.zxbench-cache'))).toEqual([]);
});

it('installs only missing files and rejects conflicting or escaping entries before writing', () => {
  const python = process.env.ZXBENCH_OFFICE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  execFileSync(python, ['-I','-B','-X','utf8','-c',`
from pathlib import Path
from hashlib import sha256
from zipfile import ZipFile
import runpy, sys
install = runpy.run_path('scripts/office-install.py')['install_missing']
root = Path(sys.argv[1]).resolve()
dest = root / 'storage'
dest.mkdir()
archive = root / 'files.zip'
(dest / 'old').write_bytes(b'original')
def extract(entry, data):
    with ZipFile(archive,'w') as z:
        z.writestr('suite/new', 'hello')
        z.writestr(entry, data)
    install(archive, dest, sha256(archive.read_bytes()).hexdigest())
for entry in ('../outside', 'old'):
    try: extract(entry, 'bad')
    except ValueError: pass
    else: raise AssertionError(entry)
    assert not (dest / 'suite/new').exists()
    assert not (root / 'outside').exists()
    assert (dest / 'old').read_bytes() == b'original'
extract('old','original')
assert (dest / 'suite/new').read_bytes() == b'hello'
`,root],{cwd:repo});
});
