import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
  computeContaminationReport,
  inspectMeasurement,
  loadPrivateHoldoutCatalog,
  redactPrivateHoldoutPayload,
  type ContaminationReport,
  type PrivateHoldoutStatus,
} from '@zxbench/core';
import type { Scenario } from '@zxbench/types';
import { releasedBenchmark } from './releasedBenchmark.js';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

function defaultRepoRoot(): string {
  let cur = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(cur, 'pnpm-workspace.yaml')) || fs.existsSync(path.join(cur, '.git'))) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
}

export function getServerHoldoutStatus(): PrivateHoldoutStatus {
  const loaded = loadPrivateHoldoutCatalog({ repoRoot: defaultRepoRoot() });
  return loaded.status;
}

export function getPublicHoldoutStatus(): Omit<PrivateHoldoutStatus, 'rootPath'> & { rootPath: null } {
  const s = getServerHoldoutStatus();
  return {
    ...s,
    rootPath: null,
    reason: s.tampered ? 'SECURITY_VIOLATION_OR_TAMPERED' : s.available ? 'verified' : 'unavailable',
  };
}

export function resolveRunHoldoutScenarios(params: {
  holdoutMode?: 'public_only' | 'public_and_private';
  dimensionIds?: string[];
}): {
  privateScenarios: Scenario[];
  fallbackReason: string | null;
  status: PrivateHoldoutStatus;
} {
  const loaded = loadPrivateHoldoutCatalog({ repoRoot: defaultRepoRoot() });
  if (params.holdoutMode !== 'public_and_private') {
    return { privateScenarios: [], fallbackReason: null, status: loaded.status };
  }
  if (!loaded.status.available) {
    return {
      privateScenarios: [],
      fallbackReason: `Private holdout unavailable (${loaded.status.reason}); degraded cleanly to public_only.`,
      status: loaded.status,
    };
  }
  const dims = params.dimensionIds?.length ? new Set(params.dimensionIds) : null;
  const filtered = dims ? loaded.scenarios.filter((s) => dims.has(s.dimension)) : loaded.scenarios;
  return { privateScenarios: filtered, fallbackReason: null, status: loaded.status };
}

export function computeRunContaminationReport(params: {
  results: Array<{
    scenarioId: string;
    totalScore: number;
    environmentError?: boolean | null;
    humanReviewRequired?: boolean | null;
    evidence?: string | null;
    outputMetadata?: unknown;
  }>;
  snapshotScenarios?: Array<{ id: string; holdoutPartition?: string }>;
}): ContaminationReport {
  const loaded = loadPrivateHoldoutCatalog({ repoRoot: defaultRepoRoot() });
  const privateIds = new Set<string>(loaded.scenarios.map((s) => s.id));
  for (const s of params.snapshotScenarios ?? []) {
    if (s.holdoutPartition === 'private') privateIds.add(s.id);
  }
  return computeContaminationReport({
    results: params.results.map((r) => ({
      scenarioId: r.scenarioId,
      totalScore: r.totalScore,
      environmentError: r.environmentError,
      humanReviewRequired: r.humanReviewRequired,
      measured: inspectMeasurement({
        ...r,
        humanReviewRequired: r.humanReviewRequired ?? undefined,
      }).measured,
    })),
    privateScenarioIds: privateIds,
    privateAvailable: loaded.status.available,
  });
}

export function extractPrivateScenarioIds(
  snapshotScenarios?: Array<{ id: string; holdoutPartition?: string }>,
): Set<string> {
  const loaded = loadPrivateHoldoutCatalog({ repoRoot: defaultRepoRoot() });
  const ids = new Set<string>(loaded.scenarios.map((s) => s.id));
  for (const s of snapshotScenarios ?? []) {
    if (s.holdoutPartition === 'private') ids.add(s.id);
  }
  return ids;
}

export function redactExportForRun<T>(
  payload: T,
  snapshotScenarios?: Array<{ id: string; holdoutPartition?: string; canary?: string }>,
): T {
  const loaded = loadPrivateHoldoutCatalog({ repoRoot: defaultRepoRoot() });
  const privateIds = new Set<string>(loaded.scenarios.map((s) => s.id));
  const canaries = new Set<string>(loaded.canaryTokens);
  for (const s of snapshotScenarios ?? []) {
    if (s.holdoutPartition === 'private') privateIds.add(s.id);
    if (typeof s.canary === 'string' && s.canary) canaries.add(s.canary);
  }
  return redactPrivateHoldoutPayload(payload, privateIds, [...canaries]);
}

let cachedAnchorV2: { mtimeMs: number; pack: Record<string, unknown> } | null = null;

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj as Record<string, unknown>)) deepFreeze(v);
  }
  return obj;
}

export function loadAnchorPackV2(forceReload = false): Record<string, unknown> | null {
  const candidates = [
    new URL('../../../data/scenarios/anchor-pack-v2.json', import.meta.url),
    new URL('../../data/scenarios/anchor-pack-v2.json', import.meta.url),
  ];
  for (const url of candidates) {
    if (!fs.existsSync(url)) continue;
    const mtimeMs = fs.statSync(url).mtimeMs;
    if (cachedAnchorV2 && !forceReload && cachedAnchorV2.mtimeMs === mtimeMs) {
      return structuredClone(cachedAnchorV2.pack);
    }
    const parsed = JSON.parse(fs.readFileSync(url, 'utf8')) as {
      packSha256?: string;
      entries?: Array<{ id: string; scenarioHash?: string }>;
      [key: string]: unknown;
    };
    const { packSha256, ...core } = parsed;
    if (!packSha256 || sha256(JSON.stringify(core)) !== packSha256) {
      throw new Error('ANCHOR_PACK_V2_INTEGRITY_FAILED: SHA-256 verification failed');
    }
    const releasedById = releasedBenchmark().byId;
    for (const entry of parsed.entries ?? []) {
      const released = releasedById.get(entry.id);
      if (!released || (entry.scenarioHash && released.scenarioHash !== entry.scenarioHash)) {
        throw new Error(`ANCHOR_PACK_V2_HASH_DRIFT: ${entry.id} out of sync with released catalog`);
      }
    }
    cachedAnchorV2 = { mtimeMs, pack: deepFreeze(parsed) };
    return structuredClone(cachedAnchorV2.pack);
  }
  return null;
}
