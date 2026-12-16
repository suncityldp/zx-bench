import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Scenario } from '@zxbench/types';
import { hashScenarioShort } from './canonicalize.js';

export const PRIVATE_HOLDOUT_POLICY_VERSION = 'private-holdout-v1';

export interface PrivateHoldoutManifest {
  policyVersion: string;
  packId: string;
  scenariosFile: string;
  scenariosSha256: string;
  credentialId: string;
  credentialSignatureSha256: string;
  signatureAlgorithm?: 'hmac-sha256' | 'sha256-unkeyed';
  canaryTokens: string[];
  createdAt: string;
  count: number;
}

export interface PrivateHoldoutStatus {
  configured: boolean;
  available: boolean;
  tampered: boolean;
  authenticated?: boolean;
  rootPath: string | null;
  packId?: string;
  count: number;
  scenariosSha256?: string;
  reason: string;
}

export interface LoadedPrivateHoldout {
  status: PrivateHoldoutStatus;
  scenarios: Scenario[];
  manifest?: PrivateHoldoutManifest;
  canaryTokens: string[];
}

export interface ContaminationReport {
  publicMean: number | null;
  privateMean: number | null;
  contaminationGap: number | null;
  publicCount: number;
  privateCount: number;
  status: 'measured' | 'public_only' | 'private_unavailable';
}

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const hmacSha256 = (key: string, value: string) => createHmac('sha256', key).update(value, 'utf8').digest('hex');
const normForRel = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

function safeHexEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) return false;
  if (!/^[a-f0-9]+$/i.test(a) || !/^[a-f0-9]+$/i.test(b)) return false;
  return timingSafeEqual(Buffer.from(a.toLowerCase(), 'hex'), Buffer.from(b.toLowerCase(), 'hex'));
}

function findDefaultRepoRoot(): string {
  let cur = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(cur, 'pnpm-workspace.yaml')) || fs.existsSync(path.join(cur, '.git'))) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
}

function normalizeForContainment(targetPath: string): string {
  const abs = path.resolve(targetPath);
  let probe = abs;
  const trailing: string[] = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) return abs;
    trailing.unshift(path.basename(probe));
    probe = parent;
  }
  const realAncestor = fs.realpathSync(probe);
  return trailing.length > 0 ? path.join(realAncestor, ...trailing) : realAncestor;
}

export function isPathInsideRepo(targetPath: string, repoRoot: string): boolean {
  const resolvedRepo = normalizeForContainment(repoRoot);
  const resolvedTarget = normalizeForContainment(targetPath);
  const rel = path.relative(normForRel(resolvedRepo), normForRel(resolvedTarget));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function isStrictlyInsideDir(targetRealPath: string, baseRealPath: string): boolean {
  const rel = path.relative(normForRel(baseRealPath), normForRel(targetRealPath));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function resolvePrivateHoldoutRoot(options: {
  envRoot?: string;
  repoRoot?: string;
} = {}): { ok: boolean; rootPath: string | null; reason: string } {
  const raw = (options.envRoot ?? process.env.ZXB_PRIVATE_HOLDOUT_ROOT ?? '').trim();
  if (!raw) {
    return { ok: false, rootPath: null, reason: 'ZXB_PRIVATE_HOLDOUT_ROOT is not set' };
  }
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : findDefaultRepoRoot();
  const abs = path.resolve(raw);
  try {
    if (fs.existsSync(abs) && fs.lstatSync(abs).isSymbolicLink()) {
      return {
        ok: false,
        rootPath: null,
        reason: 'SECURITY_VIOLATION: private holdout root cannot be a symbolic link',
      };
    }
  } catch {
    return { ok: false, rootPath: null, reason: 'SECURITY_VIOLATION: unable to inspect holdout root path' };
  }
  if (isPathInsideRepo(abs, repoRoot)) {
    return {
      ok: false,
      rootPath: null,
      reason: 'SECURITY_VIOLATION: private holdout directory must reside outside repository root',
    };
  }
  return { ok: true, rootPath: abs, reason: 'ok' };
}

/** Verify signature and load physically isolated private holdout scenarios; degrade cleanly if absent. */
export function loadPrivateHoldoutCatalog(options: {
  envRoot?: string;
  repoRoot?: string;
  hmacKey?: string;
} = {}): LoadedPrivateHoldout {
  const effectiveRepoRoot = options.repoRoot ? path.resolve(options.repoRoot) : findDefaultRepoRoot();
  const resolved = resolvePrivateHoldoutRoot({ envRoot: options.envRoot, repoRoot: effectiveRepoRoot });
  if (!resolved.ok || !resolved.rootPath) {
    return {
      status: {
        configured: Boolean((options.envRoot ?? process.env.ZXB_PRIVATE_HOLDOUT_ROOT ?? '').trim()),
        available: false,
        tampered: resolved.reason.startsWith('SECURITY_VIOLATION'),
        authenticated: false,
        rootPath: null,
        count: 0,
        reason: resolved.reason,
      },
      scenarios: [],
      canaryTokens: [],
    };
  }

  const root = resolved.rootPath;
  if (!fs.existsSync(root)) {
    return {
      status: {
        configured: true,
        available: false,
        tampered: false,
        authenticated: false,
        rootPath: root,
        count: 0,
        reason: 'Holdout directory does not exist',
      },
      scenarios: [],
      canaryTokens: [],
    };
  }

  if (fs.lstatSync(root).isSymbolicLink()) {
    return {
      status: {
        configured: true,
        available: false,
        tampered: true,
        authenticated: false,
        rootPath: root,
        count: 0,
        reason: 'SECURITY_VIOLATION: holdout root cannot be a symbolic link',
      },
      scenarios: [],
      canaryTokens: [],
    };
  }

  const realRoot = fs.realpathSync(root);
  const manifestPath = path.join(realRoot, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return {
      status: {
        configured: true,
        available: false,
        tampered: true,
        authenticated: false,
        rootPath: root,
        count: 0,
        reason: 'Missing manifest.json in private holdout directory',
      },
      scenarios: [],
      canaryTokens: [],
    };
  }

  if (fs.lstatSync(manifestPath).isSymbolicLink()) {
    return {
      status: {
        configured: true,
        available: false,
        tampered: true,
        authenticated: false,
        rootPath: root,
        count: 0,
        reason: 'SECURITY_VIOLATION: manifest.json cannot be a symbolic link',
      },
      scenarios: [],
      canaryTokens: [],
    };
  }

  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PrivateHoldoutManifest;
    if (manifest.policyVersion !== PRIVATE_HOLDOUT_POLICY_VERSION) {
      return {
        status: {
          configured: true,
          available: false,
          tampered: true,
          authenticated: false,
          rootPath: root,
          count: 0,
          reason: `Unsupported holdout policyVersion: ${manifest.policyVersion}`,
        },
        scenarios: [],
        canaryTokens: [],
      };
    }

    const scenariosPath = path.resolve(realRoot, manifest.scenariosFile || 'scenarios.json');
    if (!fs.existsSync(scenariosPath) || fs.lstatSync(scenariosPath).isSymbolicLink()) {
      return {
        status: {
          configured: true,
          available: false,
          tampered: true,
          authenticated: false,
          rootPath: root,
          count: 0,
          reason: 'SECURITY_VIOLATION: scenariosFile missing or is a symbolic link',
        },
        scenarios: [],
        canaryTokens: [],
      };
    }

    const realScenariosPath = fs.realpathSync(scenariosPath);
    if (isPathInsideRepo(realScenariosPath, effectiveRepoRoot) || !isStrictlyInsideDir(realScenariosPath, realRoot)) {
      return {
        status: {
          configured: true,
          available: false,
          tampered: true,
          authenticated: false,
          rootPath: root,
          count: 0,
          reason: 'SECURITY_VIOLATION: manifest scenariosFile escapes holdout directory',
        },
        scenarios: [],
        canaryTokens: [],
      };
    }

    const scenariosRaw = fs.readFileSync(realScenariosPath, 'utf8');
    const actualSha = sha256(scenariosRaw);
    if (actualSha !== manifest.scenariosSha256) {
      return {
        status: {
          configured: true,
          available: false,
          tampered: true,
          authenticated: false,
          rootPath: root,
          count: 0,
          reason: `SHA-256 tamper detected: expected ${manifest.scenariosSha256}, got ${actualSha}`,
        },
        scenarios: [],
        canaryTokens: [],
      };
    }

    const sigMessage = `${manifest.credentialId}:${manifest.scenariosSha256}:${manifest.policyVersion}`;
    const hmacKey = (options.hmacKey ?? process.env.ZXB_HOLDOUT_HMAC_KEY ?? '').trim();
    const requiresHmac = manifest.signatureAlgorithm === 'hmac-sha256' || hmacKey.length > 0;
    let authenticated = false;
    if (requiresHmac) {
      if (!hmacKey) {
        return {
          status: {
            configured: true,
            available: false,
            tampered: true,
            authenticated: false,
            rootPath: root,
            count: 0,
            reason: 'SECURITY_VIOLATION: ZXB_HOLDOUT_HMAC_KEY required for authenticated holdout manifest',
          },
          scenarios: [],
          canaryTokens: [],
        };
      }
      const expectedHmac = hmacSha256(hmacKey, sigMessage);
      if (!safeHexEqual(manifest.credentialSignatureSha256, expectedHmac)) {
        return {
          status: {
            configured: true,
            available: false,
            tampered: true,
            authenticated: false,
            rootPath: root,
            count: 0,
            reason: 'HMAC credential signature mismatch in private holdout manifest',
          },
          scenarios: [],
          canaryTokens: [],
        };
      }
      authenticated = true;
    } else {
      const expectedCredSig = sha256(sigMessage);
      if (!safeHexEqual(manifest.credentialSignatureSha256, expectedCredSig)) {
        return {
          status: {
            configured: true,
            available: false,
            tampered: true,
            authenticated: false,
            rootPath: root,
            count: 0,
            reason: 'Credential signature mismatch in private holdout manifest',
          },
          scenarios: [],
          canaryTokens: [],
        };
      }
    }

    const parsed = JSON.parse(scenariosRaw) as Scenario[];
    if (!Array.isArray(parsed) || parsed.length !== manifest.count) {
      return {
        status: {
          configured: true,
          available: false,
          tampered: true,
          authenticated,
          rootPath: root,
          count: 0,
          reason: 'Holdout scenario array count disagrees with manifest',
        },
        scenarios: [],
        canaryTokens: [],
      };
    }

    const scenarios = parsed.map((s) => ({
      ...s,
      holdoutPartition: 'private' as const,
      scenarioHash: s.scenarioHash || hashScenarioShort(s),
    })) as Array<Scenario & { holdoutPartition?: 'private' }>;

    return {
      status: {
        configured: true,
        available: true,
        tampered: false,
        authenticated,
        rootPath: root,
        packId: manifest.packId,
        count: scenarios.length,
        scenariosSha256: actualSha,
        reason: authenticated ? 'verified-hmac' : 'verified-integrity',
      },
      scenarios,
      manifest,
      canaryTokens: Array.isArray(manifest.canaryTokens) ? manifest.canaryTokens.filter(Boolean) : [],
    };
  } catch (error) {
    return {
      status: {
        configured: true,
        available: false,
        tampered: true,
        authenticated: false,
        rootPath: root,
        count: 0,
        reason: `Failed to verify private holdout: ${error instanceof Error ? error.message : String(error)}`,
      },
      scenarios: [],
      canaryTokens: [],
    };
  }
}

export function computeContaminationReport(params: {
  results: Array<{
    scenarioId: string;
    totalScore: number;
    environmentError?: boolean | null;
    humanReviewRequired?: boolean | null;
    measured?: boolean;
  }>;
  privateScenarioIds: Set<string>;
  privateAvailable: boolean;
}): ContaminationReport {
  const pubScores: number[] = [];
  const privScores: number[] = [];
  for (const row of params.results) {
    if (row.measured === false || row.environmentError === true || row.humanReviewRequired === true) continue;
    if (params.privateScenarioIds.has(row.scenarioId)) privScores.push(row.totalScore);
    else pubScores.push(row.totalScore);
  }
  const publicMean = pubScores.length > 0 ? Math.round((pubScores.reduce((a, b) => a + b, 0) / pubScores.length) * 100) / 100 : null;
  const privateMean = privScores.length > 0 ? Math.round((privScores.reduce((a, b) => a + b, 0) / privScores.length) * 100) / 100 : null;
  const contaminationGap = publicMean !== null && privateMean !== null
    ? Math.round((publicMean - privateMean) * 100) / 100
    : null;
  return {
    publicMean,
    privateMean,
    contaminationGap,
    publicCount: pubScores.length,
    privateCount: privScores.length,
    status: !params.privateAvailable && privScores.length === 0
      ? 'private_unavailable'
      : privScores.length > 0
        ? 'measured'
        : 'public_only',
  };
}

function scrubCanaries(value: unknown, canaries: string[]): unknown {
  if (!canaries.length) return value;
  if (typeof value === 'string') {
    let out = value;
    for (const token of canaries) {
      if (token) out = out.split(token).join('[REDACTED_CANARY]');
    }
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => scrubCanaries(item, canaries));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubCanaries(v, canaries)]));
  }
  return value;
}

const PRIVATE_SCENARIO_ALLOWLIST = ['id', 'dimension', 'difficulty', 'scenarioVersion', 'scenarioHash'] as const;
const PRIVATE_RESULT_ALLOWLIST = [
  'id', 'evalRunId', 'scenarioId', 'dimension', 'totalScore', 'safetyLevel',
  'formatParseSuccess', 'escalated', 'runCount', 'environmentError', 'startedAt', 'finishedAt',
] as const;

/** Strict allowlist + canary scrubbing for any payload that may contain private holdout entries. */
export function redactPrivateHoldoutPayload<T>(
  payload: T,
  privateScenarioIds: Set<string>,
  canaryTokens: string[] = [],
): T {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (!node || typeof node !== 'object') return scrubCanaries(node, canaryTokens);

    const record = node as Record<string, unknown>;
    const id = typeof record.scenarioId === 'string'
      ? record.scenarioId
      : typeof record.variantScenarioId === 'string'
        ? record.variantScenarioId
        : typeof record.id === 'string'
          ? record.id
          : null;
    const baseId = typeof record.baseScenarioId === 'string' ? record.baseScenarioId : null;
    const isPrivateItem = (id !== null && privateScenarioIds.has(id))
      || (baseId !== null && privateScenarioIds.has(baseId))
      || record.holdoutPartition === 'private';

    if (isPrivateItem) {
      if ('variantScenarioId' in record && 'overfitGap' in record) {
        return {
          holdoutPartition: 'private',
          redacted: true,
          baseScenarioId: baseId && privateScenarioIds.has(baseId) ? '[PRIVATE_HOLDOUT]' : record.baseScenarioId,
          variantScenarioId: record.variantScenarioId,
          templateId: null,
          seed: null,
          baseScore: record.baseScore,
          variantScore: record.variantScore,
          overfitGap: record.overfitGap,
          memorizationSignal: record.memorizationSignal,
        };
      }
      const looksLikeResult = 'totalScore' in record || 'evalRunId' in record || 'modelOutput' in record || 'axisScores' in record;
      const looksLikeScenario = !looksLikeResult && ('promptTemplate' in record || 'hiddenTests' in record || 'referenceSolution' in record || 'grader' in record || 'sourceCode' in record);
      const out: Record<string, unknown> = { holdoutPartition: 'private', redacted: true };
      const allowlist = looksLikeScenario
        ? PRIVATE_SCENARIO_ALLOWLIST
        : looksLikeResult
          ? PRIVATE_RESULT_ALLOWLIST
          : (['id', 'scenarioId', 'dimension', 'totalScore', 'safetyLevel'] as const);
      for (const k of allowlist) {
        if (record[k] !== undefined) out[k] = scrubCanaries(record[k], canaryTokens);
      }
      if (looksLikeResult && record.measurement && typeof record.measurement === 'object') {
        const m = record.measurement as Record<string, unknown>;
        out.measurement = {
          ...(typeof m.measured === 'boolean' ? { measured: m.measured } : {}),
          ...(typeof m.state === 'string' ? { state: m.state } : {}),
          ...(typeof m.kind === 'string' ? { kind: m.kind } : {}),
        };
      }
      return out;
    }

    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(record)) {
      if (key === 'canaryTokens' || key === 'privateCanaryTokens') continue;
      if (key === 'benchmarkPack' && val && typeof val === 'object' && Array.isArray((val as Record<string, unknown>).scenarios)) {
        const bp = val as Record<string, unknown>;
        out[key] = {
          ...bp,
          scenarios: (bp.scenarios as Array<Record<string, unknown>>).map((s) => visit(s)),
        };
        continue;
      }
      out[key] = visit(val);
    }
    return out;
  };
  return visit(payload) as T;
}
