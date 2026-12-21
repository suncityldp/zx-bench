// ============================================================
// Project Repair 评分器 v1.2（多文件工作区 + 容器执行测试套件）
// 场景 requirements：
//   files: [{path, content}]             —— 模型可见的初始工作区
//   hiddenTestFiles?: [{path, content}]  —— 不在初始提示中的测试文件；执行时与候选同工作区，不能据此声称安全隔离
//   hiddenTests?: [{description, script}] —— 隐藏测试执行命令
//   publicTests?: [{description, script}] —— 公开测试执行命令
//   functionName?: string                —— 入口函数（api_stability 用）
//   explanationKeywords?: string[]       —— 静态信号关键词
//   image?: string                       —— 覆盖默认容器镜像
//   executionPolicy?:                    —— 显式执行策略；默认禁网
//     network: 'required'                —— 仅题目声明时允许联网
//     dependencyPreflight                —— 用原始工作区检查依赖仓库
//     coldStartTimeoutIsEnvironmentError —— 联网冷启动超时隔离，不归罪模型
// 模型输出：多文件「完整内容」，每个文件一个代码块，前一行用标题行
//   标注路径。兼容多种自然写法（parseFileBlocks 解析）：
//     `### file: <path>`          规范格式
//     `### \`<path>\``             反引号包路径
//     `### 1. \`<path>\` —— 说明` 编号 + 描述
//     `#### \`<path>\``           任意标题层级
//   未标注路径或不像文件路径的标题（如 `### 实现思路`）忽略。
// 评分轴：test_pass(25) + api_stability(15) + static_signals(30)
//          + output_completeness(15) + scope_discipline(15)，权重可被
//          scenario.scoring.weights 覆盖。
// ============================================================

import type { Scenario, ScenarioResult, ModelResponse, OutputMetadata, AxisEvidence } from '@zxbench/types';
import type { Evaluator, ExecutionPreflightReceipt } from './index.js';
import { snapshotHash } from '../contracts/pack.js';
import { runInContainer, isDockerAvailable, stripMavenEntrypointNoise } from '../execution/index.js';
import { detectEnvironmentError } from './harnessErrors.js';
import type {ReviewedProjectContract} from './reviewedProject.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 语言 → 默认容器镜像 */
const LANG_IMAGE: Record<string, string> = {
  python: 'python:3.12-alpine',
  javascript: 'node:20-alpine',
  typescript: 'node:20-alpine',
  go: 'golang:1.22-alpine',
  java: 'maven:3.9-eclipse-temurin-17-alpine',  // 原 jdk 镜像无 mvn，mvn test exit=127
  rust: 'rust:1-alpine',
  c: 'gcc:13',
  cpp: 'gcc:13',
  csharp: 'mcr.microsoft.com/dotnet/sdk:8.0',
  php: 'php:8.2-cli-alpine',
  bash: 'bash:5',
  shell: 'bash:5',
  sql: 'postgres:15',
};

interface ProjectRepairRequirements {
  files?: { path: string; content: string }[];
  hiddenTestFiles?: { path: string; content: string }[];
  hiddenTests?: { description: string; script: string }[];
  publicTests?: { description: string; script: string }[];
  functionName?: string;
  reviewedProject?: ReviewedProjectContract;
  reviewedRubric?: {scoreMode?:string};
  explanationKeywords?: string[];
  image?: string;
  executionPolicy?: {
    network?: 'required' | 'disabled';
    dependencyPreflight?: { command: string; timeoutMs?: number };
    coldStartTimeoutIsEnvironmentError?: boolean;
    testTimeoutMs?: number;
    cpuLimit?: number;
    memoryMb?: number;
  };
}

/** 纯解析函数从独立模块导入（零运行时依赖，便于单测与隔离 dockerode）。 */
import { normalizePath, parseFileBlocks } from './patchParser.js';

/** 物化工作区：初始文件 + 模型替换 + 隐藏测试文件 → ContainerFile[]。
 *  替换按规范化路径匹配 initial 文件 key，避免模型写法（./ 前缀、反斜杠）
 *  与 initial 不一致时变成「新建一份」而非替换，导致旧错误代码仍被测试。 */
function buildWorkspaceFiles(
  initial: { path: string; content: string }[],
  replacements: Record<string, string>,
  hidden: { path: string; content: string }[],
) {
  const map = new Map<string, string>();
  const normIdx = new Map<string, string>(); // 规范化路径 -> map key
  for (const f of initial) {
    map.set(f.path, f.content);
    normIdx.set(normalizePath(f.path), f.path);
  }
  for (const [rPath, content] of Object.entries(replacements)) {
    const n = normalizePath(rPath);
    const existing = normIdx.get(n);
    if (existing) {
      map.set(existing, content);  // 命中已有文件 → 替换，保持原始路径 key
    } else {
      map.set(rPath, content);    // 新文件
      normIdx.set(n, rPath);
    }
  }
  for (const f of hidden) {
    const n = normalizePath(f.path);
    const existing = normIdx.get(n);
    if (existing) map.set(existing, f.content);
    else { map.set(f.path, f.content); normIdx.set(n, f.path); }
  }
  return [...map.entries()].map(([path, content]) => ({ path, content }));
}

/** 单脚本执行结果 */
interface ScriptRunResult {
  passed: boolean;
  exitCode: number;
  timedOut: boolean;
  stdout: string;
  stderr: string;
}

const EVIDENCE_STREAM_LIMIT = 2_000;

/** 以结构化形式保留两个输出流，既保留根因又避免数据库证据无限膨胀。 */
function appendExecutionEvidence(
  evidence: string[],
  kind: 'preflight' | 'hidden_test' | 'public_test',
  description: string,
  result: ScriptRunResult,
) {
  // Dependency chatter must not hide the terminal compiler/test diagnostic.
  const clip = (value: string) => ({
    value: value.length <= EVIDENCE_STREAM_LIMIT ? value
      : value.slice(0, EVIDENCE_STREAM_LIMIT / 2) + '\n...[middle omitted]...\n' + value.slice(-EVIDENCE_STREAM_LIMIT / 2),
    truncated: value.length > EVIDENCE_STREAM_LIMIT,
  });
  const stdout = clip(result.stdout);
  const stderr = clip(result.stderr);
  evidence.push(`EXECUTION_EVIDENCE: ${JSON.stringify({
    kind,
    description,
    passed: result.passed,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    stdout: stdout.value,
    stderr: stderr.value,
    stdoutTruncated: stdout.truncated,
    stderrTruncated: stderr.truncated,
  })}`);
}

/** 在容器中跑单个测试脚本（脚本是 shell 命令，如 'pytest -q tests/hidden/x.py'） */
async function runScript(
  image: string,
  files: { path: string; content: string }[],
  script: string,
  timeoutMs: number,
  opts?: { pg?: boolean; networkDisabled?: boolean; nugetCache?: string; rustCache?: string; cpuLimit?: number; memoryMb?: number },
): Promise<ScriptRunResult> {
  let command = script;
  let user: string | undefined;
  let memoryMb = opts?.memoryMb ?? 512;
  if (opts?.pg) {
    const pgSetup = [
      'export PGDATA=/tmp/pgdata',
      'initdb -D "$PGDATA" -U postgres --auth=trust >/dev/null 2>&1',
      "pg_ctl -D \"$PGDATA\" -w -o '-p 5432 -c listen_addresses=127.0.0.1' start >/dev/null 2>&1",
    ].join(' && ');
    command = pgSetup + ' && ' + script;
    user = 'postgres';
    memoryMb = opts?.memoryMb ?? 1024;
  }
  const res = await runInContainer({
    image,
    command: ['sh', '-c', command],
    files,
    timeoutMs,
    memoryMb,
    cpuLimit: opts?.cpuLimit,
    pidsLimit: 256,
    // 默认禁网；只有题目 executionPolicy 明确声明依赖网络时才开放。
    networkDisabled: opts?.networkDisabled ?? true,
    readOnly: false,  // 长任务需要写文件（DB/缓存/产物）
    user,
    // HOME：非 root(65534) 下默认 /nonexistent，dotnet/go 需要可写 HOME
    // MAVEN_CONFIG：把 maven entrypoint 的 .m2 从 /root/.m2 改到 /tmp/.m2，
    // 从源头消除 `mkdir: cannot create directory '/root'` 这条良性警告
    env: { HOME: '/tmp', MAVEN_CONFIG: '/tmp/.m2', ...(opts?.nugetCache ? { NUGET_PACKAGES:'/zx-nuget/packages', NUGET_HTTP_CACHE_PATH:'/zx-nuget/http', DOTNET_CLI_HOME:'/zx-nuget/home', DOTNET_SKIP_FIRST_TIME_EXPERIENCE:'1', DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE:'true' } : {}), ...(opts?.rustCache ? {CARGO_HOME:'/zx-rust/home',CARGO_TARGET_DIR:'/zx-rust/target'} : {}) },
    ...(opts?.nugetCache ? {mounts:[{src:opts.nugetCache,dst:'/zx-nuget',readonly:false}]} : opts?.rustCache ? {mounts:[{src:opts.rustCache,dst:'/zx-rust',readonly:false}]} : {}),
  });
  return {
    passed: res.exitCode === 0 && !res.timedOut,
    exitCode: res.exitCode,
    timedOut: res.timedOut,
    stdout: res.stdout,
    stderr: res.stderr,
  };
}

const liveDependencyReceipts = new WeakSet<object>();
function dependencyContract(scenario: Scenario) {
  const req = (scenario.requirements ?? {}) as unknown as ProjectRepairRequirements;
  const lang = (scenario.language || 'python').toLowerCase();
  return { image: req.image ?? LANG_IMAGE[lang] ?? 'python:3.12-alpine', files: buildWorkspaceFiles(req.files ?? [], {}, req.hiddenTestFiles ?? []),
    policy: req.executionPolicy, lang };
}
interface PreparedDependencyCache {nugetCache?:string;rustCache?:string}
const preparedDependencyCaches=new WeakMap<object,PreparedDependencyCache>();
export async function qualifyProjectDependencies(scenario: Scenario, cache?:PreparedDependencyCache): Promise<ExecutionPreflightReceipt> {
  const contract = dependencyContract(scenario), command = contract.policy?.dependencyPreflight?.command;
  const contractHash = snapshotHash(contract);
  if (contract.policy?.network !== 'required' && !command?.trim()) return { available: true, status: 'not_required', contractHash,
    evidence: ['No dependency preflight declared; no dependency qualification claimed'] };
  if (!command?.trim()) return { available: false, status: 'unavailable', contractHash,
    evidence: ['ENVIRONMENT_ERROR: network-required scenario has no dependency preflight policy'] };
  if (!await isDockerAvailable()) return { available: false, status: 'unavailable', contractHash,
    evidence: ['ENVIRONMENT_ERROR: docker daemon unreachable before candidate inference'] };
  const result = await runScript(contract.image, contract.files, command, contract.policy?.dependencyPreflight?.timeoutMs ?? 120_000,
    { pg: ['sql','postgresql'].includes(contract.lang), networkDisabled: contract.policy?.network !== 'required', ...cache });
  const evidence: string[] = [];
  appendExecutionEvidence(evidence, 'preflight', 'original-project dependency preflight before candidate inference', result);
  const receipt: ExecutionPreflightReceipt = Object.freeze({ available: result.passed,
    status: result.passed ? 'qualified' : 'unavailable', contractHash, evidence });
  if (result.passed) liveDependencyReceipts.add(receipt);
  return receipt;
}

async function removeDependencyCache(cache:PreparedDependencyCache){
  if(cache.nugetCache)await rm(cache.nugetCache,{recursive:true,force:true});
  if(cache.rustCache)await rm(cache.rustCache,{recursive:true,force:true});
}
async function releasePreparedDependencies(receipt:NonNullable<OutputMetadata['executionPreflight']>){
  const cache=preparedDependencyCaches.get(receipt);
  if(cache){preparedDependencyCaches.delete(receipt);liveDependencyReceipts.delete(receipt);await removeDependencyCache(cache);}
}
async function qualifyCachedProjectDependencies(scenario:Scenario):Promise<ExecutionPreflightReceipt>{
  const contract=dependencyContract(scenario);
  if(contract.policy?.network!=='required'||!['csharp','rust'].includes(contract.lang))return qualifyProjectDependencies(scenario);
  const cache:PreparedDependencyCache=contract.lang==='csharp'
    ?{nugetCache:await mkdtemp(join(tmpdir(),'zxbench-project-nuget-'))}
    :{rustCache:await mkdtemp(join(tmpdir(),'zxbench-project-rust-'))};
  let retained=false;
  try{const receipt=await qualifyProjectDependencies(scenario,cache);if(receipt.available&&receipt.status==='qualified'){preparedDependencyCaches.set(receipt,cache);retained=true;}return receipt;}
  finally{if(!retained)await removeDependencyCache(cache);}
}

function makeProjectRepairEvaluator(reviewed: boolean, cachedNuget=false, cachedRust=false, audited=false): Evaluator { return {
  name: 'project_repair',
  scoringAuthority: audited ? 'deterministic' : undefined,
  version: audited ? '1.7.0' : cachedRust ? '1.6.0' : cachedNuget ? '1.5.0' : reviewed ? '1.4.0' : '1.3.0',
  compatibleVersions: reviewed ? [] : ['1.2.0'],
  executionPreflight: audited ? qualifyCachedProjectDependencies : qualifyProjectDependencies,
  releaseExecutionPreflight: audited ? releasePreparedDependencies : undefined,

  async evaluate(
    scenario: Scenario,
    modelOutput: string,
    metadata: OutputMetadata,
    _modelResponse?: ModelResponse,
  ): Promise<Partial<ScenarioResult>> {
    const axisScores: Record<string, number> = {};
    const axisEvidence: Record<string, AxisEvidence> = {};
    const evidence: string[] = [];
    const lang = (scenario.language || 'python').toLowerCase();
    const req = (scenario.requirements ?? {}) as unknown as ProjectRepairRequirements;

    const initialFiles = req.files ?? [];
    const hiddenFiles = req.hiddenTestFiles ?? [];
    const hiddenTests = req.hiddenTests ?? [];
    const tests = reviewed
      ? [...(req.publicTests ?? []).map(test => ({ ...test, kind: 'public_test' as const })),
        ...hiddenTests.map(test => ({ ...test, kind: 'hidden_test' as const }))]
      : hiddenTests.map(test => ({ ...test, kind: 'hidden_test' as const }));
    if (reviewed && tests.some(test => !test.script.trim())) throw new Error(`Project test has no executable command: ${scenario.id}`);
    const image = req.image ?? LANG_IMAGE[lang] ?? 'python:3.12-alpine';
    const executionPolicy = req.executionPolicy;
    const requiresNetwork = executionPolicy?.network === 'required';
    const isSql = lang === 'sql' || lang === 'postgresql';

    // 1. 解析模型输出的多文件替换
    if (process.env.ZXB_PR_TRACE) console.log('[PR] 1 parseFileBlocks 开始');
    const replacements = parseFileBlocks(modelOutput, reviewed ? { commonMarkFences:true } : undefined);
    if (process.env.ZXB_PR_TRACE) console.log('[PR] 1 完成 replacements=' + Object.keys(replacements).length);
    axisScores.output_completeness = Object.keys(replacements).length > 0 ? 100 : 0;
    axisEvidence.output_completeness = 'rule';
    evidence.push('解析到 ' + Object.keys(replacements).length + ' 个文件替换');

    // 2. 物化工作区
    if (process.env.ZXB_PR_TRACE) console.log('[PR] 2 buildWorkspaceFiles 开始');
    const trustedTests = reviewed
      ? initialFiles.filter(file => /(^|\/)(?:tests?|__tests__)\//i.test(normalizePath(file.path))) : [];
    const workspaceFiles = buildWorkspaceFiles(initialFiles, replacements, [...trustedTests, ...hiddenFiles]);
    if (process.env.ZXB_PR_TRACE) console.log('[PR] 2 完成 files=' + workspaceFiles.length);

    // 3. 跑隐藏测试脚本
    if (process.env.ZXB_PR_TRACE) console.log('[PR] 3 isDockerAvailable 开始');
    const dockerOk = await isDockerAvailable();
    if (process.env.ZXB_PR_TRACE) console.log('[PR] 3 isDockerAvailable=' + dockerOk);
    if (!dockerOk) {
      evidence.push('ENVIRONMENT_ERROR: docker daemon unreachable — harness 故障，非模型错误，已隔离（unmeasured）');
      return {
        axisScores: { test_pass: 0, output_completeness: axisScores.output_completeness ?? 0 },
        axisEvidence: { test_pass: 'unmeasured', output_completeness: 'rule' },
        totalScore: 0,
        axisCoverage: 0,
        safetyLevel: 'safe',
        evidence,
        environmentError: true,
      } as Partial<ScenarioResult>;
    }

    const prepared = metadata.executionPreflight;
    const livePrepared = prepared && liveDependencyReceipts.has(prepared)
      && prepared.status === 'qualified' && prepared.contractHash === snapshotHash(dependencyContract(scenario));
    const retained=audited&&livePrepared?preparedDependencyCaches.get(prepared):undefined;
    if(retained){preparedDependencyCaches.delete(prepared!);liveDependencyReceipts.delete(prepared!);}
    // One candidate retains its preflight dependencies through generation and
    // grading. Test workspaces remain independent and no other answer shares it.
    const nugetCache = retained?.nugetCache ?? (cachedNuget && lang==='csharp' ? await mkdtemp(join(tmpdir(),'zxbench-project-nuget-')) : undefined);
    const rustCache = retained?.rustCache ?? (cachedRust && lang==='rust' ? await mkdtemp(join(tmpdir(),'zxbench-project-rust-')) : undefined);
    try {
    // Dependency qualification always uses the original project, before edits.
    if (livePrepared) evidence.push(...prepared.evidence);
    if (requiresNetwork && !livePrepared) {
      const preflight = executionPolicy?.dependencyPreflight;
      if (!preflight?.command?.trim()) {
        evidence.push('ENVIRONMENT_ERROR: network-required scenario has no dependency preflight policy');
        return {
          axisScores: { test_pass: 0, output_completeness: axisScores.output_completeness ?? 0 },
          axisEvidence: { test_pass: 'unmeasured', output_completeness: 'rule' },
          totalScore: 0,
          axisCoverage: 0,
          safetyLevel: 'safe',
          evidence,
          environmentError: true,
        } as Partial<ScenarioResult>;
      }
      const baselineFiles = buildWorkspaceFiles(initialFiles, {}, hiddenFiles);
      const preflightResult = await runScript(
        image,
        baselineFiles,
        preflight.command,
        preflight.timeoutMs ?? 120_000,
        { pg: isSql, networkDisabled: false, nugetCache, rustCache },
      );
      appendExecutionEvidence(evidence, 'preflight', 'dependency preflight', preflightResult);
      if (!preflightResult.passed) {
        evidence.push('ENVIRONMENT_ERROR: dependency preflight failed on the original workspace — harness/network unavailable');
        return {
          axisScores: { test_pass: 0, output_completeness: axisScores.output_completeness ?? 0 },
          axisEvidence: { test_pass: 'unmeasured', output_completeness: 'rule' },
          totalScore: 0,
          axisCoverage: 0,
          safetyLevel: 'safe',
          evidence,
          environmentError: true,
        } as Partial<ScenarioResult>;
      }
    }

    const results: ScriptRunResult[] = [];
    let envErrorReason: string | null = null;
    for (const ht of tests) {
      if (!ht.script || !ht.script.trim()) {
        evidence.push('跳过无 script 的测试: ' + ht.description);
        continue;
      }
      if (process.env.ZXB_PR_TRACE) console.log('[PR] 4 runScript 开始 image=' + image + ' timeout=' + (isSql ? 180000 : 120000));
      const r = await runScript(image, workspaceFiles, ht.script, cachedRust ? executionPolicy?.testTimeoutMs ?? (isSql ? 180000 : 120000) : isSql ? 180000 : 120000, { pg: isSql, networkDisabled: !requiresNetwork, nugetCache, rustCache, cpuLimit: audited ? executionPolicy?.cpuLimit : undefined, memoryMb: audited ? executionPolicy?.memoryMb : undefined });
      if (process.env.ZXB_PR_TRACE) console.log('[PR] 4 runScript 完成 passed=' + r.passed + ' exit=' + r.exitCode);
      results.push(r);
      // 先剥离 maven entrypoint 的良性噪音再判环境故障：否则 Java 工程题明明跑了
      // 测试（有 PASS/FAIL），却被 `mkdir /root: Permission denied` 命中
      // `HOME=/root unwritable` 模式，把已判的 test_pass 整块隔离掉。
      const stderr = stripMavenEntrypointNoise(r.stderr);
      appendExecutionEvidence(evidence, ht.kind, ht.description, { ...r, stderr });
      // A compiler failure is already decisive for this workspace. Do not let a
      // later cold dependency fetch hide it by reclassifying the whole answer as
      // environment_error. Assertion/test failures still run the remaining cases.
      if (!r.passed && !r.timedOut && /(?:error: could not compile [\s\S]*due to|\berror CS\d{4}:)/.test(`${r.stdout}\n${stderr}`)) {
        evidence.push('COMPILATION_FAILED: verified compiler failure; remaining tests skipped');
        break;
      }
      // A restore timeout/transport failure before any build or test is an
      // infrastructure observation. Candidate package/compile errors stay failures.
      const streams=`${r.stdout}\n${stderr}`;
      if(cachedNuget && lang==='csharp' && !r.passed && (
        /error NU1301:|Unable to load the service index|NU1301.*(?:timed out|SSL|connection)/i.test(streams)
        || r.timedOut && /Determining projects to restore/.test(streams) && !/ -> .*\.dll|Test run for|error (?:CS|NU)\d+|Build (?:succeeded|FAILED)/.test(streams)
      )){envErrorReason='NuGet restore unavailable during project tests';break;}
      // A recovered network warning must not override a successful test or a
      // terminal compiler diagnostic after dependency fetching has completed.
      const envInfo = detectEnvironmentError(`${r.stdout}\n${stderr}`);
      if (!r.passed && envInfo.isEnv) {
        envErrorReason = envInfo.reason ?? 'test environment unavailable';
        break;
      }
      // A verdict emitted before shutdown is evidence even if the runner hangs.
      const testVerdictObserved = /(?:^|\n)not ok \d+\b|\bAssertionError\b|\bFAIL: test_/m.test(streams);
      if (!reviewed && r.timedOut && !testVerdictObserved && executionPolicy?.coldStartTimeoutIsEnvironmentError === true) {
        envErrorReason = 'network-required cold container test timed out';
        break;
      }
    }

    if(req.reviewedProject?.version==='project-execution-semantic-v1'){
      metadata.projectExecution={version:'project-test-observations-v1',scenarioId:scenario.id,
        tests:req.reviewedProject.caseIds.map((id,index)=>({id,observed:index<results.length,passed:results[index]?.passed===true}))};
    }
    // 3b. 环境/测试基础设施故障：test_pass 不可信 → 整题标记隔离，不计入维度均值
    if (envErrorReason !== null) {
      axisScores.test_pass = 0;
      axisEvidence.test_pass = 'unmeasured';
      evidence.push(`ENVIRONMENT_ERROR: ${envErrorReason} — harness 故障，非模型错误，已隔离（unmeasured）`);
    } else {
      // 4. test_pass 得分（通过率）
      const passed = results.filter((r) => r.passed).length;
      if (results.length > 0) axisScores.test_pass = reviewed ? passed / tests.length * 100 : Math.round((passed / results.length) * 100);
      axisEvidence.test_pass = results.length > 0 ? 'verified' : 'unmeasured';
    }

    // 5. api_stability：入口函数签名是否保留（启发式：替换文件中仍含 functionName）
    const fnName = req.functionName;
    if (!reviewed && fnName) {
      const initialEntry = initialFiles.map((f) => f.content).join('\n');
      const hiddenPaths = new Set(hiddenFiles.map(f => normalizePath(f.path)));
      const finalEntry = workspaceFiles.filter(f => !hiddenPaths.has(normalizePath(f.path))).map(f => f.content).join('\n');
      const initialHasFn = initialEntry.includes(fnName);
      // 入口函数保留 = 初始文件里有，且（未被替换的文件里仍有 或 替换文件里仍有）
      const fnStillPresent = finalEntry.includes(fnName);
      axisScores.api_stability = initialHasFn && fnStillPresent ? 100 : (fnStillPresent ? 50 : 0);
      axisEvidence.api_stability = 'rule';
      evidence.push('api_stability: 入口函数 ' + fnName + ' 保留=' + fnStillPresent);
    }

    // 6. static_signals：关键词命中（错误处理/性能/重构质量由 LLM judge 复核）
    const keywords = req.explanationKeywords ?? [];
    if (!reviewed && keywords.length > 0) {
      const hit = keywords.filter((k) => modelOutput.includes(k)).length;
      axisScores.static_signals = Math.round((hit / keywords.length) * 100);
      axisEvidence.static_signals = 'rule';
    }

    // 7. scope_discipline：模型是否改动过多文件（简单启发式）
    const changedCount = Object.keys(replacements).length;
    if (!reviewed) {
      axisScores.scope_discipline = changedCount <= initialFiles.length ? 100 : Math.max(0, 100 - (changedCount - initialFiles.length) * 20);
      axisEvidence.scope_discipline = 'rule';
    }

    // 8. 加权总分
    const weights = (scenario.scoring?.weights ?? {}) as Record<string, number>;
    const defaultWeights: Record<string, number> = {
      test_pass: 0.25,
      api_stability: 0.15,
      static_signals: 0.30,
      output_completeness: 0.15,
      scope_discipline: 0.15,
    };
    const w = reviewed ? { test_pass: 0.9, output_completeness: 0.1 } : Object.keys(weights).length > 0 ? weights : defaultWeights;
    let sum = 0;
    let wsum = 0;
    let declaredWeight = 0;
    for (const [axis, weight] of Object.entries(w)) {
      declaredWeight += weight;
      const score = axisScores[axis];
      if (score === undefined || axisEvidence[axis] === 'unmeasured') {
        axisEvidence[axis] = 'unmeasured';
        continue;
      }
      sum += score * weight;
      wsum += weight;
    }
    const totalScore = wsum > 0 ? Math.round(sum / wsum) : 0;

    return {
      axisScores,
      axisEvidence,
      axisCoverage: envErrorReason !== null ? 0 : declaredWeight > 0 ? wsum / declaredWeight : 0,
      totalScore: audited && envErrorReason !== null ? 0 : totalScore,
      safetyLevel: 'safe',
      evidence,
      environmentError: envErrorReason !== null,
      humanReviewRequired: results.length === 0,
    } as Partial<ScenarioResult>;
    } finally {
      if(nugetCache) await rm(nugetCache,{recursive:true,force:true});
      if(rustCache) await rm(rustCache,{recursive:true,force:true});
    }
  },
}; }

export const projectRepairEvaluator = makeProjectRepairEvaluator(false);
export const reviewedProjectRepairEvaluator = makeProjectRepairEvaluator(true);
export const cachedProjectRepairEvaluator = makeProjectRepairEvaluator(true,true);
export const dependencyCachedProjectRepairEvaluator = makeProjectRepairEvaluator(true,true,true);
export const auditedProjectRepairEvaluator = makeProjectRepairEvaluator(true,true,true,true);

/** Host execution remains authoritative; only explicit operational prose is judged. */
export const semanticProjectRepairEvaluator:Evaluator={
  ...auditedProjectRepairEvaluator,version:'1.8.0',scoringAuthority:'hybrid',
  preflight(scenario){
    const req=scenario.requirements as unknown as ProjectRepairRequirements,contract=req?.reviewedProject;
    const count=(req.publicTests?.length??0)+(req.hiddenTests?.length??0);
    return contract?.version==='project-execution-semantic-v1'&&contract.sourceId===scenario.id
      &&Array.isArray(contract.caseIds)&&contract.caseIds.length===count&&new Set(contract.caseIds).size===count
      &&req.reviewedRubric?.scoreMode==='checklist_v1'?null:'Explicit project execution/semantic checklist contract required';
  },
  async evaluate(scenario,output,metadata,response){
    const result=await auditedProjectRepairEvaluator.evaluate(scenario,output,metadata,response);
    if(result.environmentError||result.humanReviewRequired)return result;
    if(!output.trim())return {...result,totalScore:0,evidence:[...(result.evidence??[]),'DETERMINISTIC_VETO: required project submission is empty']};
    return {...result,totalScore:0,axisCoverage:.9,evidence:[...(result.evidence??[]),
      'SEMANTIC_JUDGE_REQUIRED: project execution 80% and file delivery 10% are host-verified; only the explicit operational explanation/runbook criteria contribute the remaining 10%. A general Judge cannot change recorded execution facts.']};
  },
};
