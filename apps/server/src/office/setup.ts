import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { TransformStream } from 'node:stream/web';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { EnvHttpProxyAgent, fetch } from 'undici';
import { ensureArchive } from '../../../../scripts/prepare-docker-images.mjs';
import { OFFICE_COMPOSITE_RELEASE } from '../officeComposite.js';

const workspace = fileURLToPath(new URL('../../../../', import.meta.url));
const release = 'https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/';
const files = {
  materials: {
    asset: 'zxbench-office-files-2.1.3-full.zip', bytes: 6_395_001,
    sha256: 'af21e16efae5b514ee40ab8f66e5d62ab044f67477cdec9b8137f1840b06e999',
  },
  images: {
    asset: 'zxbench-office-images-2.1.3-linux-amd64.tar', bytes: 581_742_592,
    sha256: '4efac91863a5fa06a0d8abd93f879252d2dd17c254b8420f8b32ccb9b98582b2',
  },
};
const images = {
  'zxbench/office-files:2': 'sha256:1ae282976f002726ffd4c53394d3a041c1d7faa7d89794a37b5c4dfd34c04430',
  'zxbench/office-files:1': 'sha256:76bf508dffecc441beab9f28cf964995129dcc66895ac551b8c68c74efbe792b',
  'zxbench/office-verifier-calc:2': 'sha256:e9ca65c7e93305ca94f265d7b8ef3d14eba3f076a5a1a75ca3dbe745dd4af601',
};
export type OfficeSetupProgress = (
  step: 'checking' | 'materials' | 'images' | 'importing' | 'verifying',
  message: string, received?: number, total?: number,
) => void;

async function officeStorage(root: string) {
  const filename = join(root,'OFFICE_STORAGE.json');
  let text: string;
  let create = false;
  try {
    text = await readFile(filename, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    create = true;
    const preset = process.env.ZXBENCH_OFFICE_DATA_ROOT?.trim();
    text = preset ? JSON.stringify({officeDataRoot:preset}) : await readFile(join(root,'OFFICE_STORAGE.example.json'),'utf8');
  }
  let location: unknown;
  try { location = JSON.parse(text)?.officeDataRoot; }
  catch { throw Error('OFFICE_STORAGE.json 必须是 UTF-8 编码的有效 JSON'); }
  if (typeof location !== 'string' || !location.trim()) throw Error('请检查 OFFICE_STORAGE.json 中的 officeDataRoot');
  const storage = resolve(root,location);
  if (storage === resolve(root) || dirname(storage) === storage) throw Error('办公材料需要单独的数据目录');
  await mkdir(storage, {recursive:true});
  if (create) await writeFile(filename, text, {flag:'wx'});
  return realpath(storage);
}

async function archive(key: keyof typeof files, storage: string, progress: OfficeSetupProgress, signal: AbortSignal) {
  const source = files[key];
  const label = key === 'images' ? 'Docker 镜像' : '办公材料';
  const cache = join(storage,'.zxbench-cache');
  await mkdir(cache,{recursive:true});
  if (await realpath(cache) !== cache) throw Error('办公缓存不能是链接目录');
  let dispatcher: EnvHttpProxyAgent | undefined;
  try {
    signal.throwIfAborted();
    // Reuse the deployment downloader's digest check, byte limit and atomic cache.
    return await ensureArchive({...source, url:release + source.asset}, cache,
      async (url: string, options: {signal: AbortSignal}) => {
        const stop = AbortSignal.any([signal,options.signal]);
        progress(key,'正在下载' + label,0,source.bytes);
        dispatcher = new EnvHttpProxyAgent();
        const response = await fetch(url,{dispatcher,signal:stop});
        if (!response.ok || !response.body) throw Error('GitHub HTTP ' + response.status);
        let received = 0, previous = 0;
        const body = response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
          transform(chunk, controller) {
            received += chunk.byteLength;
            if (Date.now()-previous >= 400 || received === source.bytes) {
              progress(key,'正在下载' + label,received,source.bytes);
              previous = Date.now();
            }
            controller.enqueue(chunk);
          },
        }));
        return {ok:true,body};
      }) as string;
  } catch (error) {
    signal.throwIfAborted();
    throw Error(label + '下载或校验失败，请检查 GitHub 连接、代理和可用空间。' + (error as Error).message);
  } finally {
    await dispatcher?.destroy();
  }
}

const execute = promisify(execFile);
type Run = (command: string, args: string[], timeout?: number) => Promise<string>;

async function checkImages(run: Run) {
  let missing = false;
  for (const [tag,id] of Object.entries(images)) {
    let actual: string;
    try {
      actual = await run('docker',['image','inspect','--format','{{.Id}}',tag]);
    } catch (error) {
      if (!/no such (image|object)|image .* not found/i.test((error as Error).message)) throw error;
      missing = true;
      continue;
    }
    if (actual !== id) throw Error('同名镜像 ' + tag + ' 与正式版本不符，未覆盖。请先保留原镜像并解决标签冲突');
  }
  return !missing;
}

export async function ensureOfficeEnvironment(
  progress: OfficeSetupProgress,
  signal: AbortSignal,
  root = workspace,
  run: Run = async (command,args,timeout=30_000) => {
    signal.throwIfAborted();
    const result = await execute(command,args,{cwd:root,encoding:'utf8',signal,timeout,windowsHide:true});
    return result.stdout.trim();
  },
): Promise<void> {
  const python = process.env.ZXBENCH_OFFICE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const installer = ['-B','-X','utf8','scripts/office-install.py'];
  let stage = '检查办公环境';
  try {
    signal.throwIfAborted();
    progress('checking','检查 Python、Docker 与办公版本');
    const catalog = await readFile(join(root,'data/office/file-release-2.1.3.json'));
    if (createHash('sha256').update(catalog).digest('hex') !== OFFICE_COMPOSITE_RELEASE)
      throw Error('办公 2.1.3 清单已改变，请恢复对应版本');
    stage = '请安装 Python 3.12 或更高版本，或设置 ZXBENCH_OFFICE_PYTHON';
    await run(python,['-I','-B','-c','import sys; sys.exit(sys.version_info < (3, 12))']);
    stage = '请启动 Docker 的 Linux 引擎，并检查当前账户的 Docker 权限';
    const platform = await run('docker',['info','--format','{{.OSType}}/{{.Architecture}} {{json .DriverStatus}}']);
    if (!/^linux\/(amd64|x86_64) /.test(platform)) throw Error('办公镜像需要 Linux AMD64');
    stage = '检查 Docker 镜像';
    const installed = await checkImages(run);
    if (!installed && !platform.includes('io.containerd.snapshotter.v1'))
      throw Error('请在 Docker 启用 containerd 镜像存储后重试，旧存储模式不能保留正式镜像 ID');
    stage = '检查办公材料目录';
    const storage = await officeStorage(root);
    progress('materials','核对办公材料、评分规则和文件摘要');
    const state = await run(python,installer);
    if (state === 'missing') {
      const file = await archive('materials',storage,progress,signal);
      signal.throwIfAborted();
      progress('materials','正在安装缺失的办公材料');
      stage = '安装办公材料';
      if (await run(python,[...installer,file,files.materials.sha256],120_000) !== 'ready')
        throw Error('办公材料安装后仍不完整');
    } else if (state !== 'ready') throw Error('无法确认办公材料状态');
    if (!installed) {
      stage = '加载 Docker 镜像';
      const file = await archive('images',storage,progress,signal);
      signal.throwIfAborted();
      // A long download can overlap an external change to a tag. Never replace it silently.
      if (!await checkImages(run)) {
        progress('importing','正在导入 3 个办公镜像');
        await run('docker',['image','load','-i',file],600_000);
        if (!await checkImages(run)) throw Error('导入后缺少指定镜像，请检查 Docker 镜像存储模式');
      }
    }
    stage = '办公预检失败，请检查数据目录共享、容器写入权限及数据库配置';
    progress('verifying','验证 60 道题、镜像与容器写入权限');
    await run(process.execPath,['scripts/run-office-2.1.3.mjs','check'],120_000);
  } catch (error) {
    signal.throwIfAborted();
    const detail = (error as Error).message.trim().split(/\r?\n/).filter(Boolean);
    throw Error(stage + '。' + (detail.at(-1) ?? '').slice(0,400));
  }
}
