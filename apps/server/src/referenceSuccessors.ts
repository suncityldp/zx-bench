import {runtimeResource} from '../../../scripts/runtime-resource.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import type {BenchmarkPack} from '@zxbench/types';
import {createBenchmarkPack, verifyBenchmarkPack, hashScenario, checkScenarioEligibility} from '@zxbench/core';

export const REFERENCE_SUCCESSOR_REVISION = 'reference-successor-development-pack-v1';
export const REFERENCE_SUCCESSOR_PACK_HASH = 'e786a024196745e75f0f544e952710f108c02b5efb3dbd28ea10c4e1620ef85e';
const FILE_HASH = 'a079ee3390b6f2ee377393f546c5e073dbafb40ecbc0aac72e1b18a5608b2d1e';
const FILE = runtimeResource('data/evidence/reference-successor-canonical-pack-20261024/v1/development-reference-pack.json');
const MODE = 'development-reference-preview';
const limits = {
  officialEligible: false, generationAdmitted: false, semanticJudgingRuntimeQualified: false,
  criteriaRevisionAdopted: false, graderRevisionAdopted: false, formalGoldGranted: false,
  scope: 'Reference-only development inspection; source-specific limits remain in each scenario. Historical criteria are preserved, not newly qualified.',
} as const;

/** Fixed pins deliberately have no caller-selected path or replacement manifest. */
export function verifyReferenceSuccessorBytes(bytes: Buffer): BenchmarkPack {
  if (bytes.length > 8 * 1024 * 1024 || createHash('sha256').update(bytes).digest('hex') !== FILE_HASH)
    throw Error('REFERENCE_SUCCESSOR_EVIDENCE_CHANGED');
  const pack = JSON.parse(bytes.toString('utf8')) as BenchmarkPack;
  verifyBenchmarkPack(pack);
  if (pack.hash !== REFERENCE_SUCCESSOR_PACK_HASH || pack.scenarios.length !== 30)
    throw Error('REFERENCE_SUCCESSOR_PACK_CHANGED');
  for (const s of pack.scenarios) {
    const req = s.requirements as unknown as Record<string, any>;
    const lineage = req?.referenceSuccessorPack;
    // Legacy Scenario types omit the stored development-only draft state.
    if (String(s.status) !== 'draft' || s.reviewStatus !== 'pending' || req?.developmentShadow !== true
      || s.goldSource != null || s.goldVerifiedAt != null || s.scenarioHash !== hashScenario(s)
      || lineage?.revision !== REFERENCE_SUCCESSOR_REVISION || lineage.sourceId !== s.id
      || lineage.criteriaRevisionAdopted !== false || lineage.graderRevisionAdopted !== false
      || lineage.formalGoldGranted !== false || checkScenarioEligibility(s).eligible)
      throw Error('REFERENCE_SUCCESSOR_SCOPE_CHANGED');
  }
  return pack;
}

function readPack(): BenchmarkPack {
  const stat = fs.lstatSync(FILE);
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024
    || fs.realpathSync(FILE).replaceAll('\\', '/').toLowerCase() !== FILE.toLowerCase())
    throw Error('REFERENCE_SUCCESSOR_EVIDENCE_PATH');
  return verifyReferenceSuccessorBytes(fs.readFileSync(FILE));
}

function validSelection(body: unknown): body is {mode: string; revision: string; packHash: string; sourceIds: string[]} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const b = body as Record<string, unknown>;
  return Object.keys(b).sort().join(',') === 'mode,packHash,revision,sourceIds'
    && b.mode === MODE && b.revision === REFERENCE_SUCCESSOR_REVISION && b.packHash === REFERENCE_SUCCESSOR_PACK_HASH
    && Array.isArray(b.sourceIds) && b.sourceIds.length > 0 && b.sourceIds.length <= 30
    && Object.keys(b.sourceIds).length === b.sourceIds.length
    && b.sourceIds.every(id => typeof id === 'string' && id.length > 0)
    && new Set(b.sourceIds).size === b.sourceIds.length;
}

export async function registerReferenceSuccessorRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/development/reference-successors', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      const pack = readPack();
      return {mode: MODE, revision: REFERENCE_SUCCESSOR_REVISION, packHash: pack.hash, ...limits,
        sources: pack.scenarios.map(s => ({sourceId: s.id, scenarioVersion: s.scenarioVersion,
          scenarioHash: s.scenarioHash, status: s.status, reviewStatus: s.reviewStatus,
          lineage: (s.requirements as any).referenceSuccessorPack}))};
    } catch {
      return reply.code(409).send({error: 'REFERENCE_SUCCESSOR_EVIDENCE_UNAVAILABLE'});
    }
  });
  app.post('/api/development/reference-successors/select', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!validSelection(request.body)) return reply.code(400).send({error: 'REFERENCE_SUCCESSOR_EXPLICIT_SELECTION_REQUIRED'});
    const selection = request.body;
    try {
      const full = readPack();
      const byId = new Map(full.scenarios.map(s => [s.id, s]));
      if (selection.sourceIds.some(id => !byId.has(id)))
        return reply.code(400).send({error: 'REFERENCE_SUCCESSOR_UNKNOWN_SOURCE'});
      // Full snapshot hash also binds scenarioVersion, which canonical scenarioHash does not.
      const pack = createBenchmarkPack(selection.sourceIds.map(id => byId.get(id)!), 'development');
      return {mode: MODE, revision: REFERENCE_SUCCESSOR_REVISION, sourcePackHash: full.hash,
        ...limits, benchmarkPack: pack};
    } catch {
      return reply.code(409).send({error: 'REFERENCE_SUCCESSOR_EVIDENCE_UNAVAILABLE'});
    }
  });
}
