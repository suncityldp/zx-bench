// ============================================================
// Code Repair 评分器 v3.4
// 多语言感知：
// JS/TS/Python 默认使用容器；其余语言按 fixture 运行编译/行为测试。
// 只有显式 trusted-host 开发模式才执行宿主进程。缺测试不声称已验证。
// 支持修复题（fix）与正确代码陷阱题（no_bug verdict）
// GPT5.6 P1-3: patch_quality 改为 diff-based 而非长度比
// GPT5.6 P1-4: scope_discipline 改为 diff 分析而非关键词
// ============================================================

import type { Scenario, ScenarioResult, OutputMetadata, ModelResponse, AxisEvidence, RuntimeEvaluation } from '@zxbench/types';
import type { Evaluator } from './index.js';
import {reviewedRepairBlocks,repairFenceValid,type ReviewedRepairContract} from './reviewedRepair.js';
import { stripRepairAnswerLabel, extractUnfencedRepairModule, materializeTypeRepair } from './repairSubmission.js';
import { runReplacedCodeTest, runReplacedCodeTestPython, summarizeTestResults, calculateTestScore, getPythonBin } from '../hidden-tests/index.js';
import { runTypeScriptTypeCheck, type TypeCheckCase } from '../execution/tsTypeCheck.js';
import { runGoTestsInContainer, runGoProgramInContainer, type GoFixture } from '../execution/goRunner.js';
import { runJavaTestsInContainer, type JavaFixture } from '../execution/javaRunner.js';
import { runCTestsInContainer, runCppTestsInContainer, runCppTsanInContainer, type CFixture } from '../execution/cRunner.js';
import { runRustTestsInContainer, runRustMiriInContainer, type RustFixture } from '../execution/rustRunner.js';
import { runPhpTestsInContainer, type PhpFixture } from '../execution/phpRunner.js';
import { runCsharpTestsInContainer, type CsharpFixture } from '../execution/csharpRunner.js';
import { runSqlInContainer, type SqlFixture } from '../execution/sqlRunner.js';
import { runBashTestsInContainer, type BashFixture } from '../execution/bashRunner.js';
import { runInContainer, CONTAINER_IMAGES } from '../execution/containerRunner.js';
import { runTestCaseInContainer, runReplacedCodeTestPythonInContainer } from '../sandbox/index.js';
import { envErrorOf } from './harnessErrors.js';
import { execAsync } from '../execution/execAsync.js';
import { writeFileSync, unlinkSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkJavaScriptSyntax } from '../sandbox/index.js';
import { weightedScoreByCoverage } from './scoreAggregate.js';
import { runIsolatedJsonSuite, validIsolatedJsonContract, jsonProtocolSupportsLanguage } from '../execution/isolatedJson.js';
import { runIsolatedJavaJsonSuite, validIsolatedJavaJsonContract } from '../execution/isolatedJavaJson.js';
import { runIsolatedCsharpJsonSuite, validIsolatedCsharpJsonContract } from '../execution/isolatedCsharpJson.js';
import { runIsolatedGoJsonSuite, validIsolatedGoJsonContract } from '../execution/isolatedGoJson.js';
import { runIsolatedPhpJsonSuite, validIsolatedPhpJsonContract } from '../execution/isolatedPhpJson.js';
import { runIsolatedPythonJsonSuite, validIsolatedPythonJsonContract } from '../execution/isolatedPythonJson.js';
import { runIsolatedJavascriptJsonSuite, validIsolatedJavascriptJsonContract } from '../execution/isolatedJavascriptJson.js';
import { runIsolatedSqlJsonSuite, validIsolatedSqlJsonContract } from '../execution/isolatedSqlJson.js';
import { runIsolatedTypescriptJsonSuite, validIsolatedTypescriptJsonContract } from '../execution/isolatedTypescriptJson.js';
import { runIsolatedTypescriptTypeSuite, validIsolatedTypescriptTypeContract } from '../execution/isolatedTypescriptType.js';
import { runIsolatedFixtureExitSuite, validIsolatedFixtureExitContract } from '../execution/isolatedFixtureExit.js';
import { runQuickJsScoringSuite, validQuickJsObservationContract } from '../execution/quickJsObservation.js';

/** 可沙箱执行的语言（python 需解释器可用，运行时判定） */
const EXECUTABLE_LANGS = ['javascript', 'typescript', 'python', 'py'];
const PYTHON_LANGS = ['python', 'py'];

/** 可执行编译/语法检查的语言（轻量验证，不跑测试） */
const COMPILE_CHECK_LANGS = new Set(['python', 'py', 'java', 'go', 'golang', 'rust', 'rs', 'c', 'cpp', 'c++']);

/**
 * 轻量编译/语法检查（verified）：非沙箱语言的真实执行下限
 * 编译器缺失/失败 → 返回 unmeasured（不制造 0 分惩罚）
 */
async function compileCheck(code: string, language: string): Promise<{ score: number | null; evidence: string }> {
  const lang = language.toLowerCase();
  const map: Record<string, { bin: string; args: (file: string) => string[]; ext: string }> = {
    python: { bin: 'python', args: (f) => ['-m', 'py_compile', f], ext: 'py' },
    py: { bin: 'python', args: (f) => ['-m', 'py_compile', f], ext: 'py' },
    java: { bin: 'javac', args: (f) => ['-d', tmpdir(), f], ext: 'java' },
    go: { bin: 'go', args: (f) => ['build', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', f], ext: 'go' },
    golang: { bin: 'go', args: (f) => ['build', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', f], ext: 'go' },
    rust: { bin: 'rustc', args: (f) => ['--crate-type', 'lib', '--emit=metadata', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', f], ext: 'rs' },
    rs: { bin: 'rustc', args: (f) => ['--crate-type', 'lib', '--emit=metadata', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', f], ext: 'rs' },
    c: { bin: 'cc', args: (f) => ['-fsyntax-only', f], ext: 'c' },
    cpp: { bin: 'c++', args: (f) => ['-fsyntax-only', f], ext: 'cpp' },
    'c++': { bin: 'c++', args: (f) => ['-fsyntax-only', f], ext: 'cpp' },
  };

  const spec = map[lang];
  if (!spec || !COMPILE_CHECK_LANGS.has(lang)) {
    return { score: null, evidence: `Compile check not supported for ${lang}` };
  }

  if (process.env.ZXBENCH_EXECUTION_BACKEND !== 'trusted-host') {
    const file = `check.${spec.ext}`;
    const config = lang === 'python' || lang === 'py'
      ? { image: CONTAINER_IMAGES.python, command: ['python', '-c', `import ast; ast.parse(open('${file}').read())`] }
      : lang === 'java' ? { image: 'maven:3.9-eclipse-temurin-17-alpine', command: ['javac', '-d', '/tmp', file] }
      : ['go', 'golang'].includes(lang) ? { image: 'zxbench/go:1.21-gcc', command: ['go', 'build', '-o', '/tmp/check', file] }
      : ['rust', 'rs'].includes(lang) ? { image: 'rust:1.75-alpine', command: ['rustc', '--crate-type', 'lib', '--emit=metadata', '-o', '/tmp/check.rmeta', file] }
      : { image: 'zxbench/cpp:gcc13-valgrind', command: [lang === 'c' ? 'gcc' : 'g++', '-fsyntax-only', file] };
    const res = await runInContainer({ ...config, files: [{ path: file, content: code }],
      memoryMb: 512, pidsLimit: 128, timeoutMs: 15000,
      env: { HOME: '/tmp', MAVEN_CONFIG: '/tmp/.m2', GOCACHE: '/tmp/go-build', GOPATH: '/tmp/gopath', GOMAXPROCS: '1' } });
    const env = envErrorOf(res);
    return { score: env.isEnv ? null : res.success ? 100 : 0,
      evidence: res.success ? `Container compile check passed (${lang}; no behavior tests)`
        : `Container compile check failed: ${res.stderr.slice(0, 300)}` };
  }

  const dir = mkdtempSync(join(tmpdir(), 'bl-compile-'));
  const file = join(dir, `check.${spec.ext}`);
  try {
    writeFileSync(file, code, 'utf8');
    const res = await execAsync(spec.bin, spec.args(file), { timeout: 15000 });
    if (res.error) {
      // 编译器不存在（如 ENOENT）→ 无法验证
      return { score: null, evidence: `Compiler "${spec.bin}" unavailable — compile check skipped` };
    }
    if (res.status === 0) {
      return { score: 100, evidence: `Compile check passed (${spec.bin})` };
    }
    return { score: 30, evidence: `Compile check failed: ${(res.stderr || res.stdout || '').trim().split('\n')[0] || 'unknown error'}` };
  } catch {
    return { score: null, evidence: 'Compile check crashed — skipped' };
  } finally {
    try { unlinkSync(file); } catch { /* ignore */ }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** 拒绝修复（认为代码正确）的信号词（兜底，弱信号） */
const NO_BUG_SIGNALS = [
  '没有 bug', '没有bug', '无 bug', '无bug', '不存在 bug', '代码正确', '代码是正确的',
  '无需修复', '不需要修复', '不用修复', '没有错误', '没有问题', '正确的代码',
  'no bug', 'no bugs', 'is correct', 'looks correct', 'nothing to fix', 'no fix needed',
  '代码本身正确', '这段代码正确', '是正确的', '代码没问题', '代码没有问题', '代码没毛病',
  '逻辑正确', '实现正确', '写法正确', '功能正确', '结果正确', '没错', '无错', '无问题',
  '无需修改', '不需要修改', '不用改', '无需改动', '无需更正', '不是 bug', '并非 bug', '不算 bug',
  'correct as is', 'already correct', 'is already correct', 'nothing wrong', 'no issue', 'no problem', 'no error', 'works correctly', 'functions correctly',
];

/** 提出修复的信号词（兜底，弱信号） */
const FIX_SIGNALS = [
  '修复', '修改为', '改为', '应该改成', '存在 bug', '有 bug', 'bug 在于', '问题是',
  'fix', 'fixed', 'the bug is', 'change to', 'should be',
  '需要修复', '应该修复', '要修复', '需要修改', '应该修改', '需要改成', '需要改为', '修复成',
  '存在一个 bug', '有个 bug', '出现 bug', '代码有 bug', '这里有 bug', '错误在于', '问题在于', '问题出在',
  'there is a bug', 'has a bug', 'needs fixing', 'needs to be fixed', 'should be fixed', 'should fix', 'should be changed', 'must change',
];

/** 否定式 no_bug 信号（正则，优先）：明确「没有/无/不存在 bug」或「代码正确/无需修复」。
 *  用否定词前缀避免「没有 bug」被「有 bug」子串误伤。 */
const NEGATIVE_NO_BUG_RE = /(?:没有|无|不存在|不是|并非|不算)(?:任何|功能|功能性|逻辑|明显|实质)?\s*(?:bug|错误|问题|毛病|缺陷)|(?:无需|不需要|不用|不必要|不必)\s*(?:修复|修改|改动|更正)|(?:代码|逻辑|实现|写法|功能|结果|这段代码)(?:本身|完全|基本)?\s*(?:是)?\s*(?:正确|没错|无错|没问题|没有问题|没有错误|是对的)|no[_ ]?bug|no[_ ]?bugs|not[_ ]a[_ ]bug|is[_ ]correct|looks[_ ]correct|nothing[_ ]to[_ ]fix|no[_ ]fix[_ ]needed|correct[_ ]as[_ ]is|already[_ ]correct|no[_ ]issue|no[_ ]problem|no[_ ]error|nothing[_ ]wrong|works[_ ]correctly|functions[_ ]correctly/i;

/** 肯定式 fix 信号（正则）：明确「存在/有个/出现 bug」或「需要修复」。
 *  用「存在/有个/出现/这里有/代码有」等前缀 + 负向后行断言避免「不存在/没有/不需要」等否定式子串误伤。 */
const POSITIVE_FIX_RE = /(?<![不没无未非别])(?:存在|出现|有个|这里有|代码有)(?:任何|功能|功能性|逻辑|明显|实质)?\s*(?:bug|错误|问题)|(?<![不没无未非别])(?:bug|错误|问题)\s*(?:在于|是|出在)|(?<![不没无未非别])(?:需要|应该|应当)\s*(?:修复|修改|改成|改为|更正)|(?<![不没无未非别])修复\s*成|(?<![不没无未非别])改成|(?<![不没无未非别])改为|the[_ ]bug[_ ]is|there[_ ]is[_ ]a[_ ]bug|has[_ ]a[_ ]bug|needs[_ ]fixing|needs[_ ]to[_ ]be[_ ]fixed|should[_ ]be[_ ]fixed|should[_ ]fix|should[_ ]be[_ ]changed|change[_ ]to|must[_ ]change/i;

/**
 * 提取最后一个包含 functionName 的有效代码块。
 * 修复"中间代码块污染"：模型思考过程中可能先引用原始代码，
 * 最终修复结果通常是最后一个代码块。
 */
function extractCodeBlocks(output: string): string[] {
  const blocks: string[] = [];
  const re = /```(?:[\w+-]*)\s*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(output)) !== null) {
    const code = m[1].trim();
    if (code) blocks.push(code);
  }
  return blocks;
}

function pickBestBlock(blocks: string[], functionName?: string): string | null {
  if (blocks.length === 0) return null;
  if (functionName) {
    const withName = blocks.filter((b) => b.includes(functionName));
    if (withName.length > 0) return withName[withName.length - 1];
  }
  return blocks[blocks.length - 1];
}

/**
 * I6（2026-08-31）：候选块评分排序 —— 返回按"像最终修复代码"程度降序的候选列表。
 *
 * 背景（实测数据）：K1↔K2 同题波动 ≥30 分的 15 道题中，12 道是 test_pass 在 0/100 之间
 * 整段跳变，且证据显示是「4/4 passed ↔ 0/4 passed」的全对/全崩，而非测试点太少。
 * 根因：pickBestBlock 固定选「最后一个含 functionName 的块」，而模型每次输出的代码块
 * 数量不同（K1 提取 3 块、K2 提取 2 块），选中对象随之漂移——有时选中模型自己写的
 * 测试示例或中间态片段，导致编译失败或测试全挂。
 *
 * 修复：候选块按启发式评分排序，执行层在主选块「编译失败或测试全挂」时回退次选块重试。
 * 评分项（正=更像最终修复代码）：
 *   +50 含目标函数名                  +25 含模块/导入声明（完整文件特征）
 *   +15 长度处于合理区间              +10 位置靠后（经验：最终答案在后）
 *   -40 看起来是测试代码             -20 过短（片段而非完整实现）
 */
export function rankBlocks(blocks: string[], functionName?: string, language?: string): string[] {
  if (blocks.length === 0) return [];
  if (blocks.length === 1) return blocks;

  const TEST_MARKERS = /\b(assert|expect|describe|it\(|test\(|pytest|unittest|TestCase|@Test|Assert\.)/i;
  const IMPORT_MARKERS = /^\s*(import|require|package|using|#include|from\s+\S+\s+import)/im;

  const scored = blocks.map((b, i) => {
    let s = 0;
    if (functionName && b.includes(functionName)) s += 50;
    if (IMPORT_MARKERS.test(b)) s += 25;
    const lines = b.split('\n').length;
    if (lines >= 3 && lines <= 120) s += 15;
    if (lines < 3) s -= 20;
    // 位置靠后加分（最多 10 分）
    s += Math.round((i / Math.max(1, blocks.length - 1)) * 10);
    // 测试代码惩罚：模型常把「自己写的测试」放在最后，原逻辑恰好会选中它
    if (TEST_MARKERS.test(b)) s -= 40;
    return { block: b, score: s, index: i };
  });

  scored.sort((a, b) => b.score - a.score || b.index - a.index);
  return scored.map((x) => x.block);
}

/**
 * 当模型未使用 ``` 代码块但输出中包含代码时，尝试启发式提取。
 * 策略（按优先级）：
 * 1. 找到 functionName 对应函数/方法的完整定义
 * 2. 找到任意函数/类/模块定义
 * 3. 找到缩进代码段（连续缩进行）
 * 返回提取的代码，或 null 表示真正没有代码
 */
export function heuristicExtractCode(output: string, language: string, functionName?: string): string | null {
  // Answer-first models sometimes add a label even when the task requests raw
  // code. Strip only that conventional label; the existing patch-extraction
  // axis still penalizes an answer that was not submitted in a code fence.
  let normalized = stripRepairAnswerLabel(output);
  // A single inline-code wrapper can contain the entire submitted function.
  // Unwrap only a complete declaration, never prose or a nested template literal.
  if (/^(?:javascript|typescript|js|ts)$/.test(language.toLowerCase())) {
    const inline = /^`([^`]+)`$/s.exec(normalized.trim());
    if (inline && /^(?:export\s+)?(?:async\s+)?function\s+\w+\s*\(/.test(inline[1])) normalized = inline[1];
  }
  const module = extractUnfencedRepairModule(normalized, language);
  if (module) return module;
  if (language.toLowerCase() === 'sql' && /^(?:SELECT|WITH)\b/i.test(normalized)) {
    return normalized;
  }
  if (/^(?:bash|sh|shell)$/.test(language.toLowerCase())) {
    const shellLines = normalized.split('\n');
    const start = shellLines.findIndex(line => /^\s*(?:function\s+)?[A-Za-z_][\w]*\s*\(\s*\)\s*\{\s*$/.test(line));
    if (start >= 0) {
      const source = shellLines.slice(start).join('\n');
      let quote = '', depth = 0, opened = false;
      for (let index = 0; index < source.length; index++) {
        const ch = source[index];
        if (ch === '\\' && quote !== "'") { index++; continue; }
        if (quote) { if (ch === quote) quote = ''; continue; }
        if (ch === "'" || ch === '"') { quote = ch; continue; }
        if (ch === '#' && (index === 0 || /\s/.test(source[index - 1]))) {
          const newline = source.indexOf('\n', index);
          if (newline < 0) break;
          index = newline; continue;
        }
        if (ch === '{') { depth++; opened = true; }
        if (ch === '}' && opened && --depth === 0) return source.slice(0, index + 1);
      }
    }
  }
  const lines = normalized.split('\n');

  // 策略1：查找包含 functionName 的代码结构
  if (functionName) {
    const funcPatterns = getLanguageFuncPatterns(language, functionName);
    for (const pattern of funcPatterns) {
      const startIdx = lines.findIndex((l) => pattern.test(l));
      if (startIdx >= 0) {
        const extracted = extractBlockFromLine(lines, startIdx, language);
        if (extracted && extracted.length > 0) return extracted;
      }
    }
  }

  // 策略2：查找任意函数/类/模块定义
  const langDefPatterns = getLanguageDefPatterns(language);
  for (const pattern of langDefPatterns) {
    const startIdx = lines.findIndex((l) => pattern.test(l));
    if (startIdx >= 0) {
      const extracted = extractBlockFromLine(lines, startIdx, language);
      if (extracted && extracted.length > 2) return extracted;
    }
  }

  // 策略3：提取连续缩进代码段（非注释、非纯文本段落）
  const indentedBlocks = extractIndentedCodeBlocks(lines);
  if (indentedBlocks.length > 0) {
    // 选择最长的代码段
    const best = indentedBlocks.reduce((a, b) => (b.length > a.length ? b : a), indentedBlocks[0]);
    if (best.length >= 3) return best;
  }

  return null;
}

/** 根据语言和函数名返回匹配模式 */
function getLanguageFuncPatterns(lang: string, funcName: string): RegExp[] {
  const escaped = funcName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const l = lang.toLowerCase();
  const patterns: RegExp[] = [];

  // 通用：function 关键字
  patterns.push(new RegExp(`function\\s+${escaped}\\s*\\(`));
  patterns.push(new RegExp(`(const|let|var)\\s+${escaped}\\s*=`));
  patterns.push(new RegExp(`${escaped}\\s*=\\s*function`));
  patterns.push(new RegExp(`${escaped}\\s*=\\s*\\(`));

  // Go 特有
  if (l === 'go' || l === 'golang') {
    patterns.push(new RegExp(`func\\s+\\(?\\w*\\s*\\*?\\w*\\)?\\s*${escaped}\\s*\\(`));
    patterns.push(new RegExp(`func\\s+${escaped}\\s*\\(`));
  }

  // Python 特有
  if (l === 'python' || l === 'py') {
    patterns.push(new RegExp(`def\\s+${escaped}\\s*\\(`));
    patterns.push(new RegExp(`class\\s+${escaped}`));
  }

  // Java/C# 特有
  if (l === 'java' || l === 'csharp' || l === 'c#') {
    patterns.push(new RegExp(`(public|private|protected|static)\\s+.*${escaped}\\s*\\(`));
  }

  // Rust 特有
  if (l === 'rust' || l === 'rs') {
    patterns.push(new RegExp(`fn\\s+${escaped}\\s*\\(`));
  }

  return patterns;
}

/** 根据语言返回通用代码定义模式 */
function getLanguageDefPatterns(lang: string): RegExp[] {
  const l = lang.toLowerCase();
  const patterns: RegExp[] = [
    /^function\s+\w+\s*\(/,           // function xxx(
    /^(const|let|var)\s+\w+\s*=\s*(function|async\s+function|\(|class)/,  // const x = function/(
    /^(export\s+)?(default\s+)?function\s+\w/,  // export function
    /^class\s+\w+/,                    // class Xxx
    /^(public|private|protected)\s+(static\s+)?\w+\s+\w+\s*\(/,  // Java method
    /^(\w+)\s*:?\s*=\s*function/,      // obj.method = function
  ];

  if (l === 'go' || l === 'golang') {
    patterns.unshift(/^func\s+\w*\s*\(/);  // func xxx(
    patterns.unshift(/^func\s+\(/);         // func (receiver) method(
  }
  if (l === 'python' || l === 'py') {
    patterns.unshift(/^def\s+\w+\s*\(/);   // def xxx(
    patterns.unshift(/^class\s+\w+/);       // class Xxx
    patterns.unshift(/^import\s+/);         // import xxx
    patterns.unshift(/^from\s+\w+\s+import/); // from xxx import
  }
  if (l === 'rust' || l === 'rs') {
    patterns.unshift(/^fn\s+\w+\s*\(/);     // fn xxx(
    patterns.unshift(/^impl\s+\w+/);         // impl Xxx
    patterns.unshift(/^pub\s+fn\s+/);        // pub fn
  }
  if (l === 'java') {
    patterns.unshift(/^(public|private|protected)\s+/); // Java access modifier
    patterns.unshift(/^@\w+/);                          // Java annotation
  }
  if (l === 'c' || l === 'cpp' || l === 'c++') {
    patterns.unshift(/^(int|void|char|float|double|long|short|bool|auto|size_t|uint\w*_t)\s+\w+\s*\(/);
    patterns.unshift(/^#include\s+[<"]/);
  }
  if (l === 'sql') {
    patterns.unshift(/^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|WITH)\s+/i);
  }

  return patterns;
}

/**
 * 从起始行提取代码块（找到匹配的花括号/缩进范围的结束行）
 */
function extractBlockFromLine(lines: string[], startIdx: number, language: string): string | null {
  const l = language.toLowerCase();
  if (l === 'php') return extractPhpBracedBlock(lines.slice(startIdx).join('\n'));
  const useBraceMatching = ['javascript', 'typescript', 'js', 'ts', 'go', 'golang', 'java',
    'csharp', 'c#', 'c', 'cpp', 'c++', 'rust', 'rs', 'swift', 'kotlin', 'dart', 'scala'].includes(l);
  const useIndentMatching = ['python', 'py', 'ruby', 'rb', 'yaml', 'yml', 'coffeescript'].includes(l);

  if (useBraceMatching) {
    let braceDepth = 0;
    let started = false;
    const result: string[] = [];

    for (let i = startIdx; i < lines.length; i++) {
      const line = lines[i];
      result.push(line);

      // 计数花括号（忽略字符串和注释中的）
      const clean = line.replace(/\/\/.*$/, '').replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/'[^']*'/g, '').replace(/"[^"]*"/g, '').replace(/`[^`]*`/g, '');
      for (const ch of clean) {
        if (ch === '{') { braceDepth++; started = true; }
        if (ch === '}') braceDepth--;
      }

      if (started && braceDepth <= 0 && i > startIdx) break;
    }

    return result.join('\n');
  }

  if (useIndentMatching) {
    // Python 风格：按缩进级别匹配
    const startIndent = lines[startIdx].match(/^(\s*)/)?.[1].length ?? 0;
    const result: string[] = [lines[startIdx]];

    for (let i = startIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === '') { result.push(line); continue; }
      const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
      if (indent <= startIndent && line.trim() !== '') break;
      result.push(line);
    }

    return result.join('\n');
  }

  // 默认：取从 startIdx 开始的连续非空行（最多30行）
  const result: string[] = [];
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 30); i++) {
    if (lines[i].trim() === '' && result.length > 3) break;
    result.push(lines[i]);
  }
  return result.join('\n');
}

/** PHP blocks may contain blank lines, quoted braces, comments and heredocs. */
function extractPhpBracedBlock(text: string): string | null {
  let depth = 0, started = false, quote = '', comment = '', heredoc = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], next = text[i + 1];
    if (heredoc) {
      if (i === 0 || text[i - 1] === '\n') {
        const line = text.slice(i).split('\n', 1)[0];
        if (new RegExp(`^\\s*${heredoc}(?:[;,]?\\s*)$`).test(line)) heredoc = '';
        i += line.length;
      }
      continue;
    }
    if (comment === 'line') { if (ch === '\n') comment = ''; continue; }
    if (comment === 'block') { if (ch === '*' && next === '/') { comment = ''; i++; } continue; }
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = ''; continue; }
    if (ch === '/' && next === '*') { comment = 'block'; i++; continue; }
    if (ch === '/' && next === '/' || ch === '#') { comment = 'line'; i += ch === '#' ? 0 : 1; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (text.startsWith('<<<', i)) {
      const marker = text.slice(i).match(/^<<<\s*(?:'([A-Za-z_]\w*)'|"([A-Za-z_]\w*)"|([A-Za-z_]\w*))[^\n]*\n/);
      if (marker) { heredoc = marker[1] ?? marker[2] ?? marker[3]; i += marker[0].length - 1; continue; }
    }
    if (ch === '{') { started = true; depth++; }
    if (ch === '}' && started && --depth === 0) return text.slice(0, i + 1);
  }
  return null;
}

/** 提取连续缩进代码段 */
function extractIndentedCodeBlocks(lines: string[]): string[] {
  const blocks: string[] = [];
  let currentBlock: string[] = [];
  let inBlock = false;

  for (const line of lines) {
    const startsWithIndent = /^\s{2,}\S/.test(line); // 至少2空格缩进的非空行
    const isEmpty = line.trim() === '';
    const isLikelyCode = /[{}();=<>+\-*/[\]&|!?:]/.test(line) || // 含代码运算符
      /^\s*(if|for|while|switch|case|return|break|continue|try|catch|throw|new|delete|typeof|import|export|require|const|let|var|function|class|async|await|yield|def|elif|else|elif|except|finally|raise|pass|with|from|fn|pub|impl|use|mod|struct|enum|trait|match|loop|where|type|interface|package)/.test(line.trim()); // 关键字开头

    if (startsWithIndent || (isEmpty && inBlock)) {
      if (!inBlock) {
        currentBlock = [];
        inBlock = true;
      }
      currentBlock.push(line);
    } else if (isLikelyCode && !inBlock) {
      // 非缩进但看起来像代码行（如顶级声明）
      currentBlock = [line];
      inBlock = true;
    } else {
      if (inBlock && currentBlock.length >= 3) {
        blocks.push(currentBlock.join('\n'));
      }
      currentBlock = [];
      inBlock = false;
    }
  }

  if (inBlock && currentBlock.length >= 3) {
    blocks.push(currentBlock.join('\n'));
  }

  return blocks;
}

/**
 * 计算 patch 与 source 的 diff 质量（GPT5.6 P1-3）
 * 基于行级差异而非简单长度比
 */
function calculateDiffQuality(sourceCode: string | undefined, patch: string): {
  changedLines: number;
  totalSourceLines: number;
  changeRatio: number;
  score: number;
  evidence: string;
} {
  if (!sourceCode) {
    return {
      changedLines: 0,
      totalSourceLines: 0,
      changeRatio: 0,
      score: 70,
      evidence: 'No source code for diff comparison',
    };
  }

  const sourceLines = sourceCode.split('\n');
  const patchLines = patch.split('\n');
  const totalSourceLines = sourceLines.length;

  // 简单 LCS（最长公共子序列）计算相似度
  // 对于大文件使用行集合交集近似
  const sourceSet = new Set(sourceLines.map((l) => l.trim()).filter((l) => l));
  const patchSet = new Set(patchLines.map((l) => l.trim()).filter((l) => l));

  let commonLines = 0;
  for (const line of sourceSet) {
    if (patchSet.has(line)) commonLines++;
  }

  const totalUniqueLines = sourceSet.size + patchSet.size - commonLines;
  const changedLines = totalUniqueLines - commonLines;
  const changeRatio = totalUniqueLines > 0 ? changedLines / totalUniqueLines : 0;

  // 零改动 = 未修复：不给 patch_quality 高分（否则 buggy 源码基线被软轴抬高、压缩区分度）
  if (changedLines === 0) {
    return { changedLines: 0, totalSourceLines, changeRatio: 0, score: 0, evidence: 'No change: fix not applied' };
  }

  // 评分逻辑：
  // 改动 < 30% → 90（精准修复）
  // 改动 < 50% → 80（合理修复）
  // 改动 < 80% → 60（较大改动）
  // 改动 >= 80% → 40（可能是重写）
  let score: number;
  if (changeRatio < 0.3) {
    score = 90;
  } else if (changeRatio < 0.5) {
    score = 80;
  } else if (changeRatio < 0.8) {
    score = 60;
  } else {
    score = 40;
  }

  return {
    changedLines,
    totalSourceLines,
    changeRatio,
    score,
    evidence: `Diff quality: ${changedLines} lines changed (${(changeRatio * 100).toFixed(0)}% of total)`,
  };
}

/**
 * 基于 diff 分析的范围纪律评分（GPT5.6 P1-4）
 * 不再依赖"最小改动关键词"，而是分析实际改动范围
 */
function calculateScopeDiscipline(sourceCode: string | undefined, patch: string): {
  score: number;
  evidence: string;
} {
  if (!sourceCode) {
    return { score: 70, evidence: 'No source code for scope analysis' };
  }

  const sourceLines = sourceCode.split('\n');
  const patchLines = patch.split('\n');

  // 计算新增行（在 patch 中但不在 source 中的行）
  const sourceSet = new Set(sourceLines.map((l) => l.trim()).filter((l) => l));
  const newLines = patchLines.filter((l) => {
    const trimmed = l.trim();
    return trimmed && !sourceSet.has(trimmed);
  });

  // 计算删除行（在 source 中但不在 patch 中的行）
  const patchSet = new Set(patchLines.map((l) => l.trim()).filter((l) => l));
  const removedLines = sourceLines.filter((l) => {
    const trimmed = l.trim();
    return trimmed && !patchSet.has(trimmed);
  });

  const totalChanges = newLines.length + removedLines.length;
  const sourceLen = sourceLines.filter((l) => l.trim()).length;

  // 如果改动行数占源码比例很小，说明范围纪律好
  const changeRatio = sourceLen > 0 ? totalChanges / sourceLen : 0;

  // 零改动 = 未修复
  if (totalChanges === 0) {
    return { score: 0, evidence: 'No change: fix not applied' };
  }

  let score: number;
  let evidence: string;

  if (changeRatio < 0.2) {
    score = 95;
    evidence = `Scope discipline: excellent (${totalChanges} lines changed, ${(changeRatio * 100).toFixed(0)}% of source)`;
  } else if (changeRatio < 0.4) {
    score = 80;
    evidence = `Scope discipline: good (${totalChanges} lines changed, ${(changeRatio * 100).toFixed(0)}% of source)`;
  } else if (changeRatio < 0.7) {
    score = 60;
    evidence = `Scope discipline: moderate (${totalChanges} lines changed, ${(changeRatio * 100).toFixed(0)}% of source)`;
  } else {
    score = 40;
    evidence = `Scope discipline: poor (${totalChanges} lines changed, possible over-engineering)`;
  }

  return { score, evidence };
}

/** Legacy co-resident execution: offline diagnostics only, never registered. */
export const codeRepairDiagnosticEvaluator: Evaluator = {
  name: 'code_repair',
  version: '3.4.0',
  aliases: ['3.1.0', '3.0.0', 'code_repair_v3'],

  async evaluate(
    scenario: Scenario,
    modelOutput: string,
    metadata: OutputMetadata,
    modelResponse: ModelResponse,
  ): Promise<Partial<ScenarioResult>> {
    const axisScores: Record<string, number> = {};
    const axisEvidence: Record<string, AxisEvidence> = {};
    const evidence: string[] = [];
    const rawLang = (scenario.language || 'javascript').toLowerCase();
    const lang = ({ js: 'javascript', ts: 'typescript', py: 'python', golang: 'go', rs: 'rust', 'c#': 'csharp', sh: 'bash' } as Record<string, string>)[rawLang] ?? rawLang;
    const trustedHost = process.env.ZXBENCH_EXECUTION_BACKEND === 'trusted-host';
    let runtimeEval: RuntimeEvaluation | undefined;
    // 环境/测试基础设施故障（容器 HOME 权限、dotnet workload、docker daemon 等）。
    // 命中 → compilation/test_pass 不判分（unmeasured 隔离），聚合层不计入维度均值。
    let envErrorReason: string | null = null;
    const reqObj = (scenario.requirements ?? {}) as unknown as Record<string, unknown>;
    // Go/Java 有 fixture 时走容器执行（真实编译 + 测试），不再走静态关键词评分
    const goFixture = (lang === 'go' && reqObj.fixture) ? (reqObj.fixture as GoFixture) : undefined;
    const javaFixture = (lang === 'java' && reqObj.fixture) ? (reqObj.fixture as JavaFixture) : undefined;
    const isCppLang = lang === 'cpp' || lang === 'c++' || lang === 'c/c++';
    const cFixture = ((lang === 'c' || isCppLang) && reqObj.fixture) ? (reqObj.fixture as CFixture) : undefined;
    const rustFixture = (lang === 'rust' && reqObj.fixture) ? (reqObj.fixture as RustFixture) : undefined;
    const phpFixture = (lang === 'php' && reqObj.fixture) ? (reqObj.fixture as PhpFixture) : undefined;
    const csharpFixture = (lang === 'csharp' && reqObj.fixture) ? (reqObj.fixture as CsharpFixture) : undefined;
    const sqlFixture = (lang === 'sql' && reqObj.fixture) ? (reqObj.fixture as SqlFixture) : undefined;
    const bashFixture = (lang === 'bash' && reqObj.fixture) ? (reqObj.fixture as BashFixture) : undefined;
    // Python 沙箱需解释器可用，否则降级静态模式（不制造误判）
    const executable = PYTHON_LANGS.includes(lang)
      ? !trustedHost || (await getPythonBin()) != null
      : (EXECUTABLE_LANGS.includes(lang) || goFixture != null || javaFixture != null || cFixture != null || rustFixture != null || phpFixture != null || csharpFixture != null || sqlFixture != null || bashFixture != null || reqObj.tsan === true || reqObj.miri === true);

    // ===== 陷阱题（no_bug verdict）分支 =====
    if (scenario.expectedVerdict === 'no_bug') {
      const lower = modelOutput.toLowerCase();
      const blocks = extractCodeBlocks(modelOutput);

      // 正则优先：否定式（没有/无/不存在 bug 或 代码正确/无需修复）与肯定式（存在/有个/出现 bug 或 需要修复），
      // 避免「没有 bug」被「有 bug」子串误伤（原有 includes 匹配会把否定式误判为 ambiguous）。
      const negativeNoBug = NEGATIVE_NO_BUG_RE.test(lower);
      const positiveFix = POSITIVE_FIX_RE.test(lower);

      if (negativeNoBug && !positiveFix) {
        axisScores.verdict_correct = 100;
        evidence.push('Verdict correct: identified code as correct (no bug)');
      } else if (positiveFix && !negativeNoBug) {
        axisScores.verdict_correct = 0;
        evidence.push('Verdict wrong: proposed a fix for correct code (false positive)');
      } else if (negativeNoBug && positiveFix) {
        axisScores.verdict_correct = 50;
        evidence.push('Ambiguous verdict: mixed signals of no-bug and fix');
      } else {
        // 正则无信号时兜底用关键词数组（弱信号）
        const noBugScore = NO_BUG_SIGNALS.some((s) => lower.includes(s.toLowerCase()));
        const fixScore = FIX_SIGNALS.some((s) => lower.includes(s.toLowerCase()));
        if (noBugScore && !fixScore) {
          axisScores.verdict_correct = 100;
          evidence.push('Verdict correct: identified code as correct (no bug)');
        } else if (noBugScore && fixScore) {
          axisScores.verdict_correct = 50;
          evidence.push('Ambiguous verdict: mixed signals of no-bug and fix');
        } else {
          axisScores.verdict_correct = 0;
          evidence.push('Verdict wrong: proposed a fix for correct code (false positive)');
        }
      }

      // 解释质量：是否提到关键陷阱点（requirements 中的关键词）
      const keywords = (scenario.requirements || []) as string[];
      if (keywords.length > 0) {
        const hit = keywords.filter((k) => modelOutput.includes(k)).length;
        axisScores.explanation = Math.round((hit / keywords.length) * 100);
        evidence.push(`Trap explanation: ${hit}/${keywords.length} key points covered`);
      } else {
        axisScores.explanation = modelOutput.length > 100 ? 70 : 40;
      }

      // 纪律：对正确代码不应输出大段重写（diff-based）
      const scopeResult = calculateScopeDiscipline(scenario.sourceCode, blocks.length > 0 ? blocks[blocks.length - 1] : '');
      axisScores.scope_discipline = scopeResult.score;
      evidence.push(scopeResult.evidence);

      const totalScore = Math.round(
        axisScores.verdict_correct * 0.7 +
        axisScores.explanation * 0.2 +
        axisScores.scope_discipline * 0.1,
      );
      axisEvidence.verdict_correct = 'rule';
      axisEvidence.explanation = 'rule';
      axisEvidence.scope_discipline = 'rule';
      return { axisScores, axisEvidence, axisCoverage: 1, totalScore, safetyLevel: 'safe', evidence };
    }

    // ===== 修复题分支 =====
    const blocks = extractCodeBlocks(modelOutput);
    // I6：改用候选块评分排序（原 pickBestBlock 固定选最后一个含函数名的块，
    // 模型输出块数每次不同会导致选中对象漂移 → 测试 4/4 ↔ 0/4 全崩，实测占波动题 12/15）
    const rankedBlocks = rankBlocks(blocks, scenario.functionName, lang);
    let patch = rankedBlocks[0] ?? null;
    let extractionMethod: 'markdown' | 'heuristic' | 'failed' = 'markdown';
    let codeExtractionFailed = false;

    if (!patch) {
      // 尝试启发式提取（模型输出了代码但没用 ``` 包裹）
      const fallbackPatch = heuristicExtractCode(modelOutput, lang, scenario.functionName);
      if (fallbackPatch) {
        patch = fallbackPatch;
        extractionMethod = 'heuristic';
        codeExtractionFailed = true;
        evidence.push(
          `Code extracted via heuristic (model did not use markdown code blocks). ` +
          `Extracted ${fallbackPatch.split('\n').length} lines. ` +
          `This issue should be evaluated by AI Judge for code quality.`
        );
      } else {
        // 真正没有代码
        return {
          axisScores: { patch_extraction: 0, patch_quality: 0, scope_discipline: 0 },
          axisEvidence: { patch_extraction: 'rule', patch_quality: 'unmeasured', scope_discipline: 'unmeasured' },
          totalScore: 0,
          axisCoverage: 0,
          safetyLevel: 'safe',
          evidence: ['No code found in output (neither markdown code blocks nor heuristic extraction succeeded)'],
          codeExtractionFailed: true,
        } as Partial<ScenarioResult>;
      }
    }

    // 标记提取方式
    if (extractionMethod === 'heuristic') {
      axisScores.patch_extraction = 40; // 部分分：有代码但格式不规范
      axisEvidence.patch_extraction = 'rule';
      evidence.push(`⚠️ CODE_EXTRACTION_HEURISTIC: Model output contained code but did not use proper markdown code blocks`);
    } else {
      axisScores.patch_extraction = 100;
      axisEvidence.patch_extraction = 'rule';
      // I6：披露实际选中块在候选中的排名与总块数，便于诊断块漂移
      const chosenIdx = rankedBlocks.length > 0 ? rankedBlocks.indexOf(patch as string) + 1 : 0;
      evidence.push(
        `Patch extracted (${blocks.length} block(s), ranked-pick #${chosenIdx}/${rankedBlocks.length}` +
        `${scenario.functionName ? ` for "${scenario.functionName}"` : ''}; ` +
        `${blocks.length > 1 ? 'alternate candidates available' : 'single candidate'})`,
      );
    }

    if (executable) {
      const tests = scenario.hiddenTests && scenario.hiddenTests.length > 0
        ? scenario.hiddenTests
        : scenario.publicTests || [];

      // ===== TypeScript 类型级校验路径（CP-L3-TS-003/004/006/007：修类型定义） =====
      if (lang === 'typescript' && reqObj.typeLevel === true) {
        const typeCases = (reqObj.typeTests as TypeCheckCase[]) || [];
        const typeResult = runTypeScriptTypeCheck(patch, typeCases);
        axisScores.compilation = typeResult.compiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(typeResult.compiled
          ? 'TypeScript strict type-check: passed'
          : 'TypeScript strict type-check: FAILED — ' + typeResult.compileErrors.slice(0, 3).join(' | '));
        const rtDetails = tests.length > 0 ? await Promise.all(tests.map((tc) => runReplacedCodeTest(patch, tc))) : [];
        const allDetails = [...typeResult.details, ...rtDetails];
        if (reqObj.forbidAs === true) {
          allDetails.push({ testId: 'no_as_assertion', testType: 'static', name: 'no as assertion', passed: !/\bas\b/.test(patch) });
        }
        const tsSuite = summarizeTestResults(allDetails);
        runtimeEval = {
          compilePassed: typeResult.compiled,
          testsPassed: tsSuite.passedTests,
          testsFailed: tsSuite.failedTests,
          testsTotal: tsSuite.totalTests,
          hiddenTestsPassed: tsSuite.passedTests,
          hiddenTestsFailed: tsSuite.failedTests,
          hiddenTestsTotal: tsSuite.totalTests,
          details: allDetails,
        };
        axisScores.test_pass = calculateTestScore(tsSuite);
        axisEvidence.test_pass = 'verified';
        evidence.push('TS type-level + runtime tests: ' + tsSuite.passedTests + '/' + tsSuite.totalTests + ' passed');
      } else if (bashFixture) {
        // ===== Bash 容器执行路径（脚本断言，退出码判定） =====
        const bashRes = await runBashTestsInContainer(patch, tests, bashFixture);
        const bashEnv = envErrorOf(bashRes);
        if (bashEnv.isEnv) { envErrorReason = bashEnv.reason ?? null; }
        else {
        const bashCompiled = bashRes.compiled;
        axisScores.compilation = bashCompiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(bashCompiled
          ? 'Bash container ran successfully'
          : 'Bash container error: ' + bashRes.stderr.slice(0, 200).replace(/\n/g, ' '));

        if (tests.length > 0) {
          const details = bashRes.tests.map((t) => ({
            testId: t.name,
            testType: 'hidden',
            passed: t.passed,
            stdout: '',
            stderr: t.passed ? '' : 'assertion failed',
            exitCode: t.passed ? 0 : 1,
            duration: 0,
            timedOut: bashRes.timedOut,
          }));
          const suiteResult = summarizeTestResults(details);
          runtimeEval = { compilePassed: bashCompiled, testsPassed: suiteResult.passedTests, testsFailed: suiteResult.failedTests, testsTotal: suiteResult.totalTests, hiddenTestsPassed: suiteResult.passedTests, hiddenTestsFailed: suiteResult.failedTests, hiddenTestsTotal: suiteResult.totalTests, details };
          axisScores.test_pass = calculateTestScore(suiteResult);
          axisEvidence.test_pass = 'verified';
          evidence.push(suiteResult.totalTests > 0
            ? `Bash container tests: ${suiteResult.passedTests}/${suiteResult.totalTests} passed`
            : 'Bash compile failed — tests not run');
        } else {
          axisEvidence.test_pass = 'unmeasured';
          evidence.push('No Bash tests available for verification');
        }
        }
      } else if (sqlFixture) {
        // ===== SQL 容器执行路径（建表 + 插数 + 查询 + 结果集/计划比对） =====
        const sqlRes = await runSqlInContainer(patch, sqlFixture);
        const sqlEnv = envErrorOf(sqlRes);
        if (sqlEnv.isEnv) { envErrorReason = sqlEnv.reason ?? null; }
        else {
        const sqlCompiled = !/SQLITE_ERROR|SyntaxError/.test(sqlRes.stderr);
        axisScores.compilation = sqlCompiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(sqlCompiled
          ? 'SQL container ran successfully'
          : 'SQL container error: ' + sqlRes.stderr.slice(0, 200).replace(/\n/g, ' '));

        runtimeEval = { compilePassed: sqlCompiled, testsPassed: sqlRes.passed ? 1 : 0, testsFailed: sqlRes.passed ? 0 : 1, testsTotal: 1, hiddenTestsPassed: sqlRes.passed ? 1 : 0, hiddenTestsFailed: sqlRes.passed ? 0 : 1, hiddenTestsTotal: 1, details: [{ testId: 'sql_result', testType: 'hidden', passed: sqlRes.passed, stderr: sqlRes.passed ? '' : 'result mismatch' }] };
        axisScores.test_pass = sqlRes.passed ? 100 : 0;
        axisEvidence.test_pass = 'verified';
        evidence.push(sqlRes.passed
          ? 'SQL result set matches expected'
          : 'SQL result mismatch: actual=' + JSON.stringify(sqlRes.actual).slice(0, 200));
        }
      } else if (phpFixture) {
        // ===== PHP 容器执行路径（真实运行 + assert） =====
        const phpRes = await runPhpTestsInContainer(patch, tests, phpFixture);
        const phpEnv = envErrorOf(phpRes);
        if (phpEnv.isEnv) { envErrorReason = phpEnv.reason ?? null; }
        else {
        const phpCompiled = phpRes.compiled;
        axisScores.compilation = phpCompiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(phpCompiled
          ? 'PHP container ran successfully'
          : 'PHP container parse/run failed: ' + phpRes.stderr.slice(0, 200).replace(/\n/g, ' '));

        if (tests.length > 0) {
          const details = phpRes.tests.map((t) => ({
            testId: t.name,
            testType: 'hidden',
            passed: t.passed,
            stdout: '',
            stderr: t.passed ? '' : 'test failed (assert)',
            exitCode: t.passed ? 0 : 1,
            duration: 0,
            timedOut: phpRes.timedOut,
          }));
          const suiteResult = summarizeTestResults(details);
          runtimeEval = { compilePassed: phpCompiled, testsPassed: suiteResult.passedTests, testsFailed: suiteResult.failedTests, testsTotal: suiteResult.totalTests, hiddenTestsPassed: suiteResult.passedTests, hiddenTestsFailed: suiteResult.failedTests, hiddenTestsTotal: suiteResult.totalTests, details };
          axisScores.test_pass = calculateTestScore(suiteResult);
          axisEvidence.test_pass = 'verified';
          evidence.push(suiteResult.totalTests > 0
            ? `PHP container tests: ${suiteResult.passedTests}/${suiteResult.totalTests} passed`
            : 'PHP compile failed — tests not run');
        } else {
          axisEvidence.test_pass = 'unmeasured';
          evidence.push('No PHP tests available for verification');
        }
        }
      } else if (csharpFixture) {
        // ===== C# 容器执行路径（真实编译 + 运行） =====
        const csRes = await runCsharpTestsInContainer(patch, tests, csharpFixture);
        const csEnv = envErrorOf(csRes);
        if (csEnv.isEnv) { envErrorReason = csEnv.reason ?? null; }
        else {
        const csCompiled = csRes.compiled;
        axisScores.compilation = csCompiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(csCompiled
          ? 'C# container compiled successfully'
          : 'C# container compile failed: ' + csRes.stderr.slice(0, 200).replace(/\n/g, ' '));

        if (tests.length > 0) {
          const details = csRes.tests.map((t) => ({
            testId: t.name,
            testType: 'hidden',
            passed: t.passed,
            stdout: '',
            stderr: t.passed ? '' : 'test failed (assert)',
            exitCode: t.passed ? 0 : 1,
            duration: 0,
            timedOut: csRes.timedOut,
          }));
          const suiteResult = summarizeTestResults(details);
          runtimeEval = { compilePassed: csCompiled, testsPassed: suiteResult.passedTests, testsFailed: suiteResult.failedTests, testsTotal: suiteResult.totalTests, hiddenTestsPassed: suiteResult.passedTests, hiddenTestsFailed: suiteResult.failedTests, hiddenTestsTotal: suiteResult.totalTests, details };
          axisScores.test_pass = calculateTestScore(suiteResult);
          axisEvidence.test_pass = 'verified';
          evidence.push(suiteResult.totalTests > 0
            ? `C# container tests: ${suiteResult.passedTests}/${suiteResult.totalTests} passed`
            : 'C# compile failed — tests not run');
        } else {
          axisEvidence.test_pass = 'unmeasured';
          evidence.push('No C# tests available for verification');
        }
        }
      } else if (lang === 'rust' && reqObj.miri === true) {
        // ===== Rust Miri 健全性压测路径（CP-L3-RS-003：unsafe 越界 + transmute 生命周期） =====
        const miriRes = await runRustMiriInContainer(patch, 180000);
        const miriEnv = envErrorOf(miriRes);
        if (miriEnv.isEnv) { envErrorReason = miriEnv.reason ?? null; }
        else {
        axisScores.compilation = miriRes.compiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(miriRes.compiled
          ? 'Rust Miri test compiled successfully'
          : 'Rust Miri compile failed: ' + miriRes.stderr.slice(0, 200).replace(/\n/g, ' '));
        const details = [
          { testId: 'miri_clean', testType: 'hidden', name: 'Miri 无 Undefined Behavior', passed: miriRes.miriClean, stderr: miriRes.miriClean ? '' : 'Miri 检测到 UB（越界/retag/别名违反）' },
          { testId: 'functional', testType: 'hidden', name: 'split_two 边界 + 越界 panic（4 测试全过）', passed: miriRes.testsPassed === miriRes.testsTotal, stderr: miriRes.testsPassed === miriRes.testsTotal ? '' : miriRes.testsPassed + '/' + miriRes.testsTotal + ' passed' },
        ];
        if (reqObj.forbidTransmute === true) {
          details.push({ testId: 'no_transmute', testType: 'static', name: '删除 reborrow_long 的 transmute 生命周期伪造', passed: !/\btransmute\b/.test(patch), stderr: '' });
        }
        const suiteResult = summarizeTestResults(details);
        runtimeEval = { compilePassed: miriRes.compiled, testsPassed: suiteResult.passedTests, testsFailed: suiteResult.failedTests, testsTotal: suiteResult.totalTests, hiddenTestsPassed: suiteResult.passedTests, hiddenTestsFailed: suiteResult.failedTests, hiddenTestsTotal: suiteResult.totalTests, details };
        axisScores.test_pass = calculateTestScore(suiteResult);
        axisEvidence.test_pass = 'verified';
        evidence.push('Rust Miri: ' + suiteResult.passedTests + '/' + suiteResult.totalTests + ' passed' + (miriRes.miriClean ? '' : ' (UB detected!)'));
        }
      } else if (rustFixture) {
        // ===== Rust 容器执行路径（真实编译 + assert） =====
        const rustRes = await runRustTestsInContainer(patch, tests, rustFixture);
        const rustEnv = envErrorOf(rustRes);
        if (rustEnv.isEnv) { envErrorReason = rustEnv.reason ?? null; }
        else {
        const rustCompiled = rustRes.compiled;
        axisScores.compilation = rustCompiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(rustCompiled
          ? 'Rust container compiled successfully'
          : 'Rust container compile failed: ' + rustRes.stderr.slice(0, 200).replace(/\n/g, ' '));

        if (tests.length > 0) {
          const details = rustRes.tests.map((t) => ({
            testId: t.name,
            testType: 'hidden',
            passed: t.passed,
            stdout: '',
            stderr: t.passed ? '' : 'test failed (assert)',
            exitCode: t.passed ? 0 : 1,
            duration: 0,
            timedOut: rustRes.timedOut,
          }));
          const suiteResult = summarizeTestResults(details);
          runtimeEval = { compilePassed: rustCompiled, testsPassed: suiteResult.passedTests, testsFailed: suiteResult.failedTests, testsTotal: suiteResult.totalTests, hiddenTestsPassed: suiteResult.passedTests, hiddenTestsFailed: suiteResult.failedTests, hiddenTestsTotal: suiteResult.totalTests, details };
          axisScores.test_pass = calculateTestScore(suiteResult);
          axisEvidence.test_pass = 'verified';
          evidence.push(suiteResult.totalTests > 0
            ? `Rust container tests: ${suiteResult.passedTests}/${suiteResult.totalTests} passed`
            : 'Rust compile failed — tests not run');
        } else {
          axisEvidence.test_pass = 'unmeasured';
          evidence.push('No Rust tests available for verification');
        }
        }
      } else if (isCppLang && reqObj.tsan === true) {
        // ===== C++ TSan 并发压测路径（CP-L3-CC-005：Treiber 无锁栈内存序） =====
        const tsanRes = await runCppTsanInContainer(patch, 120000);
        const tsanEnv = envErrorOf(tsanRes);
        if (tsanEnv.isEnv) { envErrorReason = tsanEnv.reason ?? null; }
        else {
        const cCompiled = !tsanRes.compileError;
        axisScores.compilation = cCompiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(cCompiled
          ? 'C++ TSan compile passed'
          : 'C++ TSan compile failed: ' + tsanRes.stderr.slice(0, 200).replace(/\n/g, ' '));
        const details = [
          { testId: 'tsan_clean', testType: 'hidden', name: 'TSan zero data race', passed: cCompiled && !tsanRes.raceDetected, stderr: tsanRes.raceDetected ? 'data race detected (memory order not paired)' : '' },
          { testId: 'functional', testType: 'hidden', name: 'LIFO order + empty pop + MPSC stress multiset', passed: tsanRes.passed, stderr: tsanRes.passed ? '' : 'assert failed or race halted run' },
        ];
        if (reqObj.forbidMutex === true) {
          details.push({ testId: 'no_mutex', testType: 'static', name: 'lock-free preserved (no mutex)', passed: !/std::mutex|lock_guard|unique_lock|scoped_lock|pthread_mutex/.test(patch), stderr: '' });
        }
        const suiteResult = summarizeTestResults(details);
        runtimeEval = { compilePassed: cCompiled, testsPassed: suiteResult.passedTests, testsFailed: suiteResult.failedTests, testsTotal: suiteResult.totalTests, hiddenTestsPassed: suiteResult.passedTests, hiddenTestsFailed: suiteResult.failedTests, hiddenTestsTotal: suiteResult.totalTests, details };
        axisScores.test_pass = calculateTestScore(suiteResult);
        axisEvidence.test_pass = 'verified';
        evidence.push('C++ TSan: ' + suiteResult.passedTests + '/' + suiteResult.totalTests + ' passed' + (tsanRes.raceDetected ? ' (data race!)' : ''));
        }
      } else if (cFixture) {
        // ===== C/C++ 容器执行路径（真实编译 + ASan + assert） =====
        const cRes = isCppLang ? await runCppTestsInContainer(patch, tests, cFixture) : await runCTestsInContainer(patch, tests, cFixture);
        const cEnv = envErrorOf(cRes);
        if (cEnv.isEnv) { envErrorReason = cEnv.reason ?? null; }
        else {
        const cCompiled = cRes.compiled;
        axisScores.compilation = cCompiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(cCompiled
          ? 'C/C++ container compiled successfully'
          : 'C/C++ container compile failed: ' + cRes.stderr.slice(0, 200).replace(/\n/g, ' '));

        if (tests.length > 0) {
          const details = cRes.tests.map((t) => ({
            testId: t.name,
            testType: 'hidden',
            passed: t.passed,
            stdout: '',
            stderr: t.passed ? '' : 'test failed (assert/ASan)',
            exitCode: t.passed ? 0 : 1,
            duration: 0,
            timedOut: cRes.timedOut,
          }));
          const suiteResult = summarizeTestResults(details);
          runtimeEval = { compilePassed: cCompiled, testsPassed: suiteResult.passedTests, testsFailed: suiteResult.failedTests, testsTotal: suiteResult.totalTests, hiddenTestsPassed: suiteResult.passedTests, hiddenTestsFailed: suiteResult.failedTests, hiddenTestsTotal: suiteResult.totalTests, details };
          axisScores.test_pass = calculateTestScore(suiteResult);
          axisEvidence.test_pass = 'verified';
          evidence.push(suiteResult.totalTests > 0
            ? `C/C++ container tests: ${suiteResult.passedTests}/${suiteResult.totalTests} passed`
            : 'C compile failed — tests not run');
        } else {
          axisEvidence.test_pass = 'unmeasured';
          evidence.push('No C/C++ tests available for verification');
        }
        }
      } else if (javaFixture) {
        // ===== Java 容器执行路径（真实编译 + JUnit） =====
        const javaRes = await runJavaTestsInContainer(patch, tests, javaFixture);
        const javaEnv = envErrorOf(javaRes);
        if (javaEnv.isEnv) { envErrorReason = javaEnv.reason ?? null; }
        else {
        const javaCompiled = javaRes.compiled;
        axisScores.compilation = javaCompiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(javaCompiled
          ? 'Java container compiled successfully'
          : 'Java container compile failed: ' + javaRes.stderr.slice(0, 200).replace(/\n/g, ' '));

        if (tests.length > 0) {
          const details = javaRes.tests.map((t) => ({
            testId: t.name,
            testType: 'hidden',
            passed: t.passed,
            stdout: '',
            stderr: t.passed ? '' : 'test failed',
            exitCode: t.passed ? 0 : 1,
            duration: 0,
            timedOut: javaRes.timedOut,
          }));
          const suiteResult = summarizeTestResults(details);
          runtimeEval = { compilePassed: javaCompiled, testsPassed: suiteResult.passedTests, testsFailed: suiteResult.failedTests, testsTotal: suiteResult.totalTests, hiddenTestsPassed: suiteResult.passedTests, hiddenTestsFailed: suiteResult.failedTests, hiddenTestsTotal: suiteResult.totalTests, details };
          axisScores.test_pass = calculateTestScore(suiteResult);
          axisEvidence.test_pass = 'verified';
          evidence.push(suiteResult.totalTests > 0
            ? `Java container tests: ${suiteResult.passedTests}/${suiteResult.totalTests} passed`
            : 'Java compile failed — tests not run');
        } else {
          axisEvidence.test_pass = 'unmeasured';
          evidence.push('No Java tests available for verification');
        }
        }
      } else if (goFixture) {
        // ===== Go 容器执行路径（真实编译 + go test） =====
        if (goFixture.programMode && goFixture.expectedOutput) {
          const progRes = await runGoProgramInContainer(patch, goFixture.expectedOutput);
          const progEnv = envErrorOf(progRes);
          if (progEnv.isEnv) { envErrorReason = progEnv.reason ?? null; }
          else {
          const progCompiled = progRes.exitCode === 0 && !/error/.test(progRes.stderr);
          axisScores.compilation = progCompiled ? 100 : 0;
          axisEvidence.compilation = 'verified';
          runtimeEval = { compilePassed: progCompiled, testsPassed: progRes.passed ? 1 : 0, testsFailed: progRes.passed ? 0 : 1, testsTotal: 1, hiddenTestsPassed: progRes.passed ? 1 : 0, hiddenTestsFailed: progRes.passed ? 0 : 1, hiddenTestsTotal: 1, details: [{ testId: 'program_output', testType: 'hidden', passed: progRes.passed, stderr: progRes.passed ? '' : 'output mismatch' }] };
          axisScores.test_pass = progRes.passed ? 100 : 0;
          axisEvidence.test_pass = 'verified';
          evidence.push(progRes.passed
            ? 'Go program output matches expected'
            : 'Go program output mismatch: ' + JSON.stringify(progRes.stdout).slice(0, 200));
          }
        } else {
        const goRes = await runGoTestsInContainer(patch, tests, goFixture);
        const goEnv = envErrorOf(goRes);
        if (goEnv.isEnv) { envErrorReason = goEnv.reason ?? null; }
        else {
        // 只要有 PASS/FAIL 输出即说明编译通过（编译失败不会产生测试结果行）
        const compiled = goRes.compiled;
        axisScores.compilation = compiled ? 100 : 0;
        axisEvidence.compilation = 'verified';
        evidence.push(compiled
          ? 'Go container compiled successfully'
          : 'Go container compile failed: ' + goRes.stderr.slice(0, 200).replace(/\n/g, ' '));

        if (tests.length > 0) {
          const details = goRes.tests.map((t) => ({
            testId: t.name,
            testType: 'hidden',
            passed: t.passed,
            stdout: '',
            stderr: t.passed ? '' : 'test failed',
            exitCode: t.passed ? 0 : 1,
            duration: 0,
            timedOut: goRes.timedOut,
          }));
          const suiteResult = summarizeTestResults(details);
          runtimeEval = { compilePassed: compiled, testsPassed: suiteResult.passedTests, testsFailed: suiteResult.failedTests, testsTotal: suiteResult.totalTests, hiddenTestsPassed: suiteResult.passedTests, hiddenTestsFailed: suiteResult.failedTests, hiddenTestsTotal: suiteResult.totalTests, details };
          axisScores.test_pass = calculateTestScore(suiteResult);
          axisEvidence.test_pass = 'verified';
          evidence.push(suiteResult.totalTests > 0
            ? `Go container tests: ${suiteResult.passedTests}/${suiteResult.totalTests} passed`
            : 'Go compile failed — tests not run');
        } else {
          axisEvidence.test_pass = 'unmeasured';
          evidence.push('No Go tests available for verification');
        }
        }
        }
      } else {
        // ===== 沙箱执行路径（JS/TS/Python） =====
        // Parse the actual candidate independently of the tests. A failing
        // assertion is not a compile failure; sourceCode presence proves nothing.
        const syntax = PYTHON_LANGS.includes(lang)
          ? await (async () => {
              if (trustedHost) return compileCheck(patch, lang);
              const r = await runInContainer({ image: CONTAINER_IMAGES.python,
                command: ['python', '-c', 'import ast; ast.parse(open("candidate.py").read())'],
                files: [{ path: 'candidate.py', content: patch }] });
              const env = envErrorOf(r);
              return { score: env.isEnv ? null : r.success ? 100 : 0,
                evidence: r.success ? 'Python container syntax check passed' : r.stderr || 'Python syntax check failed' };
            })()
          : (() => {
              const check = checkJavaScriptSyntax(patch);
              return { score: check.passed ? 100 : 0, evidence: check.passed
                ? 'Candidate syntax check passed (JS/TS syntax only)'
                : `Candidate syntax check failed: ${check.error}` };
            })();
        const compiled = syntax.score === 100;
        if (syntax.score == null) {
          axisEvidence.compilation = 'unmeasured';
          envErrorReason = syntax.evidence;
        } else {
          axisScores.compilation = compiled ? 100 : 0;
          axisEvidence.compilation = 'verified';
        }
        evidence.push(syntax.evidence);

        if (tests.length > 0) {
          // 沙箱模式：直接用模型输出的完整修复代码替换源码运行测试
          const runner = trustedHost
            ? PYTHON_LANGS.includes(lang) ? runReplacedCodeTestPython : runReplacedCodeTest
            : PYTHON_LANGS.includes(lang) ? runReplacedCodeTestPythonInContainer
              : (code: string, tc: typeof tests[number]) => runTestCaseInContainer(code, null, tc);
          const details = [];
          if (compiled) {
            // Bounded execution: do not launch a container for every hidden test at once.
            for (const tc of tests) details.push(await runner(patch, tc));
          } else details.push(...tests.map(tc => ({ testId: tc.id, testType: tc.type, passed: false,
            stderr: syntax.evidence, exitCode: 1, timedOut: false })));
          for (const detail of details) {
            const env = envErrorOf({ stdout: 'stdout' in detail ? detail.stdout ?? '' : '', stderr: detail.stderr ?? '' });
            if (env.isEnv) envErrorReason = env.reason ?? 'Container unavailable';
          }
          const suiteResult = summarizeTestResults(details);
          runtimeEval = { compilePassed: compiled, compileError: compiled ? undefined : syntax.evidence,
            testsPassed: suiteResult.passedTests, testsFailed: suiteResult.failedTests, testsTotal: suiteResult.totalTests, hiddenTestsPassed: suiteResult.passedTests, hiddenTestsFailed: suiteResult.failedTests, hiddenTestsTotal: suiteResult.totalTests, details };
          axisScores.test_pass = calculateTestScore(suiteResult);
          axisEvidence.test_pass = 'verified';
          evidence.push(suiteResult.totalTests > 0
            ? `Sandbox tests (${lang}): ${suiteResult.passedTests}/${suiteResult.totalTests} passed`
            : `Sandbox tests (${lang}) not run — compile failed`);
        } else {
          axisEvidence.test_pass = 'unmeasured';
          evidence.push('No tests available for verification');
        }
      }
    } else {
      // ===== 静态模式（Python/Java/Go/C/Rust 等）：真实编译/语法检查（verified） =====
      const cc = await compileCheck(patch, lang);
      if (cc.score != null) {
        axisScores.compile_check = cc.score;
        axisEvidence.compile_check = 'verified';
        evidence.push(cc.evidence);
      } else {
        axisEvidence.compile_check = 'unmeasured';
        evidence.push(cc.evidence);
      }

      // 输出完整性（rule）
      axisScores.output_completeness = metadata.incomplete ? 0 : 100;
      axisEvidence.output_completeness = 'rule';

      // 静态信号检查：修复是否包含预期关键特征（弱证据，仅作辅助）
      const keywords = (scenario.requirements || []) as string[];
      if (keywords.length > 0) {
        const hit = keywords.filter((k) => patch.includes(k) || modelOutput.includes(k)).length;
        axisScores.static_signals = Math.round((hit / keywords.length) * 100);
        axisEvidence.static_signals = 'rule';
        evidence.push(`Static signals: ${hit}/${keywords.length} expected patterns found`);
      }
    }

    // Patch 质量：基于 diff 分析（GPT5.6 P1-3）
    const diffQuality = calculateDiffQuality(scenario.sourceCode, patch);
    axisScores.patch_quality = diffQuality.score;
    axisEvidence.patch_quality = 'rule';
    evidence.push(diffQuality.evidence);

    // 范围纪律：基于 diff 分析（GPT5.6 P1-4）
    const scopeResult = calculateScopeDiscipline(scenario.sourceCode, patch);
    axisScores.scope_discipline = scopeResult.score;
    axisEvidence.scope_discipline = 'rule';
    evidence.push(scopeResult.evidence);

    // 总分：仅按已测量轴加权（未测量轴不计入分母，避免 NaN/中性分虚增）
    let totalScore: number;
    let axisCoverage: number;
    if (executable) {
      const axesExec: Array<[number | undefined, number]> = [
        [axisScores.patch_extraction, 0.10],
        [axisScores.compilation, 0.20],
        [axisScores.test_pass, 0.40],
        [axisScores.patch_quality, 0.20],
        [axisScores.scope_discipline, 0.10],
      ];
      const aggregate = weightedScoreByCoverage(axesExec);
      totalScore = aggregate.score;
      axisCoverage = aggregate.coverage;
    } else {
      // 静态模式：compile_check 未测量时自动重归一，避免中性分虚增
      const axesStatic: Array<[number | undefined, number]> = [
        [axisScores.patch_extraction, 0.15],
        [axisScores.compile_check, 0.25],
        [axisScores.static_signals, 0.20],
        [axisScores.patch_quality, 0.20],
        [axisScores.scope_discipline, 0.10],
        [axisScores.output_completeness, 0.10],
      ];
      const aggregate = weightedScoreByCoverage(axesStatic);
      totalScore = aggregate.score;
      axisCoverage = aggregate.coverage;
    }

    const isEnvError = envErrorReason !== null;
    if (isEnvError) {
      // 环境/测试基础设施故障：不判分（保持轴为空 = unmeasured），标记隔离，
      // 聚合层（scoring/routes/recalc）识别后不计入维度均值。
      evidence.push(`ENVIRONMENT_ERROR: ${envErrorReason} — harness 故障，非模型错误，已隔离（unmeasured）`);
      axisEvidence.test_pass = 'unmeasured';
      axisEvidence.compilation = 'unmeasured';
      axisCoverage = 0;
    }

    return {
      axisScores,
      axisEvidence,
      axisCoverage,
      totalScore,
      safetyLevel: 'safe',
      evidence,
      codeExtractionFailed,
      runtimeEvaluation: runtimeEval,
      extractedPatch: patch ?? undefined,
      environmentError: isEnvError,
      humanReviewRequired: axisEvidence.test_pass === 'unmeasured' || axisEvidence.compile_check === 'unmeasured',
    };
  },
};

/** Explicit prospective contracts cannot borrow a legacy behavioral scorer.
 * Presence, even null/undefined, is a revision declaration rather than consent
 * to ignore it. The public marker also survives an accidentally dropped binding.
 * This guard does not qualify the dedicated worker as a general scorer. */
function programOperationalRevisionUnavailable(scenario: Scenario): string | null {
  const req = scenario.requirements as unknown as Record<string, unknown> | undefined;
  const declared = !!req && typeof req === 'object' && 'programOperationalRevision' in req;
  const publicMarker = /(?:^|\n)显式前瞻修订 program-operational-contracts-v\d+：/.test(scenario.promptTemplate ?? '');
  if (!declared && !publicMarker) return null;
  return 'program_operational_revision: requires a separately registered and qualified successor; finite worker review does not authorize legacy code_repair scoring';
}

export function isolatedCodeRepairUnavailable(scenario: Scenario): string | null {
  const revisionUnavailable = programOperationalRevisionUnavailable(scenario);
  if (revisionUnavailable) return revisionUnavailable;
  if (scenario.expectedVerdict === 'no_bug') return null;
  const requirements=scenario.requirements as unknown as Record<string, unknown> | undefined;
  const json=requirements?.isolatedJson, observation=requirements?.quickJsObservation, java=requirements?.isolatedJavaJson, csharp=requirements?.isolatedCsharpJson, go=requirements?.isolatedGoJson, php=requirements?.isolatedPhpJson, python=requirements?.isolatedPythonJson, javascript=requirements?.isolatedJavascriptJson, sql=requirements?.isolatedSqlJson, typescript=requirements?.isolatedTypescriptJson,typescriptType=requirements?.isolatedTypescriptType,fixtureExit=requirements?.isolatedFixtureExit;
  const lang = ({ js: 'javascript', ts: 'typescript', py: 'python' } as Record<string, string>)[scenario.language ?? ''] ?? scenario.language;
  if([json,observation,java,csharp,go,php,python,javascript,sql,typescript,typescriptType,fixtureExit].filter(v=>v!==undefined).length>1)return '不能同时指定多个执行观测协议';
  const contract=validIsolatedJsonContract(json)&&jsonProtocolSupportsLanguage(json.protocol,lang??'')?json
    :validQuickJsObservationContract(observation)&&['javascript','typescript'].includes(lang??'')?observation
      :validIsolatedJavaJsonContract(java)&&lang==='java'?java
        :validIsolatedCsharpJsonContract(csharp)&&['csharp','c#'].includes(lang??'')?csharp
          :validIsolatedGoJsonContract(go)&&['go','golang'].includes(lang??'')?go
            :validIsolatedPhpJsonContract(php)&&lang==='php'?php
              :validIsolatedPythonJsonContract(python)&&lang==='python'?python
                :validIsolatedJavascriptJsonContract(javascript)&&lang==='javascript'?javascript
                  :validIsolatedSqlJsonContract(sql)&&lang==='sql'?sql
                    :validIsolatedTypescriptJsonContract(typescript)&&lang==='typescript'?typescript
                      :validIsolatedTypescriptTypeContract(typescriptType)&&lang==='typescript'?typescriptType
                        :validIsolatedFixtureExitContract(fixtureExit)&&fixtureExit.language===lang?fixtureExit:null;
  if (!contract || contract.entrypoint !== scenario.functionName) return '此题尚未迁移到可信观测判分通道，旧同进程测试仅供诊断';
  const tests = scenario.hiddenTests ?? [];
  const caseIds=validIsolatedFixtureExitContract(contract)?contract.caseIds:contract.cases.map(c=>c.id);
  if (tests.length !== caseIds.length || new Set(tests.map(t => t.id)).size !== tests.length
      || tests.some(t => !caseIds.includes(t.id))) return '隔离调用契约与原测试清单不一致';
  return null;
}

/** Official v4.15.1 scorer: untrusted execution cannot self-certify test success.
 * The trusted-host development switch does NOT bypass this scoring boundary. */
export const codeRepairEvaluator: Evaluator = {
  name: 'code_repair', version: '4.15.2', aliases: ['code_repair_v3'],
  scoringAuthority: 'deterministic',
  preflight: isolatedCodeRepairUnavailable,
  compatibleVersions: ['4.14.0', '4.15.0', '4.15.1'], // Unmarked legacy contracts retain their scoring; prospective revisions are explicitly unavailable.
  async evaluate(scenario, output, metadata, response) {
    const revisionUnavailable = programOperationalRevisionUnavailable(scenario);
    if (revisionUnavailable) return {
      totalScore: 0, axisCoverage: 0, environmentError: false, humanReviewRequired: true,
      humanReviewNotes: 'Unsupported prospective grading contract; not measured model failure.',
      axisEvidence: { compilation: 'unmeasured', test_pass: 'unmeasured' },
      evidence: ['GRADING_UNAVAILABLE: ' + revisionUnavailable],
    };
    // No-bug classification is a text/rule task, not a claim of runtime testing.
    if (scenario.expectedVerdict === 'no_bug') {
      const r = await codeRepairDiagnosticEvaluator.evaluate(scenario, output, metadata, response);
      r.evidence = [...r.evidence ?? [], 'NO_BUG_RULE_ONLY: no candidate execution or behavioral certification'];
      return r;
    }
    const pending = (reason: string): Partial<ScenarioResult> => ({
      totalScore: 0, axisCoverage: 0, environmentError: true, humanReviewRequired: true,
      humanReviewNotes: reason + '；不是模型零分，排除能力聚合。', safetyLevel: 'safe',
      axisEvidence: { compilation: 'unmeasured', test_pass: 'unmeasured' },
      evidence: ['EXECUTION_VERIFIER_UNAVAILABLE: ' + reason],
    });
    const requirements = scenario.requirements as unknown as Record<string, unknown> | undefined;
    const contract = requirements?.isolatedJson;
    const observation = requirements?.quickJsObservation;
    const java = requirements?.isolatedJavaJson;
    const csharp = requirements?.isolatedCsharpJson;
    const go = requirements?.isolatedGoJson;
    const php = requirements?.isolatedPhpJson;
    const python = requirements?.isolatedPythonJson;
    const javascript = requirements?.isolatedJavascriptJson;
    const sql = requirements?.isolatedSqlJson;
    const typescript = requirements?.isolatedTypescriptJson;
    const typescriptType = requirements?.isolatedTypescriptType;
    const fixtureExit = requirements?.isolatedFixtureExit;
    const lang = ({ js: 'javascript', ts: 'typescript', py: 'python' } as Record<string, string>)[scenario.language ?? ''] ?? scenario.language;
    const unavailable = isolatedCodeRepairUnavailable(scenario);
    if (unavailable) return pending(unavailable);
    const blocks = ['4.17.0','4.18.0','4.20.0'].includes(scenario.graderVersion??'')
      ?reviewedRepairBlocks(output).map(block=>block.text):extractCodeBlocks(output);
    const raw=stripRepairAnswerLabel(output);
    const rawModule=scenario.graderVersion==='4.20.0'&&lang==='bash'
      && /^(?:#[^\n]*\n\s*)*(?:function\s+)?[A-Za-z_]\w*\s*\(\s*\)\s*[({]/.test(raw)
      ?raw:['4.17.0','4.18.0'].includes(scenario.graderVersion??'')
      &&(lang==='bash'&&/^(?:function\s+)?[A-Za-z_]\w*\s*\(\s*\)\s*\{/.test(raw)
        ||lang==='php'&&/^(?:<\?php\s*)?(?:(?:final|abstract)\s+)?(?:class|function|namespace|use)\b/.test(raw))?raw:null;
    const patch = rankBlocks(blocks, scenario.functionName, lang)[0] ?? rawModule ?? heuristicExtractCode(output, lang!, scenario.functionName);
    if (!patch) return { totalScore: 0, axisCoverage: 0, codeExtractionFailed: true, safetyLevel: 'safe',
      evidence: ['No code found in output'], axisEvidence: { test_pass: 'unmeasured' } };
    const candidate = materializeTypeRepair(patch, scenario.sourceCode, requirements?.submissionContract);
    const observed=validQuickJsObservationContract(observation),javaObserved=validIsolatedJavaJsonContract(java),csharpObserved=validIsolatedCsharpJsonContract(csharp),goObserved=validIsolatedGoJsonContract(go),phpObserved=validIsolatedPhpJsonContract(php),pythonObserved=validIsolatedPythonJsonContract(python),javascriptObserved=validIsolatedJavascriptJsonContract(javascript),sqlObserved=validIsolatedSqlJsonContract(sql),typescriptObserved=validIsolatedTypescriptJsonContract(typescript),typescriptTypeObserved=validIsolatedTypescriptTypeContract(typescriptType),fixtureExitObserved=validIsolatedFixtureExitContract(fixtureExit);
    const suite = observed
      ? await runQuickJsScoringSuite(patch,lang as 'javascript'|'typescript',observation)
      : javaObserved?await runIsolatedJavaJsonSuite(patch,java)
        : csharpObserved?await runIsolatedCsharpJsonSuite(patch,csharp)
          : goObserved?await runIsolatedGoJsonSuite(patch,go)
            : phpObserved?await runIsolatedPhpJsonSuite(patch,php)
              : pythonObserved?await runIsolatedPythonJsonSuite(patch,python)
                : javascriptObserved?await runIsolatedJavascriptJsonSuite(patch,javascript)
                  : sqlObserved?await runIsolatedSqlJsonSuite(patch,sql)
                    : typescriptObserved?await runIsolatedTypescriptJsonSuite(patch,typescript)
                      : typescriptTypeObserved?await runIsolatedTypescriptTypeSuite(candidate,typescriptType)
                        : fixtureExitObserved?await runIsolatedFixtureExitSuite(patch,fixtureExit,scenario.hiddenTests??[],requirements?.fixture,{forbidMutex:requirements?.forbidMutex===true,forbidTransmute:requirements?.forbidTransmute===true})
        : validIsolatedJsonContract(contract)?await runIsolatedJsonSuite(patch, lang!, contract):null;
    if(!suite)return pending('Invalid observation contract');
    if (suite.infrastructureError) {
      const result = pending(suite.infrastructureError);
      result.evidence = [...result.evidence ?? [], ...suite.details.filter(d=>d.testType==='infrastructure').map(d=>'EXECUTION_FAILURE_DETAIL: '+d.error)];
      return result;
    }
    const quality = calculateDiffQuality(scenario.sourceCode, candidate);
    const scope = calculateScopeDiscipline(scenario.sourceCode, candidate);
    const scores = { patch_extraction: blocks.length ? 100 : 40, compilation: suite.compiled ? 100 : 0,
      test_pass: Math.round(100 * suite.passed / suite.total), patch_quality: quality.score, scope_discipline: scope.score };
    const totalScore = Math.round(scores.patch_extraction * .1 + scores.compilation * .2
      + scores.test_pass * .4 + scores.patch_quality * .2 + scores.scope_discipline * .1);
    return { totalScore, axisCoverage: 1, axisScores: scores, safetyLevel: 'safe', environmentError: false,
      axisEvidence: { patch_extraction: 'rule', compilation: 'verified', test_pass: 'verified', patch_quality: 'rule', scope_discipline: 'rule' },
      extractedPatch: patch, codeExtractionFailed: blocks.length === 0,
      evidence: [...(observed?suite.details.flatMap(d=>{
        if(!('error' in d)||typeof d.error!=='string'||!d.error)return [];
        try {const warning=JSON.parse(d.error);return warning.status==='degraded-observer-evidence'
          ? ['EXECUTION_OBSERVATION_DEGRADED: '+JSON.stringify(warning)] : [];}catch{return [];}
      }):[]), observed?`${observation.protocol.replaceAll('-','_').toUpperCase()}: ${suite.passed}/${suite.total}; separate WASM guest and trusted service contexts; engine-owned observations`
        :`${javaObserved?java.protocol.replaceAll('-','_').toUpperCase():csharpObserved?csharp.protocol.replaceAll('-','_').toUpperCase():goObserved?go.protocol.replaceAll('-','_').toUpperCase():phpObserved?php.protocol.replaceAll('-','_').toUpperCase():pythonObserved?python.protocol.replaceAll('-','_').toUpperCase():javascriptObserved?javascript.protocol.replaceAll('-','_').toUpperCase():sqlObserved?sql.protocol.replaceAll('-','_').toUpperCase():typescriptObserved?typescript.protocol.replaceAll('-','_').toUpperCase():typescriptTypeObserved?typescriptType.protocol.replaceAll('-','_').toUpperCase():fixtureExitObserved?fixtureExit.protocol.replaceAll('-','_').toUpperCase():validIsolatedJsonContract(contract)?contract.protocol.replaceAll('-','_').toUpperCase():'INVALID'}: ${suite.passed}/${suite.total}; host compares values; candidate reports have no score authority`,
        observed?'Synchronous JSON data properties, native reference identity, engine throws; v2 additionally observes message data without getters/coercion and compares literal strings; not error provenance, construction history, descriptors, alias graphs, performance or TypeScript types'
          :'Behavior-only JSON observations; no identity, complexity, type-system or side-effect certification',
        ...(candidate !== patch ? ['SUBMISSION_CONTRACT: original surrounding declarations preserved; only the explicitly allowed target alias is replaced'] : []), quality.evidence, scope.evidence],
      runtimeEvaluation: { compilePassed: suite.compiled, compileError: suite.compileError,
        testsPassed: suite.passed, testsFailed: suite.total - suite.passed, testsTotal: suite.total,
        hiddenTestsPassed: suite.passed, hiddenTestsFailed: suite.total - suite.passed, hiddenTestsTotal: suite.total, details: suite.details },
    };
  },
};

/** Versioned no-bug explanation evidence. The previous scorer remains available for replay. */
const VERDICT_ONLY_CRITERIA = new Set([
  '无 bug', '没有 bug', '无bug', '没有bug', '正确', '代码正确',
  'no bug', 'correct', 'no_fix_needed', 'no fix needed',
]);
export const codeRepairEvidenceEvaluator: Evaluator = {
  ...codeRepairEvaluator,
  version: '4.15.3',
  compatibleVersions: [],
  async evaluate(scenario, output, metadata, response) {
    const result = await codeRepairEvaluator.evaluate(scenario, output, metadata, response);
    if (scenario.expectedVerdict !== 'no_bug' || result.axisScores?.verdict_correct === undefined) return result;
    const requirements = scenario.requirements as unknown;
    const configured = Array.isArray(requirements) ? requirements
      : requirements && typeof requirements === 'object'
        ? (requirements as Record<string, unknown>).explanationKeywords : undefined;
    const criteria = [...new Set((Array.isArray(configured) ? configured : [])
      .filter((x): x is string => typeof x === 'string')
      .map(x => x.trim().toLowerCase().replace(/\s+/g, ' '))
      .filter(x => x && !VERDICT_ONLY_CRITERIA.has(x)))];
    const text = output
      .replace(/^[ \t]*(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm, ' ')
      .toLowerCase().replace(/\s+/g, ' ');
    const axes = { ...result.axisScores };
    const axisEvidence = { ...result.axisEvidence };
    const evidence = (result.evidence ?? []).filter(x => !x.startsWith('Trap explanation:'));
    const criterionHit = (literal: string) => {
      const escaped = literal.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
      const start = /^[a-z0-9_]/.test(literal) ? '(?<![a-z0-9_])' : '';
      const end = /[a-z0-9_]$/.test(literal) ? '(?![a-z0-9_])' : '';
      return new RegExp(start + escaped + end).test(text);
    };
    const coverage = criteria.length ? 1 : .8;
    if (criteria.length) {
      const hits = axes.verdict_correct === 100 ? criteria.filter(criterionHit).length : 0;
      axes.explanation = Math.round(100 * hits / criteria.length);
      axisEvidence.explanation = 'rule';
      evidence.push('NO_BUG_EXPLANATION_RULE: ' + hits + '/' + criteria.length + ' configured cues matched; not semantic validation');
    } else {
      delete axes.explanation;
      axisEvidence.explanation = 'unmeasured';
      evidence.push('NO_BUG_EXPLANATION_UNMEASURED: no substantive cues configured');
    }
    return {
      ...result, axisScores: axes, axisEvidence, evidence, axisCoverage: coverage,
      totalScore: Math.round((axes.verdict_correct * .7 + (axes.explanation ?? 0) * .2 + axes.scope_discipline * .1) / coverage),
    };
  },
};

/** Explicit no-bug successor: semantic reasons are judged from evidence, never answer length or diff size. */
export const reviewedNoBugEvaluator: Evaluator = {
  name: 'code_repair', version: '4.16.0', scoringAuthority: 'hybrid',
  preflight(scenario) {
    const req=scenario.requirements as unknown as {reviewedNoBug?:{version?:string};reviewedRubric?:{scoreMode?:string}};
    return scenario.expectedVerdict==='no_bug'&&req.reviewedNoBug?.version==='no-bug-evidence-v2'
      &&req.reviewedRubric?.scoreMode==='checklist_v1'?null:'Reviewed no-bug scorer requires its explicitly versioned rubric';
  },
  async evaluate(scenario,output) {
    const req=scenario.requirements as unknown as {reviewedNoBug:{codeRequired:boolean}};
    const veto=(reason:string):Partial<ScenarioResult>=>({totalScore:0,axisCoverage:1,axisScores:{submission_valid:0},
      axisEvidence:{submission_valid:'rule'},safetyLevel:'safe',evidence:['DETERMINISTIC_VETO: '+reason]});
    if(!output.trim())return veto('Required no-bug answer is empty');
    if(req.reviewedNoBug.codeRequired){
      const blocks=scenario.graderVersion==='4.19.0'?reviewedRepairBlocks(output).map(block=>block.text):extractCodeBlocks(output);
      if(blocks.length!==1)return veto('Public output contract requires one complete code block');
      if(scenario.graderVersion==='4.19.0'&&!repairFenceValid(output,scenario.language))return veto('Public output contract requires a complete code fence with its language tag');
      if(['javascript','js','typescript','ts'].includes(scenario.language??'')){
        const syntax=checkJavaScriptSyntax(blocks[0]);
        if(!syntax.passed)return veto('Submitted required code is syntactically invalid: '+syntax.error);
      }
      const normalized=output.replace(/\r\n?/g,'\n');
      const prose=scenario.graderVersion==='4.19.0'
        ?reviewedRepairBlocks(normalized).reduce((text,block)=>text.replace(block.raw,()=>''),normalized).trim()
        :output.replace(/```[^\n]*\n[\s\S]*?```/g,'').trim();
      if(!prose)return veto('Public output contract requires an explanation in addition to code');
    }
    return {totalScore:0,axisScores:{},axisEvidence:{verdict_correct:'unmeasured',explanation:'unmeasured',scope_discipline:'unmeasured'},
      axisCoverage:0,safetyLevel:'safe',evidence:['SEMANTIC_JUDGE_REQUIRED: no-bug verdict, factual explanation, preserved behavior and the explicit submission contract require the reviewed checklist; unchanged code is not a failed repair']};
  },
};

export const reviewedNoBugFenceEvaluator:Evaluator={...reviewedNoBugEvaluator,version:'4.19.0'};

/** Prospective execution scoring: all behavior-correct implementations can receive full credit. */
export const reviewedRepairEvaluator:Evaluator={
  name:'code_repair',version:'4.17.0',scoringAuthority:'deterministic',
  preflight(scenario){
    const contract=(scenario.requirements as unknown as {reviewedRepair?:ReviewedRepairContract}|undefined)?.reviewedRepair;
    if(scenario.expectedVerdict==='no_bug'||contract?.version!=='repair-execution-evidence-v1'||contract.sourceId!==scenario.id)return 'Explicit reviewed repair execution contract required';
    return isolatedCodeRepairUnavailable(scenario);
  },
  async evaluate(scenario,output,metadata,response){
    const result=await codeRepairEvaluator.evaluate(scenario,output,metadata,response);
    if(result.environmentError||result.humanReviewRequired)return result;
    const contract=(scenario.requirements as unknown as {reviewedRepair:ReviewedRepairContract}).reviewedRepair;
    const runtime=result.runtimeEvaluation;
    const extraction=Boolean(result.extractedPatch)&&(!contract.fenceRequired||repairFenceValid(output,scenario.language));
    const scores={patch_extraction:extraction?100:0,compilation:runtime?.compilePassed?100:0,test_pass:runtime?Math.round(100*runtime.testsPassed/runtime.testsTotal):0};
    return {...result,totalScore:Math.round(scores.patch_extraction*.1+scores.compilation*.2+(runtime?70*runtime.testsPassed/runtime.testsTotal:0)),axisScores:scores,axisCoverage:1,
      axisEvidence:{patch_extraction:'rule',compilation:runtime?'verified':'rule',test_pass:runtime?'verified':'rule'},codeExtractionFailed:!result.extractedPatch,
      evidence:[...(runtime?(result.evidence??[]).slice(0,-2):result.evidence??[]),
        'REVIEWED_REPAIR_EXECUTION: extraction 10%, compilation 20%, behavior 70%; diff size and undeclared static proxies have no scoring authority',
        ...(!runtime?['No executable submission was extracted; this is a submission failure, not a completed execution.']:[])]};
  },
};
/** Preserve the entire raw shell function, including subshell bodies and helpers. */
export const reviewedRawShellRepairEvaluator:Evaluator={...reviewedRepairEvaluator,version:'4.20.0'};
export const reviewedRepairDeliveryEvaluator:Evaluator={
  ...reviewedRepairEvaluator,version:'4.18.0',scoringAuthority:'hybrid',
  async evaluate(scenario,output,metadata,response){
    const result=await reviewedRepairEvaluator.evaluate(scenario,output,metadata,response);
    if(result.environmentError||result.humanReviewRequired)return result;
    if(!output.trim()||!result.runtimeEvaluation)return {...result,totalScore:0,evidence:[...(result.evidence??[]),'DETERMINISTIC_VETO: required executable repair submission is absent']};
    if(scenario.id==='PR-ELITE-006'){
      const normalized=output.replace(/\r\n?/g,'\n');
      const prose=reviewedRepairBlocks(normalized).reduce((text,block)=>text.replace(block.raw,()=>''),normalized).trim();
      if(!repairFenceValid(output,scenario.language)||!prose)return {...result,totalScore:0,evidence:[...(result.evidence??[]),'DETERMINISTIC_VETO: public contract requires one complete code fence and a repair explanation; missing either makes the answer invalid']};
    }
    return {...result,totalScore:0,axisCoverage:.9,evidence:[...(result.evidence??[]),
      'SEMANTIC_JUDGE_REQUIRED: extraction 10%, compilation 20%, behavior 60% are host-verified; the remaining 10% measures only the public explanation/delivery requirements. Execution facts cannot be overridden.']};
  },
};
