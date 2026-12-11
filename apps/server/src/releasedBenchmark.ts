import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import type { Scenario, EvalRunConfig, BenchmarkPack } from '@zxbench/types';
import { buildRevisedEvidencePart, buildUltraEvidenceExam, EVIDENCE_UNORDERED_VERSION, hasUnorderedEvidenceFields, checkScenarioEligibility, createBenchmarkPack, hashScenarioShort } from '@zxbench/core';
import { localBenchmarkWorkspace } from '../../../scripts/runtime-resource.mjs';
import { reviewedReleasedSemanticVersion, RELEASED_CITATION_LIST_VERSION } from './releasedJudgePolicy.js';
import { verifyReleasedExecutionQualifications } from './executionQualification.js';

const publicCatalogUrl = new URL('../../../data/scenarios/benchmark.json', import.meta.url);
const metadataUrl = new URL('../../../data/scenarios/benchmark-release.json', import.meta.url);
let cache: { stamp: string; scopeUrl:URL|undefined; scopeStamp:number|undefined; byId: Map<string, Scenario>; migrationIds: Set<string>; metadata: Record<string, unknown> } | undefined;

export function releasedBenchmark() {
  const local = localBenchmarkWorkspace();
  const catalogUrl = local ? pathToFileURL(path.join(local,'data/scenarios/benchmark.json')) : publicCatalogUrl;
  const stamp = `${catalogUrl.href}:${fs.statSync(catalogUrl).mtimeMs}:${fs.statSync(metadataUrl).mtimeMs}`;
  if (cache?.stamp === stamp && (!cache.scopeUrl || fs.statSync(cache.scopeUrl).mtimeMs===cache.scopeStamp)) return cache;
  const allScenarios = JSON.parse(fs.readFileSync(catalogUrl, 'utf8')) as Scenario[];
  const metadata = JSON.parse(fs.readFileSync(metadataUrl, 'utf8')) as Record<string, unknown>;
  const scope=metadata.executionScope as {path:string;sha256:string}|undefined;
  const scopeUrl=scope?new URL(scope.path,metadataUrl):undefined;
  const scopeBytes=scopeUrl?fs.readFileSync(scopeUrl):undefined;
  if(scope && scopeBytes && createHash('sha256').update(scopeBytes).digest('hex')!==scope.sha256)throw Error('Released execution scope changed');
  const scopeData=scopeBytes?JSON.parse(scopeBytes.toString('utf8')) as {ids:string[];localScenarioHashes?:Record<string,string>;bundledReplacementIds?:string[]}:undefined;
  const ids=scopeData?.ids??allScenarios.map(s=>s.id);
  const allById=new Map(allScenarios.map(s=>[s.id,s]));
  if(allById.size!==allScenarios.length)throw Error('Duplicate scenario definition');
  if (local && scopeData?.bundledReplacementIds?.length) {
    const bundled = new Set(scopeData.bundledReplacementIds);
    const publicRows = JSON.parse(fs.readFileSync(publicCatalogUrl, 'utf8')) as Scenario[];
    for (const row of publicRows) if (bundled.has(row.id)) allById.set(row.id, row);
  }
  const scenarios=ids.map(id=>{
    const scenario=allById.get(id);
    if(!scenario)throw Error('Released execution definition missing: '+id);
    if(local && scopeData?.localScenarioHashes?.[id]!==scenario.scenarioHash)
      throw Error('Local catalogue does not match the published 973-question release: '+id);
    return scenario;
  });
  const byId = new Map(scenarios.map(s => [s.id, s]));
  if (byId.size !== scenarios.length || scenarios.length !== metadata.executionInstanceCount) {
    throw new Error('Released benchmark catalogue is incomplete');
  }
  const migrationTasks = metadata.migrationTasks as Array<{taskId: string}>;
  const migrationIds = new Set(migrationTasks.map(task => task.taskId));
  if (migrationIds.size !== metadata.migrationTaskCount || migrationTasks.length !== migrationIds.size
    || [...migrationIds].some(id => !byId.has(id))) throw new Error('Released migration catalogue is incomplete');
  cache = { stamp, migrationIds, scopeUrl,scopeStamp:scopeUrl?fs.statSync(scopeUrl).mtimeMs:undefined,byId, metadata };
  return cache;
}

/** Read-only readiness check for startup. */
export function releasedDatabaseStatus(rows: Array<{ id: string; scenarioHash: string }>) {
  const { byId } = releasedBenchmark();
  const stored = new Map(rows.map(row => [row.id, row.scenarioHash]));
  const missingIds = [...byId.keys()].filter(id => !stored.has(id));
  const driftedIds = [...byId.values()]
    .filter(scenario => stored.has(scenario.id) && stored.get(scenario.id) !== scenario.scenarioHash)
    .map(scenario => scenario.id);
  return { ready: !missingIds.length && !driftedIds.length, expected: byId.size, missingIds, driftedIds };
}

/** The adopted execution contracts retain their historic shadow flag/hash.
 * Only an exact ID/hash in the published catalogue can use this exception.
 */
export function releasedEligibility(scenario: Scenario) {
  const release = releasedBenchmark();
  const frozen = release.byId.get(scenario.id);
  if (!frozen || frozen.scenarioHash !== scenario.scenarioHash) {
    return { eligible: false, reasons: ['题目不属于当前九模型发行题集或内容哈希不匹配'] };
  }
  const reasons = checkScenarioEligibility(frozen).reasons.filter(reason =>
    !(frozen.benchmarkSource?.releaseId === release.metadata.releaseId && reason === '开发影子题不进入正式分数'));
  if(release.metadata.executionScope && ['cli_command_v7','cli_command_v8','cli_command_v10'].includes(frozen.graderVersion)) {
    try {
      verifyReleasedExecutionQualifications([frozen]);
    } catch {reasons.push('缺少当前版本的执行合同校验凭证');}
  }
  const until = (frozen.requirements as { validUntil?: string } | undefined)?.validUntil;
  if (until && (!Number.isFinite(Date.parse(until)) || Date.parse(until) < Date.now())) reasons.push('gold 已过期或有效期非法');
  return { eligible: !reasons.length, reasons };
}

export function hasReleasedMaterial(scenario: Scenario): boolean {
  return !(scenario.requirements as { requiresLocalMaterial?: boolean } | undefined)?.requiresLocalMaterial;
}

export function selectReleasedPack(
  rows: Array<{ id: string; scenarioHash: string; dimension: string }>,
  config: EvalRunConfig, dimensionIds?: string[],
): BenchmarkPack {
  const { byId, migrationIds } = releasedBenchmark();
  const requested = config.scenarioIds?.length ? new Set(config.scenarioIds) : undefined;
  if (requested) {
    const unavailable = [...requested].filter(id => byId.has(id) && !hasReleasedMaterial(byId.get(id)!));
    if (unavailable.length) throw new Error(`所选题目需要本机题包：${unavailable.join(', ')}`);
  }
  const required = [...byId.values()].filter(s => hasReleasedMaterial(s)
    && (!dimensionIds?.length || dimensionIds.includes(s.dimension))
    && (!config.difficultyFilter?.length || config.difficultyFilter.includes(s.difficulty))
    && (config.specialPack !== 'migration-189' || migrationIds.has(s.id))
    && (!requested || requested.has(s.id)));
  if (requested) {
    const allowed = new Set(required.map(s => s.id));
    const missing = [...requested].filter(id => !allowed.has(id));
    if (missing.length) throw new Error(`Scenario selection missing or outside released benchmark/dimension filter: ${missing.join(', ')}`);
  }
  const stored = new Map(rows.map(s => [s.id,s]));
  const missing = required.filter(s => !stored.has(s.id));
  if (missing.length) throw new Error(`Released benchmark database incomplete (${missing.length}): ${missing.slice(0,20).map(s => s.id).join(', ')}。数据库缺少当前发行题目；请保持服务运行，在项目根目录执行 node scripts/seed-benchmark.mjs 同步题库后重试。`);
  const drifted = required.filter(s => stored.get(s.id)!.scenarioHash !== s.scenarioHash);
  if (drifted.length) throw new Error(`Released benchmark database is out of sync: ${drifted.map(s => s.id).join(', ')}。数据库题目与当前发行题库不一致；请保持服务运行，在项目根目录执行 node scripts/seed-benchmark.mjs 同步题库后重试。`);
  const rejected = required.flatMap(s => {
    const { reasons } = releasedEligibility(s);
    return reasons.length ? [`${s.id}: ${reasons.join('; ')}`] : [];
  });
  if (rejected.length) throw new Error(`Released eligibility rejected: ${rejected.slice(0,20).join('\n')}`);
  // Validation above enforces the published allowlist. Freeze the complete file
  // definition, including fields not representable in ScenarioDefinition's schema.
  // Rebind only the affected released contract for new runs. Historical
  // manifests keep the original grader. The source catalogue and IDs stay fixed.
  return createBenchmarkPack(required.map(s => {
    if (['HX3-03-P3','DX3-10-P3'].includes(s.id) && s.grader === 'ultra_batch_part' && s.scenarioVersion === '1.1.0') {
      const original = buildUltraEvidenceExam().parts.find(part => part.id === s.id)!;
      if (s.promptTemplate === original.question.messages[0].content
          && (s.requirements as { questionHash?: string })?.questionHash === original.question.questionHash) {
        const revisedPart = buildRevisedEvidencePart(original)!;
        const revised = { ...s, scenarioVersion: '1.2.0',
          promptTemplate: revisedPart.question.messages[0].content,
          requirements: { ...s.requirements, questionHash: revisedPart.question.questionHash } };
        return { ...revised, scenarioHash: hashScenarioShort(revised) };
      }
    }
    const patchCitation = s.id === 'GC-064' && s.grader === 'hallucination_resistance' && s.graderVersion === 'hallucination_v5';
    const reviseArrays = s.grader === 'ultra_batch_part' && s.scenarioVersion === '1.1.0' && hasUnorderedEvidenceFields(s.id);
    const version = patchCitation ? RELEASED_CITATION_LIST_VERSION
      : reviseArrays ? EVIDENCE_UNORDERED_VERSION : reviewedReleasedSemanticVersion(s);
    if (!version) return s;
    const revised = { ...s, scenarioVersion: version,
      requirements: { ...s.requirements, releasedScoringRevision: version },
      graderVersion: patchCitation ? 'hallucination_v8_citation_context' : s.graderVersion };
    return { ...revised, scenarioHash: hashScenarioShort(revised) };
  }), 'development');
}
