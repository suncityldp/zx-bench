import { inspectContainerState } from './inspectContainerState.js';
// ============================================================
// 容器执行后端（Phase 2）：用 Docker 隔离执行不可信代码。
// 替代 host fork + new AsyncFunction（安全缺陷：候选代码可提前
// process.exit 伪造通过、可访问 host Node globals）。
// 默认安全基线：non-root、只读工作区挂载、临时容器可写根目录、无网络、
// drop capabilities、no-new-privileges、CPU/内存/PID 限制。
// ============================================================

import { execAsync } from './execAsync.js';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, chmodSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { rm as rmAsync } from 'node:fs/promises';
import { join, dirname, resolve, relative, isAbsolute, win32 } from 'node:path';
import { tmpdir } from 'node:os';
import { createDockerReadiness } from './dockerReadiness.js';
import { containerProxyEnv } from './containerProxy.js';
import { randomUUID } from 'node:crypto';

/**
 * 异步清理工作区目录（带重试与超时放弃）。
 *
 * ⚠️ 根因修复（2026-08-30 诊断 run 插桩实锤）：原先在 finally 里同步 rmSync
 * 删除 docker 刚 bind-mount 过的临时目录。容器 --rm 退出瞬间，Docker daemon /
 * WSL2 还残留文件句柄时，rmSync 会在内核调用里永久卡住（不抛异常，catch 拦不住），
 * 把 Node 主线程同步钉死 —— 整个 server 静默冻结、HTTP 全无响应。
 * 这解释了 v3 全部四次冻结：只在 PR 评估（每题多个容器）时发生，与 n_ctx、
 * parallelism、单/双 run 均无关；P4 当时跑通只是竞态没撞上。
 * 因此：绝不在主线程同步等待这类目录删除，改异步 + 重试 + 到点放弃。
 */
let sweepWarned = 0;

/**
 * 删除前放权。容器内以 UID 65534 写入的子目录属主是 nobody，
 * 宿主用户没有写权限 → 删不掉，/tmp 里 zxbench-run-* 会越堆越多。
 */
async function relaxDirPerms(hostDir: string): Promise<void> {
  if (process.platform === 'win32') return;   // Windows 无 chmod，Node rm 自行处理
  await execAsync('chmod', ['-R', 'u+rwX', hostDir], { timeout: 30000, stdio: 'ignore' });
}

async function cleanupHostDir(hostDir: string): Promise<void> {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await relaxDirPerms(hostDir);
      await rmAsync(hostDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, attempt * 1000));
    }
  }
  // 重试仍失败：留下让启动清扫处理，绝不死等。
  if (sweepWarned < 20) {
    sweepWarned++;
    console.warn(`[CT] cleanup abandoned (will be swept on startup): ${hostDir}`);
  }
}

/** 启动时清扫遗留的 zxbench-run-* 临时目录（异步、不阻塞）。 */
export function sweepStaleRunDirs(): void {
  void (async () => {
    try {
      const { readdir } = await import('node:fs/promises');
      const tmp = tmpdir();
      const entries = await readdir(tmp);
      let n = 0;
      for (const e of entries) {
        if (e.startsWith('zxbench-run-')) {
          await cleanupHostDir(join(tmp, e));
          n++;
        }
      }
      if (n > 0) console.log(`[CT] startup sweep: cleaned ${n} stale run dirs`);
    } catch { /* ignore */ }
  })();
}

export interface ContainerFile {
  /** 相对工作区的路径，如 main.js */
  path: string;
  content: string;
}

/** Validate on both Windows and POSIX before writing any supplied file. */
export function containerFilePath(root: string, path: string): string {
  const normalized = path.replaceAll('\\', '/');
  if (!normalized || normalized.includes('\0') || normalized.includes(':') || isAbsolute(normalized)
      || win32.isAbsolute(path) || normalized.split('/').some(part => part === '..'
        || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) || (part !== '.' && /[. ]$/.test(part)))) {
    throw new Error('Invalid container workspace path');
  }
  const target = resolve(root, normalized);
  const rel = relative(root, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Container file escapes workspace');
  return target;
}

export interface ContainerRunOptions {
  /** Hardened candidate-only execution; no writable image layer. */
  readOnlyRoot?: boolean;
  /** Do not build/pull images implicitly for the trusted-observation path. */
  localImageOnly?: boolean;
  maxOutputBytes?: number;
  /** Writable /tmp capacity for read-only-root toolchains; bounded to 16..512 MiB. */
  tmpfsSizeMb?: number;
  /** Permit generated native binaries in /tmp; only for compiled-language sandboxes. */
  tmpfsExec?: boolean;
  image: string;
  command: string[];
  files?: ContainerFile[];
  workdir?: string;
  timeoutMs?: number;
  memoryMb?: number;
  cpuLimit?: number;
  pidsLimit?: number;
  networkDisabled?: boolean;
  readOnly?: boolean;
  runAsNonRoot?: boolean;
  /** 覆盖 --user（如 'postgres'），优先级高于 runAsNonRoot */
  user?: string;
  /** TSan 需要关闭 ASLR（setarch -R），需 seccomp=unconfined 允许 personality() */
  seccompUnconfined?: boolean;
  /** 容器内环境变量（如 GOCACHE/GOPATH 指向可写 tmpfs） */
  env?: Record<string, string>;
  /** 额外 bind mount（host 路径 → 容器路径），用于挂载依赖 jar 等 */
  mounts?: { src: string; dst: string; readonly?: boolean }[];
}

export interface ContainerRunResult {
  containerName?: string;
  /** Requested policy reference, distinct from Docker's immutable local content ID. */
  requestedImage?: string;
  /** Local image content ID actually supplied to docker run. */
  imageId?: string;
  /** Daemon-owned container Image observation, when state inspection completed. */
  observedImageId?: string;
  /** Trusted control-plane observation, never derived from candidate stdout/stderr. */
  infrastructureError?: string;
  inspectQueryFailure?: boolean;
  executionError?: boolean;
  inspectDiagnostics?: Omit<Awaited<ReturnType<typeof inspectContainerState>>, 'result' | 'stateError' | 'observedImageId'>;
  infrastructureEvidence?: { stage: 'inspect'; runStatus: number | null; inspectStatus: number | null; reason: 'not-started' | 'invalid-state' | 'image-identity-mismatch'; dockerError: DockerErrorCategory; untrustedRunDiagnostic: DockerErrorCategory };
  outputLimitExceeded?: boolean;
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  durationMs: number;
}

/** 语言 → 执行镜像 */
export const CONTAINER_IMAGES: Record<string, string> = {
  javascript: 'node:20-alpine',
  typescript: 'node:20-alpine',
  python: 'python:3.12-alpine',
  // 官方 bash 镜像没有 5-alpine 这个 tag（alpine 系列是 5.2-alpine3.22 这类），
  // 引用它必然 pull 失败 → 被 detectEnvironmentError 误判成环境故障。
  bash: 'bash:5',
};

/**
 * 本地自建镜像清单。
 *
 * README 承诺这些私有镜像「首次由场景脚本自建」，但代码里根本没有自建逻辑，
 * 而它们又不在任何公共 registry 上 —— docker run 时拉取失败输出
 * `Error response from daemon: pull access denied`，被 detectEnvironmentError
 * 命中 /error response from daemon/i → 整题误判 environment_error 并隔离不计分。
 * 因此这里补上契约：pull 之前先尝试本地 build。
 *
 * 构建一律 --network host：本机 ip_forward=0 时容器 bridge 网络没有外网，
 * 构建期的 apt / rustup 下载会全部超时。
 */
const LOCAL_BUILD_IMAGES: Record<string, string> = {
  // The official Bash image installs /usr/local/bin/bash; repair projects also
  // submit the conventional /bin/bash shebang. Supply both in an offline layer.
  'zxbench/bash:5-compatible': [
    'FROM bash:5',
    'RUN test -x /usr/local/bin/bash && ln -sf /usr/local/bin/bash /bin/bash',
  ].join('\n'),
  'zxbench/java-spring:3.2.5': [
    // Spring 工程题在禁网容器内用 Maven offline 模式运行。基础 Maven 镜像
    // 没有 Spring Boot/JPA/H2/Surefire 依赖，必须在构建期填充固定仓库目录。
    // BuildKit cache 让超时或网络中断后的重试接着下载，而不是从零开始。
    '# syntax=docker/dockerfile:1',
    'FROM maven:3.9-eclipse-temurin-17-alpine',
    // 评测容器以 UID 65534 运行，避免 Maven entrypoint 尝试写只属于 root 的 ~/.m2。
    'ENV MAVEN_CONFIG=/tmp/.m2',
    'COPY pom.xml /tmp/zxbench-java-bootstrap/pom.xml',
    'COPY src /tmp/zxbench-java-bootstrap/src',
    'RUN --mount=type=cache,id=zxbench-java-spring-maven,target=/root/.m2/repository \\',
    // 执行与题目相同的 test 生命周期即可精确预热依赖；dependency:go-offline 会额外
    // 拉取大量与测试无关的旧版 reporting 依赖，显著拖慢首次构建。
    '    success=0; \\',
    '    for attempt in 1 2 3 4 5; do \\',
    '      if mvn -q -U -f /tmp/zxbench-java-bootstrap/pom.xml test; then success=1; break; fi; \\',
    // Maven Central/代理偶发 TLS handshake 中断时，从 BuildKit 缓存续传。
    '      sleep 5; \\',
    '    done; \\',
    '    [ "$success" = 1 ] \\',
    ' && mkdir -p /usr/share/maven/repository \\',
    ' && cp -a /root/.m2/repository/. /usr/share/maven/repository/ \\',
    ' && mvn -q -o -f /tmp/zxbench-java-bootstrap/pom.xml \\',
    '      -Dmaven.repo.local=/usr/share/maven/repository test \\',
    ' && rm -rf /tmp/zxbench-java-bootstrap \\',
    ' && chmod -R a+rX /usr/share/maven/repository',
  ].join('\n'),

  'zxbench/go:1.21-gcc': [
    // Go 容器执行需要 gcc（-race 走 cgo）
    'FROM golang:1.21',
    'RUN apt-get update \\',
    ' && apt-get install -y --no-install-recommends gcc libc6-dev \\',
    ' && rm -rf /var/lib/apt/lists/*',
  ].join('\n'),

  'zxbench/cpp:gcc13-valgrind': [
    // C/C++ 内存检查需要 valgrind
    'FROM gcc:13',
    'RUN apt-get update \\',
    ' && apt-get install -y --no-install-recommends valgrind \\',
    ' && rm -rf /var/lib/apt/lists/*',
  ].join('\n'),

  'zxbench/rust:nightly-miri': [
    // Miri（Rust UB 检测）。RUSTUP_HOME 移到 /opt 并放开读权限：
    // 运行时以 UID 65534 且 --network none 执行，默认 /usr/local/rustup 不可写/不可读。
    // MIRI_SYSROOT 预构建好，运行时免去 miri setup（离线环境无法联网重建）。
    'FROM rust:1',
    'ENV MIRI_SYSROOT=/opt/miri-sysroot',
    'RUN rustup toolchain install nightly --component miri --component rust-src',
    'RUN cargo +nightly miri setup',
    'RUN chmod -R a+rX /usr/local/rustup /usr/local/cargo /opt/miri-sysroot',
  ].join('\n'),
};

// 历史题包 CP-L4-JV-001 曾把同一镜像写成无命名空间的
// `zxbench-java-spring:3.2.5`。两种引用必须都能自建；否则 Docker 会把
// 这个私有镜像误当作远程仓库镜像拉取，进而把题目错误标成环境故障。
LOCAL_BUILD_IMAGES['zxbench-java-spring:3.2.5'] = LOCAL_BUILD_IMAGES['zxbench/java-spring:3.2.5'];

/** 本地镜像构建所需的受信任上下文文件。 */
const LOCAL_BUILD_CONTEXT_FILES: Record<string, Record<string, string>> = {
  'zxbench/java-spring:3.2.5': {
    'pom.xml': [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<project xmlns="http://maven.apache.org/POM/4.0.0"',
      '         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
      '         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">',
      '  <modelVersion>4.0.0</modelVersion>',
      '  <parent>',
      '    <groupId>org.springframework.boot</groupId>',
      '    <artifactId>spring-boot-starter-parent</artifactId>',
      '    <version>3.2.5</version>',
      '    <relativePath/>',
      '  </parent>',
      '  <groupId>com.shop</groupId>',
      '  <artifactId>zxbench-java-bootstrap</artifactId>',
      '  <version>1.0.0</version>',
      '  <properties><java.version>17</java.version></properties>',
      '  <dependencies>',
      '    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>',
      '    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-data-jpa</artifactId></dependency>',
      '    <dependency><groupId>com.h2database</groupId><artifactId>h2</artifactId><scope>test</scope></dependency>',
      '    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-test</artifactId><scope>test</scope></dependency>',
      '  </dependencies>',
      '</project>',
    ].join('\n'),
    'src/test/java/com/shop/ZxbenchBootstrapTest.java': [
      'package com.shop;',
      'import org.junit.jupiter.api.Test;',
      'import static org.junit.jupiter.api.Assertions.assertTrue;',
      'class ZxbenchBootstrapTest {',
      '  @Test void junitPlatformIsAvailableOffline() { assertTrue(true); }',
      '}',
    ].join('\n'),
  },
};

LOCAL_BUILD_CONTEXT_FILES['zxbench-java-spring:3.2.5'] = LOCAL_BUILD_CONTEXT_FILES['zxbench/java-spring:3.2.5'];

/**
 * Recovery aliases for locally-built images whose historical content digest is
 * referenced by frozen benchmark packs but was never published to a registry.
 * Keep this list exact: public digest-pinned images must still be pulled and
 * verified by Docker under their original reference.
 */
const LOCAL_IMAGE_RECOVERY_ALIASES: Record<string, string> = {
  'zxbench/go@sha256:bbe499b0985c0481a47548381d03e2a46ded78e13411b8e5865b0efbdb391e03': 'zxbench/go:1.21-gcc',
};

/**
 * Windows 上 Docker Desktop 的默认安装位置。
 * 可用 ZXB_DOCKER_DESKTOP_PATH 覆盖，便于非默认安装目录或企业软件分发。
 */
export function dockerDesktopPathCandidates(
  platform = process.platform,
  configuredPath = process.env.ZXB_DOCKER_DESKTOP_PATH,
): string[] {
  if (platform !== 'win32') return [];
  return [
    configuredPath,
    'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe',
    'C:\\Program Files (x86)\\Docker\\Docker\\Docker Desktop.exe',
  ].filter((p): p is string => Boolean(p && p.trim()));
}

export function shouldAutoStartDockerDesktop(
  platform = process.platform,
  disabled = process.env.ZXB_AUTO_START_DOCKER === '0',
): boolean {
  return platform === 'win32' && !disabled;
}

const DOCKER_STARTUP_TIMEOUT_MS = Math.max(
  10_000,
  Number.parseInt(process.env.ZXB_DOCKER_START_TIMEOUT_MS || '120000', 10) || 120_000,
);
const DOCKER_STARTUP_POLL_MS = 2_000;

let dockerStartupPromise: Promise<boolean> | null = null;

async function probeDockerDaemon(timeout = 8_000): Promise<boolean> {
  const res = await execAsync('docker', ['version', '--format', '{{.Server.Version}}'], { timeout });
  return res.status === 0;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 仅在 Windows 且 daemon 不可达时启动 Docker Desktop；同一时刻多个评测 worker 共用一次启动/等待。
 * 不在 macOS/Linux 上猜测桌面应用路径，也可设 ZXB_AUTO_START_DOCKER=0 关闭此行为。
 */
async function startDockerDesktopIfNeeded(): Promise<boolean> {
  if (!shouldAutoStartDockerDesktop()) return false;
  if (dockerStartupPromise) return dockerStartupPromise;

  dockerStartupPromise = (async () => {
    const executable = dockerDesktopPathCandidates().find((candidate) => existsSync(candidate));
    if (!executable) {
      console.warn('[CT] Docker daemon unavailable and Docker Desktop executable was not found');
      return false;
    }

    let launchError: Error | undefined;
    try {
      const child = spawn(executable, [], { detached: true, stdio: 'ignore', windowsHide: true });
      child.once('error', (err) => { launchError = err; console.warn(`[CT] Docker Desktop launch failed: ${err.message}`); });
      child.unref();
      console.log('[CT] Docker daemon unavailable; starting Docker Desktop and waiting for readiness');
    } catch (err) {
      console.warn(`[CT] Docker Desktop launch failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }

    const deadline = Date.now() + DOCKER_STARTUP_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await wait(DOCKER_STARTUP_POLL_MS);
      if (launchError) return false;
      if (await probeDockerDaemon(Math.min(8_000, DOCKER_STARTUP_POLL_MS + 1_000))) {
        console.log('[CT] Docker daemon is ready');
        return true;
      }
    }
    console.warn(`[CT] Docker Desktop did not become ready within ${Math.round(DOCKER_STARTUP_TIMEOUT_MS / 1000)}s`);
    return false;
  })();

  try {
    return await dockerStartupPromise;
  } finally {
    dockerStartupPromise = null;
  }
}

export const isDockerAvailable = createDockerReadiness({
  probe: probeDockerDaemon,
  start: startDockerDesktopIfNeeded,
});

/** 获取镜像 digest（审计链用；未拉取返回 undefined） */
export async function getImageDigest(image: string): Promise<string | undefined> {
  const res = await execAsync('docker', ['inspect', '--format', '{{index .RepoDigests 0}}', image], { timeout: 15000 });
  const out = (res.stdout || '').trim();
  return res.status === 0 && out.length > 0 ? out : undefined;
}

/** 本次进程内已尝试过自建的镜像（失败不重复烧时间，每题一次构建会拖垮评测） */
const localBuildAttempted = new Set<string>();

/**
 * Java/Spring 首次构建需要从 Maven Central 预热完整的离线仓库；在较慢网络下
 * 15 分钟不足。只放宽这个镜像，避免其他镜像构建异常时长时间占用评测槽位。
 */
const LOCAL_BUILD_TIMEOUT_MS: Record<string, number> = {
  'zxbench/java-spring:3.2.5': 1_800_000,
  'zxbench-java-spring:3.2.5': 1_800_000,
};

/** 用内置 Dockerfile 本地构建镜像 */
async function buildLocalImage(image: string, dockerfile: string): Promise<boolean> {
  const ctx = mkdtempSync(join(tmpdir(), 'zxbench-img-'));
  try {
    writeFileSync(join(ctx, 'Dockerfile'), dockerfile, 'utf8');
    for (const [path, content] of Object.entries(LOCAL_BUILD_CONTEXT_FILES[image] ?? {})) {
      const full = containerFilePath(ctx, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = await execAsync(
      'docker',
      ['build', '--network', 'host', '-t', image, '.'],
      { timeout: LOCAL_BUILD_TIMEOUT_MS[image] ?? 900_000, cwd: ctx, stdio: 'ignore' },
    );
    const ok = res.status === 0;
    console.log(ok ? `[CT] 本地自建镜像完成: ${image}` : `[CT] 本地自建镜像失败: ${image}`);
    return ok;
  } catch (err) {
    console.warn(`[CT] 本地自建镜像异常: ${image} — ${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    void cleanupHostDir(ctx).catch(() => { /* 启动清扫兜底 */ });
  }
}

/** 确保镜像就绪：本地缓存 → 内置自建 → docker pull */
export function resolveContainerImage(image: string): string {
  return Object.prototype.hasOwnProperty.call(LOCAL_IMAGE_RECOVERY_ALIASES, image)
    ? LOCAL_IMAGE_RECOVERY_ALIASES[image] : image;
}

// Fixed vocabulary: retain useful daemon diagnostics without credentials, paths,
// container names or arbitrary candidate-controlled text.
type DockerErrorCategory = 'mount-error' | 'access-denied' | 'container-missing' | 'daemon-connection' | 'other-docker-error' | 'no-docker-error';

function diagnosticStatus(status: unknown): number | null {
  return typeof status === 'number' && Number.isSafeInteger(status) ? status : null;
}

export function dockerErrorCategory(text: string): DockerErrorCategory {
  if (/mount|bind source/i.test(text)) return 'mount-error';
  if (/permission denied|access is denied/i.test(text)) return 'access-denied';
  if (/no such (object|container)/i.test(text)) return 'container-missing';
  if (/connect|daemon|pipe/i.test(text)) return 'daemon-connection';
  return text ? 'other-docker-error' : 'no-docker-error';
}

async function ensureImage(image: string): Promise<void> {
  const inspect = await execAsync('docker', ['image', 'inspect', image], { timeout: 15000 });
  if (inspect.status === 0) return;

  const dockerfile = LOCAL_BUILD_IMAGES[image];
  if (dockerfile) {
    if (localBuildAttempted.has(image)) return;
    localBuildAttempted.add(image);
    if (await buildLocalImage(image, dockerfile)) return;
    // 自建失败：不再 pull（公共 registry 上不存在），交给上层按环境故障处理
    return;
  }

  await execAsync('docker', ['pull', image], { timeout: 300000, stdio: 'ignore' });
}

/**
 * 供评测启动前的预检使用：保证内置可复现镜像已存在，或抛出可诊断错误。
 * 这样缺失的私有基础镜像会在开跑前恢复，而不会消耗模型生成后才失败。
 */
export async function ensureContainerImage(image: string): Promise<void> {
  const runtimeImage = resolveContainerImage(image);
  await ensureImage(runtimeImage);
  const inspect = await execAsync('docker', ['image', 'inspect', runtimeImage], { timeout: 15_000 });
  if (inspect.status !== 0) {
    throw new Error(`Required container image is unavailable after recovery: ${image}`);
  }
}

/** 在隔离容器中执行命令，返回 stdout/stderr/exitCode。工作区只读 bind mount。 */
export async function runInContainer(options: ContainerRunOptions): Promise<ContainerRunResult> {
  const {
    image, command, files = [], workdir = '/workspace', timeoutMs = 10000,
    memoryMb = 128, cpuLimit = 1.0, pidsLimit = 64,
    networkDisabled = true, readOnly = true, runAsNonRoot = true, user,
    seccompUnconfined = false, env = {}, mounts = [],
    readOnlyRoot = false, localImageOnly = false, maxOutputBytes = 8 * 1024 * 1024, tmpfsSizeMb = 32, tmpfsExec = false,
  } = options;
  const runtimeImage = resolveContainerImage(image);
  if(!Number.isInteger(tmpfsSizeMb)||tmpfsSizeMb<16||tmpfsSizeMb>512)throw new Error('tmpfsSizeMb must be an integer from 16 to 512');

  const startedAt = Date.now();

  const T = !!process.env.ZXB_PR_TRACE;
  if (T) console.log('[CT] 进入 runInContainer image=' + image + ' files=' + files.length + ' timeoutMs=' + timeoutMs);
  if (!(await isDockerAvailable())) {
    if (T) console.log('[CT] Docker 不可用，短路返回');
    return { success: false, stdout: '', stderr: 'Docker unavailable — container execution skipped', infrastructureError: 'Docker daemon unavailable', exitCode: -1, timedOut: false, durationMs: 0 };
  }

  if (T) console.log('[CT] ensureImage 开始');
  if (!localImageOnly) await ensureImage(runtimeImage);
  const cached = await execAsync('docker', ['image', 'inspect', runtimeImage], { timeout: 15000 });
  if (cached.status !== 0) return { success: false, stdout: '', stderr: 'Required local image unavailable',
      infrastructureError: `Local image unavailable: ${image}`, exitCode: -1, timedOut: false, durationMs: Date.now() - startedAt };
  let imageId: string | undefined;
  try { imageId = JSON.parse(cached.stdout)?.[0]?.Id; } catch { /* unavailable control-plane identity */ }
  if (typeof imageId !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(imageId)) {
    return { success: false, stdout: '', stderr: 'Required local image identity unavailable', requestedImage: image,
      infrastructureError: 'Local image identity unavailable', exitCode: -1, timedOut: false, durationMs: Date.now() - startedAt };
  }
  if (T) console.log('[CT] ensureImage 完成');

  if (T) console.log('[CT] 物化临时目录开始');
  const hostDir = mkdtempSync(join(tmpdir(), 'zxbench-run-'));
  const containerName = `zxbench-${randomUUID()}`;
  // 关键：mkdtempSync 默认 0700（宿主用户），容器以 UID 65534 非 root 运行，
  // 即使 bind mount 成 readOnly:false 也写不进去 —— mvn 的 target/、pip/npm 产物
  // 全部 Permission denied，整题被误判为模型失败。必须放权。
  chmodSync(hostDir, 0o777);
  if (T) console.log('[CT] 临时目录=' + hostDir);
  try {
    const targets = files.map(f => ({ ...f, full: containerFilePath(hostDir, f.path) }));
    if (new Set(targets.map(f => process.platform === 'win32' ? f.full.toLowerCase() : f.full)).size !== targets.length) {
      throw new Error('Duplicate container workspace file paths');
    }
    for (const f of targets) {
      const full = f.full;
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, f.content, 'utf8');
      if (f.content.startsWith('#!')) {
        chmodSync(full, 0o755);
      }
    }

    const src = hostDir.split('\\\\').join('/');
    const args = [
      'run', '--pull=never', '--name', containerName,
      '--network', networkDisabled ? 'none' : 'bridge',
      '--memory', memoryMb + 'm',
      '--cpus', String(cpuLimit),
      '--pids-limit', String(pidsLimit),
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges',
      ...(readOnlyRoot ? ['--read-only', '--tmpfs', `/tmp:rw,${tmpfsExec?'exec':'noexec'},nosuid,nodev,size=${tmpfsSizeMb}m`] : []),
      ...(seccompUnconfined ? ['--security-opt', 'seccomp=unconfined'] : []),
      '--mount', 'type=bind,src=' + src + ',dst=' + workdir + (readOnly ? ',readonly' : ''),
      '-w', workdir,
    ];
    if (user) args.push('--user', user);
    else if (runAsNonRoot) args.push('--user', '65534:65534');
    for (const [k, v] of Object.entries({ ...containerProxyEnv(networkDisabled, process.env.ZXB_CONTAINER_HTTP_PROXY), ...env })) args.push('-e', k + '=' + v);
    for (const m of mounts) {
      args.push('--mount', 'type=bind,src=' + m.src.split('\\').join('/') + ',dst=' + m.dst + (m.readonly === false ? '' : ',readonly'));
    }
    // Dispatch the resolved content, never the tag again. If removed, fail without
    // silently resolving a replacement tag or retrying possibly executed code.
    args.push(imageId, ...command);
    if (T) console.log('[CT] docker run 开始: ' + args.join(' ').slice(0, 220));

    const controlDeadline = performance.now() + timeoutMs + 5000 + Math.min(8000, timeoutMs);
    const res = await execAsync('docker', args, { timeout: timeoutMs + 5000, maxBuffer: maxOutputBytes });
    if (T) console.log('[CT] docker run 返回 status=' + res.status + ' err=' + (res.error && res.error.code));

    const timedOut = res.error != null && (res.error as NodeJS.ErrnoException).code === 'ETIMEDOUT';
    const exitCode = res.status ?? (timedOut ? 124 : 1);
    // Windows connection errors can exit 1, not only Docker's reserved 125.
    // Probe independently so candidate stderr cannot spoof infrastructure loss.
    // Never retry user code automatically after a possibly partial execution.
    const daemonLost = exitCode !== 0 && !(await probeDockerDaemon());
    let infrastructureError = daemonLost ? 'Docker daemon unavailable' : undefined;
    let observedImageId: string | undefined;
    let inspectQueryFailure = false;
    let inspectDiagnostics: ContainerRunResult['inspectDiagnostics'];
    let infrastructureEvidence: ContainerRunResult['infrastructureEvidence'];
    if (!daemonLost && !timedOut && res.error?.code !== 'ENOBUFS') {
      const budget = Math.min(8000, timeoutMs, Math.max(0, controlDeadline - performance.now()));
      const checked = await inspectContainerState(containerName, budget, undefined, imageId);
      const { result, stateError, observedImageId: observed, ...diagnostics } = checked;
      observedImageId = observed;
      inspectDiagnostics = diagnostics;
      if (!checked.available) {
        inspectQueryFailure = checked.kind !== 'state-conflict' && checked.kind !== 'image-identity-mismatch';
        infrastructureError = checked.kind === 'image-identity-mismatch' ? 'Container image identity mismatch'
          : inspectQueryFailure ? 'Container control-plane state unavailable' : 'Container did not start successfully';
        infrastructureEvidence = {
          stage: 'inspect', runStatus: diagnosticStatus(res.status), inspectStatus: diagnosticStatus(result.status),
          reason: inspectQueryFailure ? 'invalid-state' : checked.kind === 'image-identity-mismatch' ? 'image-identity-mismatch' : 'not-started',
          dockerError: dockerErrorCategory(stateError ?? result.stderr),
          untrustedRunDiagnostic: dockerErrorCategory(res.stderr),
        };
      }
    }
    return {
      success: exitCode === 0 && !res.error && !infrastructureError,
      infrastructureError,
      infrastructureEvidence,
      inspectDiagnostics,
      inspectQueryFailure,
      executionError: !!res.error,
      outputLimitExceeded: res.error?.code === 'ENOBUFS',
      containerName,
      requestedImage: image,
      imageId,
      observedImageId,
      stdout: (res.stdout || '').trim(),
      stderr: daemonLost ? `Docker unavailable — container execution skipped\n${(res.stderr || '').trim()}` : (res.stderr || '').trim(),
      exitCode,
      timedOut,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    // Killing the Docker CLI on timeout does NOT stop the daemon-side container.
    // Target only this invocation's unique name (never other workloads or volumes).
    await execAsync('docker', ['rm', '-f', containerName], { timeout: 15_000 }).catch(() => {});
    // 关键：异步、不 await 完成（不阻塞返回值路径）。旧实现用同步 rmSync 删
    // docker 刚卸载的目录，会与 Docker/WSL2 句柄释放竞态，把主线程钉死（v3 四次冻结根因）。
    if (T) console.log('[CT] finally 发起异步清理 ' + hostDir);
    void cleanupHostDir(hostDir).catch(() => { /* 启动清扫兜底 */ });
  }
}
