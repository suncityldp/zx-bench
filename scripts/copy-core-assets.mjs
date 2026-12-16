// ============================================================
// 把 @zxbench/core 的运行时资源从 src 复制到 dist。
//
// 背景（2026-09-16）：`evaluationLab/examExpansion/index.ts` 原先用
// `import ... with { type: 'json' }` 加载 math-candidates.json —— 那种写法会让 tsc
// 把 JSON 一并输出到 dist，但也依赖 Node 的 JSON import attribute（产物缺该 attribute 时
// 启动即抛 ERR_IMPORT_ATTRIBUTE_MISSING，曾导致 watchdog 连续 3 次失败后放弃重启）。
// 改为 readFileSync 后与 import attribute 解耦，代价是 tsc 不再自动拷贝该文件，
// 因此必须显式复制，否则干净构建出来的 dist 缺文件、服务启动即崩。
//
// 用法：packages/core 的 build 脚本会在 tsc 之后调用本脚本。幂等。
// ============================================================
import { copyFileSync, existsSync, mkdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const coreRoot = join(repoRoot, 'packages', 'core');
// Explicit output directory keeps isolated builds and assets on the same J-drive target.
const outputRoot = process.argv[2] ? resolve(process.argv[2]) : join(coreRoot, 'dist');

/** 运行时代码通过 readFileSync 读取的资源（相对 packages/core） */
const RUNTIME_ASSETS = [
  'src/execution/execTrace.py',
  'src/execution/execTraceFs.py',
  'src/execution/exportBinary.py',
  'src/go/contract.schema.json',
  'src/evaluators/structuredFormats.py',
  'src/evaluators/yamlDatabaseObservation.py',
  'src/evaluators/generatedSchema.py',
  'src/evaluators/generatedXsd.py',
  'src/evaluators/structuredSvg.mjs',
  'src/evaluationLab/examExpansion/math-candidates.json',
  'src/evaluationLab/examExpansion/legacy-parity-parts-20261211.json',
];

let copied = 0;
const missing = [];
for (const rel of RUNTIME_ASSETS) {
  const from = join(coreRoot, rel);
  const to = join(outputRoot, rel.replace(/^src\//, ''));
  if (!existsSync(from)) { missing.push(rel); continue; }
  mkdirSync(dirname(to), { recursive: true });
  // CLI v10 qualification receipts bind the CRLF tracer bytes, including for LF-only source archives.
  if (rel === 'src/execution/execTrace.py') {
    writeFileSync(to, readFileSync(from, 'utf8').replace(/\r?\n/g, '\r\n'));
  } else {
    copyFileSync(from, to);
  }
  copied += 1;
  console.log(`  asset ${rel} -> dist (${statSync(to).size} bytes)`);
}

if (missing.length) {
  console.error(`copy-core-assets: 缺少运行时资源：${missing.join(', ')}`);
  process.exitCode = 1;
} else {
  console.log(`copy-core-assets: ${copied} 个运行时资源已同步到 dist`);
}
