import { readFile } from 'node:fs/promises';
import type { PrismaClient } from '@prisma/client';
import { buildProgressiveHistory, progressiveMemberIds, snapshotHash, verifyBenchmarkPack } from '@zxbench/core';
import type { RunManifest, Scenario } from '@zxbench/types';
import { selectLatestScenarioResults } from './resultSelection.js';

/** Explicit, immutable opt-in for context omitted from an independent subset. */
export interface FrozenPrerequisiteBinding {
  schemaVersion: 1 | 2;
  /** Explicitly reviewed target revisions may reuse original prerequisite answers as context only. */
  reviewedTargetRevisions?: {
    authorization: string;
    parentExecutionIdentityHash: string;
    childExecutionIdentityHash: string;
    parentJudgeIdentityHash: string;
    childJudgeIdentityHash: string;
    targets: { scenarioId: string; parentScenarioHash: string; childScenarioHash: string }[];
  };
  runId: string;
  parentRunId: string;
  childPackHash: string;
  parentPackHash: string;
  childConfigHash: string;
  parentConfigHash: string;
  childManifestHash: string;
  parentManifestHash: string;
  prerequisites: { scenarioId: string; scenarioHash: string; resultId: string; resultHash: string }[];
}

interface FrozenRun {
  id: string;
  parentRunId: string | null;
  modelConfigId: string;
  status: string;
  config: string;
  manifest: string | null;
}

interface PriorRow {
  id: string;
  evalRunId: string;
  scenarioId: string;
  modelOutput: string;
  environmentError: boolean;
}

export interface FrozenPrerequisites {
  scenarios: readonly Scenario[];
  results: ReadonlyMap<string, { modelOutput: string; environmentError: boolean }>;
  /** Versioned, explicitly reviewed reuse delivers the original output, never reinterpreted by a newer paper. */
  deliveryPolicy?: 'original-output-v1';
}

export async function readFrozenPrerequisiteBinding(runId: string): Promise<FrozenPrerequisiteBinding | undefined> {
  if (!/^[a-zA-Z0-9_-]+$/.test(runId)) throw new Error('Invalid prerequisite run identity');
  const file = new URL(`../../../work/run-prerequisite-context/${runId}.json`, import.meta.url);
  try {
    return JSON.parse(await readFile(file, 'utf8')) as FrozenPrerequisiteBinding;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Validate frozen definitions and complete original rows without writing/carrying any scores. */
export function validateFrozenPrerequisites(
  child: FrozenRun, parent: FrozenRun, binding: FrozenPrerequisiteBinding, parentRows: readonly PriorRow[],
): FrozenPrerequisites {
  const fail = (reason: string): never => { throw new Error(`Frozen prerequisite context: ${reason}`); };
  if (![1, 2].includes(binding.schemaVersion) || binding.runId !== child.id || binding.parentRunId !== parent.id
    || child.parentRunId !== parent.id || parent.status !== 'completed' || child.modelConfigId !== parent.modelConfigId) {
    fail('run/model identity mismatch or parent incomplete');
  }
  if (!child.manifest || !parent.manifest) fail('missing frozen manifest');
  const childManifest = JSON.parse(child.manifest!) as RunManifest;
  const parentManifest = JSON.parse(parent.manifest!) as RunManifest;
  const childPack = childManifest.benchmarkPack;
  const parentPack = parentManifest.benchmarkPack;
  if (!childPack || !parentPack) fail('missing frozen pack');
  verifyBenchmarkPack(childPack!);
  verifyBenchmarkPack(parentPack!);
  if (childPack!.hash !== binding.childPackHash || parentPack!.hash !== binding.parentPackHash
    || snapshotHash(childManifest) !== binding.childManifestHash || snapshotHash(parentManifest) !== binding.parentManifestHash
    || snapshotHash(JSON.parse(child.config)) !== binding.childConfigHash
    || snapshotHash(JSON.parse(parent.config)) !== binding.parentConfigHash) fail('frozen snapshot changed');

  const revision = binding.schemaVersion === 2 ? binding.reviewedTargetRevisions : undefined;
  if (binding.schemaVersion === 2) {
    if (!revision?.authorization.trim() || !revision.targets.length
      || revision.parentExecutionIdentityHash !== parentManifest.executionIdentityHash
      || revision.childExecutionIdentityHash !== childManifest.executionIdentityHash
      || revision.parentJudgeIdentityHash !== parentManifest.judgeIdentityHash
      || revision.childJudgeIdentityHash !== childManifest.judgeIdentityHash) fail('unbound reviewed revision');
  } else if (binding.reviewedTargetRevisions
    || childManifest.executionIdentityHash !== parentManifest.executionIdentityHash
    || childManifest.judgeIdentityHash !== parentManifest.judgeIdentityHash) fail('frozen snapshot changed');

  const selected = new Set(childPack!.scenarios.map(scenario => scenario.id));
  const members = [...childPack!.scenarios, ...parentPack!.scenarios.filter(scenario => !selected.has(scenario.id))];
  const priorByTarget = new Map(childPack!.scenarios.map(scenario => {
    const { prior } = progressiveMemberIds(scenario, members);
    if (scenario.category === 'ultra_progressive_exam'
        && prior.length !== (scenario.requirements as { partNumber: number }).partNumber - 1) {
      fail(`missing frozen prior part: ${scenario.id}`);
    }
    return [scenario.id, prior] as const;
  }));
  const omitted = new Set([...priorByTarget.values()].flat().filter(id => !selected.has(id)));
  const boundIds = binding.prerequisites.map(item => item.scenarioId);
  if (boundIds.length !== omitted.size || new Set(boundIds).size !== boundIds.length
    || boundIds.some(id => !omitted.has(id))) fail('binding must contain exactly the omitted prerequisites');
  const targets = childPack!.scenarios.filter(scenario => priorByTarget.get(scenario.id)!.some(id => omitted.has(id)));
  if (revision && (revision.targets.length !== targets.length
    || new Set(revision.targets.map(item => item.scenarioId)).size !== targets.length
    || revision.targets.some(item => !targets.some(target => target.id === item.scenarioId)))) fail('reviewed target scope mismatch');
  for (const current of targets) {
    const original = parentPack!.scenarios.find(scenario => scenario.id === current.id);
    const reviewed = revision?.targets.find(item => item.scenarioId === current.id);
    if (reviewed) {
      if (!original || reviewed.parentScenarioHash !== snapshotHash(original)
        || reviewed.childScenarioHash !== snapshotHash(current)
        || snapshotHash(progressiveMemberIds(original, parentPack!.scenarios).prior)
          !== snapshotHash(priorByTarget.get(current.id))) fail(`reviewed target changed: ${current.id}`);
    } else if (!original || snapshotHash(original) !== snapshotHash(current)) fail(`target definition changed: ${current.id}`);
  }
  const scenarios: Scenario[] = [];
  const results = new Map<string, { modelOutput: string; environmentError: boolean }>();
  for (const entry of binding.prerequisites) {
    const scenario = parentPack!.scenarios.find(item => item.id === entry.scenarioId);
    const rows = parentRows.filter(row => row.scenarioId === entry.scenarioId);
    if (!scenario || rows.length !== 1) fail(`missing/ambiguous original prerequisite: ${entry.scenarioId}`);
    const row = rows[0];
    if (snapshotHash(scenario) !== entry.scenarioHash || row.id !== entry.resultId || row.evalRunId !== parent.id
      || snapshotHash(row) !== entry.resultHash) fail(`original prerequisite changed: ${entry.scenarioId}`);
    scenarios.push(scenario!);
    results.set(entry.scenarioId, { modelOutput: row.modelOutput, environmentError: row.environmentError });
  }
  return { scenarios, results, ...(revision ? { deliveryPolicy: 'original-output-v1' as const } : {}) };
}

/** Selected prerequisites always use the new subset answers; never fall back to the parent. */
export function buildSubsetProgressiveHistory(
  current: Scenario, selectedScenarios: readonly Scenario[],
  selectedResults: ReadonlyMap<string, { modelOutput: string; environmentError?: boolean }>,
  omitted?: FrozenPrerequisites,
): ReturnType<typeof buildProgressiveHistory> {
  const selectedIds = new Set(selectedScenarios.map(scenario => scenario.id));
  const results = new Map(selectedResults);
  const scenarios = [...selectedScenarios, ...(omitted?.scenarios.filter(scenario => !selectedIds.has(scenario.id)) ?? [])];
  const { prior } = progressiveMemberIds(current, scenarios);
  for (const id of prior) {
    if (selectedIds.has(id)) continue;
    const result = omitted?.results.get(id);
    if (result) results.set(id, result);
  }
  if (omitted?.deliveryPolicy === 'original-output-v1') {
    return prior.flatMap(id => {
      const scenario = scenarios.find(item => item.id === id);
      const result = results.get(id);
      if (!scenario || !result) throw new Error(`Missing frozen prior part or result: ${current.id} needs ${id}`);
      return [
        { role: 'user' as const, content: scenario.promptTemplate },
        { role: 'assistant' as const, content: result.environmentError || !result.modelOutput.trim()
          ? '本问未提交完整答案。' : result.modelOutput },
      ];
    });
  }
  return buildProgressiveHistory(current, scenarios, results);
}

/** One loader per run or retry. Cache only the immutable parent, never the selected answers. */
export function createProgressiveHistoryLoader(
  db: Pick<PrismaClient, 'evalRun' | 'scenarioResult'>, run: FrozenRun,
  selected: readonly Scenario[] | undefined, readBinding = readFrozenPrerequisiteBinding,
): (current: Scenario, mode: 'run' | 'retry') => Promise<ReturnType<typeof buildProgressiveHistory>> {
  const selectedIds = new Set(selected?.map(s => s.id));
  let frozen: Promise<FrozenPrerequisites | undefined> | undefined;
  const loadParent = async () => {
    const binding = await readBinding(run.id);
    if (!binding) return undefined;
    const parent = await db.evalRun.findUniqueOrThrow({ where: { id: binding.parentRunId } });
    const rows = await db.scenarioResult.findMany({
      where: { evalRunId: parent.id, scenarioId: { in: binding.prerequisites.map(item => item.scenarioId) } },
    });
    const context = validateFrozenPrerequisites(run, parent, binding, rows);
    console.log(`[Eval ${run.id}] Frozen read-only prerequisites from ${parent.id}: ${context.scenarios.map(item => item.id).join(',')}`);
    return context;
  };
  return async (current, mode) => {
    if (current.category !== 'ultra_progressive_exam') return [];
    const { prior, later } = progressiveMemberIds(current, selected ?? []);
    const { partNumber } = current.requirements as { partNumber: number };
    if (!selected && partNumber > 1) throw new Error(`Missing frozen progressive pack: ${current.id}`);
    if (mode === 'retry' && later.length && await db.scenarioResult.count({
      where: { evalRunId: run.id, scenarioId: { in: later } },
    })) throw new Error('A later progressive part already exists; rerun the whole group in order to preserve context');
    if (partNumber === 1) return [];

    // Reviewed IDs may be absent from the subset. Legacy IDs can include omitted parts.
    const omitted = await (frozen ??= loadParent());
    const ids = prior.filter(id => selectedIds.has(id));
    const rows = ids.length ? await db.scenarioResult.findMany({
      where: { evalRunId: run.id, scenarioId: { in: ids } },
      select: { id: true, scenarioId: true, startedAt: true, finishedAt: true, modelOutput: true, environmentError: true },
    }) : [];
    const results = new Map(selectLatestScenarioResults(rows).map(row => [row.scenarioId, {
      modelOutput: row.modelOutput, environmentError: row.environmentError,
    }]));
    const messages = buildSubsetProgressiveHistory(current, selected!, results, omitted);
    console.log(`[Eval ${run.id}] ${current.id} progressive history: ${messages.length} messages, sha256=${snapshotHash(messages)}`);
    return messages;
  };
}
