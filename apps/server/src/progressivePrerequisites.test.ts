import { candidateQuestionPrompt } from '../../../packages/core/src/execution/budget.js';
import { describe, expect, it, vi } from 'vitest';
import { createBenchmarkPack, snapshotHash } from '@zxbench/core';
import { buildEvidenceExam } from '../../../packages/core/src/evaluationLab/evidenceExam/index.js';
import type { Scenario } from '@zxbench/types';
import { buildSubsetProgressiveHistory, createProgressiveHistoryLoader, validateFrozenPrerequisites } from './progressivePrerequisites.js';
import type { FrozenPrerequisiteBinding } from './progressivePrerequisites.js';

const parts = buildEvidenceExam().parts.filter(part => part.groupId === 'DX3-01');
const scenarios = parts.map(part => ({
  id: part.id, category: 'ultra_progressive_exam', dimension: part.dimension,
  promptTemplate: part.question.messages[0].content,
  requirements: { groupId: part.groupId, partNumber: part.number, questionHash: part.question.questionHash },
})) as Scenario[];

function fixture(paper = scenarios) {
  const parentManifest = { benchmarkPack: createBenchmarkPack(paper), executionIdentityHash: 'candidate', judgeIdentityHash: 'judge' };
  const childManifest = { ...parentManifest, benchmarkPack: createBenchmarkPack([paper[1]]) };
  const parent = { id: 'parent', parentRunId: null, modelConfigId: 'model', status: 'completed',
    config: '{"parallelism":1}', manifest: JSON.stringify(parentManifest) };
  const child = { ...parent, id: 'child', parentRunId: 'parent', status: 'paused', manifest: JSON.stringify(childManifest) };
  const rows = [{ id: 'original-result', evalRunId: parent.id, scenarioId: paper[0].id,
    reasoningContent: 'PRIVATE_DB', reasoning_content: 'PRIVATE_API', reasoning: 'PRIVATE_ALT',
    modelOutput: 'draft\n{"item":"result","answer":{"value":1}}', environmentError: false, totalScore: 0 }];
  const binding: FrozenPrerequisiteBinding = { schemaVersion: 1, runId: child.id, parentRunId: parent.id,
    childPackHash: childManifest.benchmarkPack.hash, parentPackHash: parentManifest.benchmarkPack.hash,
    childManifestHash: snapshotHash(childManifest), parentManifestHash: snapshotHash(parentManifest),
    childConfigHash: snapshotHash(JSON.parse(child.config)), parentConfigHash: snapshotHash(JSON.parse(parent.config)),
    prerequisites: [{ scenarioId: paper[0].id, scenarioHash: snapshotHash(paper[0]), resultId: rows[0].id, resultHash: snapshotHash(rows[0]) }] };
  return { parent, child, rows, binding };
}

function reviewedFixture() {
  const f = fixture();
  const parentManifest = JSON.parse(f.parent.manifest);
  const target = { ...scenarios[1], promptTemplate: 'Corrected target definition' };
  const childManifest = { ...JSON.parse(f.child.manifest), executionIdentityHash: 'revised-candidate',
    judgeIdentityHash: 'revised-judge', benchmarkPack: createBenchmarkPack([target]) };
  f.child.manifest = JSON.stringify(childManifest);
  f.binding = { ...f.binding, schemaVersion: 2, childPackHash: childManifest.benchmarkPack.hash,
    childManifestHash: snapshotHash(childManifest), reviewedTargetRevisions: {
      authorization: 'User requested the corrected target with original prior questions and answers.',
      parentExecutionIdentityHash: parentManifest.executionIdentityHash,
      childExecutionIdentityHash: childManifest.executionIdentityHash,
      parentJudgeIdentityHash: parentManifest.judgeIdentityHash,
      childJudgeIdentityHash: childManifest.judgeIdentityHash,
      targets: [{ scenarioId: target.id, parentScenarioHash: snapshotHash(scenarios[1]), childScenarioHash: snapshotHash(target) }],
    } };
  return { ...f, target };
}

describe('progressive history shared by run, resume and single-question retry', () => {
  function reader(f: ReturnType<typeof fixture>, selected?: Scenario[]) {
    const findMany = vi.fn().mockResolvedValue(f.rows);
    const count = vi.fn().mockResolvedValue(0);
    const readBinding = vi.fn().mockResolvedValue(f.binding);
    const db = {
      scenarioResult: { findMany, count }, evalRun: { findUniqueOrThrow: vi.fn().mockResolvedValue(f.parent) },
    } as unknown as Parameters<typeof createProgressiveHistoryLoader>[0];
    return { findMany, count, readBinding, load: createProgressiveHistoryLoader(db, f.child, selected, readBinding) };
  }

  it.each(['run', 'retry'] as const)('resolves omitted reviewed stage IDs from the checked parent during %s', async mode => {
    const paper = scenarios.map((s, i) => ({
      ...s, id: `reviewed-${i}`, requirements: { ...s.requirements,
        reviewedMathStage: { sourceId: `reviewed-${i}`, stage: i + 1, profile: 'math', items: [{ key: 'result' }] } },
    }));
    const f = fixture(paper);
    const { load, findMany } = reader(f, [paper[1]]);
    expect(await load(paper[1], mode)).toStrictEqual([
      { role: 'user', content: candidateQuestionPrompt(paper[0]) },
      { role: 'assistant', content: '{"item":"result","answer":{"value":1}}' },
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({ where: { evalRunId: f.parent.id, scenarioId: { in: [paper[0].id] } } });
    const unbound = reader(f, [paper[1]]);
    unbound.readBinding.mockResolvedValue(undefined);
    await expect(unbound.load(paper[1], mode)).rejects.toThrow('Missing frozen prior part');
  });

  it.each(['run', 'retry'] as const)('combines frozen P1 with only the latest selected P2 during %s', async mode => {
    const f = fixture();
    const selected = scenarios.slice(1, 3);
    const manifest = { ...JSON.parse(f.child.manifest), benchmarkPack: createBenchmarkPack(selected) };
    f.child.manifest = JSON.stringify(manifest);
    f.binding.childPackHash = manifest.benchmarkPack.hash;
    f.binding.childManifestHash = snapshotHash(manifest);
    const { load, findMany } = reader(f, selected);
    const latest = { scenarioId: selected[0].id, finishedAt: new Date(2), reasoningContent: 'PRIVATE_CHILD',
      modelOutput: JSON.stringify({ item: parts[1].items[0].key, answer: 2 }), environmentError: false };
    findMany.mockResolvedValueOnce(f.rows).mockResolvedValueOnce([latest, { ...latest, finishedAt: new Date(1), modelOutput: 'old' }]);
    const messages = await load(selected[1], mode);
    expect(messages.filter(m => m.role === 'assistant')).toStrictEqual([
      { role: 'assistant', content: '{"item":"result","answer":{"value":1}}' },
      { role: 'assistant', content: latest.modelOutput },
    ]);
    expect(findMany.mock.calls[1][0].where).toEqual({ evalRunId: f.child.id, scenarioId: { in: [selected[0].id] } });
    expect(findMany.mock.calls[1][0].select).not.toHaveProperty('reasoningContent');
    findMany.mockResolvedValueOnce([]);
    await expect(load(selected[1], mode)).rejects.toThrow('Missing frozen prior part');
  });

  it('checks the binding on retry before returning an authorized original answer', async () => {
    const f = reviewedFixture();
    expect((await reader(f, [f.target]).load(f.target, 'retry'))[1]).toStrictEqual({
      role: 'assistant', content: f.rows[0].modelOutput,
    });
    f.rows[0].modelOutput = 'tampered';
    await expect(reader(f, [f.target]).load(f.target, 'retry')).rejects.toThrow('original prerequisite changed');
  });

  it('blocks a retry with later same-run results and refuses a packless P2 before reading answers', async () => {
    const f = fixture();
    const { count, load, readBinding } = reader(f, scenarios);
    count.mockResolvedValueOnce(1);
    await expect(load(scenarios[0], 'retry')).rejects.toThrow('A later progressive part already exists');
    expect(count).toHaveBeenCalledWith({ where: { evalRunId: f.child.id, scenarioId: { in: scenarios.slice(1).map(s => s.id) } } });
    expect(readBinding).not.toHaveBeenCalled();
    const legacy = reader(f);
    await expect(legacy.load(scenarios[1], 'retry')).rejects.toThrow('Missing frozen progressive pack');
    expect(await legacy.load(scenarios[0], 'retry')).toEqual([]);
    expect(legacy.readBinding).not.toHaveBeenCalled();
  });
});

describe('independent subset read-only progressive prerequisites', () => {
  it('uses the frozen question and original wrong answer without adding scored rows or feedback', () => {
    const f = fixture();
    const before = JSON.stringify(f);
    const context = validateFrozenPrerequisites(f.child, f.parent, f.binding, f.rows);
    expect(buildSubsetProgressiveHistory(scenarios[1], [scenarios[1]], new Map(), context)).toStrictEqual([
      { role: 'user', content: candidateQuestionPrompt(scenarios[0]) },
      { role: 'assistant', content: '{"item":"result","answer":{"value":1}}' },
    ]);
    expect(JSON.stringify(f)).toBe(before);
    expect(context.results.get(scenarios[0].id)).toStrictEqual({ modelOutput: f.rows[0].modelOutput, environmentError: false });
    expect(JSON.parse(f.child.manifest).benchmarkPack.scenarios).toHaveLength(1);
  });

  it('prefers the new child answer for a selected prior part', () => {
    const f = fixture();
    const context = validateFrozenPrerequisites(f.child, f.parent, f.binding, f.rows);
    const selected = { modelOutput: '{"item":"result","answer":{"value":9}}', reasoningContent: 'PRIVATE_CHILD' };
    const history = buildSubsetProgressiveHistory(scenarios[1], scenarios, new Map([[scenarios[0].id, selected]]), context);
    expect(history[1]).toStrictEqual({ role: 'assistant', content: selected.modelOutput });
  });

  it('does not fill a missing selected prior answer from the parent', () => {
    const f = fixture();
    const context = validateFrozenPrerequisites(f.child, f.parent, f.binding, f.rows);
    expect(() => buildSubsetProgressiveHistory(scenarios[1], scenarios, new Map(), context)).toThrow('Missing frozen prior part');
    expect(() => buildSubsetProgressiveHistory(scenarios[1], [scenarios[1]], new Map())).toThrow('Missing frozen prior part');
  });

  it('rejects a different parent model, unfinished parent, or unrelated binding', () => {
    const f = fixture();
    for (const parent of [{ ...f.parent, modelConfigId: 'other' }, { ...f.parent, status: 'running' }]) {
      expect(() => validateFrozenPrerequisites(f.child, parent, f.binding, f.rows)).toThrow('identity mismatch');
    }
    expect(() => validateFrozenPrerequisites(f.child, f.parent, { ...f.binding, runId: 'other-child' }, f.rows)).toThrow('identity mismatch');
  });

  it('rejects altered original rows, missing rows, or extra prerequisites', () => {
    const f = fixture();
    expect(() => validateFrozenPrerequisites(f.child, f.parent, f.binding, [{ ...f.rows[0], modelOutput: 'changed' }])).toThrow('original prerequisite changed');
    expect(() => validateFrozenPrerequisites(f.child, f.parent, f.binding, [])).toThrow('missing/ambiguous');
    expect(() => validateFrozenPrerequisites(f.child, f.parent, { ...f.binding, prerequisites: [...f.binding.prerequisites, f.binding.prerequisites[0]] }, f.rows)).toThrow('exactly the omitted');
  });

  it('rejects a changed frozen target even if the separate packs are valid', () => {
    const f = fixture();
    const manifest = JSON.parse(f.child.manifest);
    manifest.benchmarkPack = createBenchmarkPack([{ ...scenarios[1], promptTemplate: 'changed target' }]);
    const child = { ...f.child, manifest: JSON.stringify(manifest) };
    const binding = { ...f.binding, childManifestHash: snapshotHash(manifest), childPackHash: manifest.benchmarkPack.hash };
    expect(() => validateFrozenPrerequisites(child, f.parent, binding, f.rows)).toThrow('target definition changed');
  });

  it('allows an explicitly hash-bound corrected target while reusing only original prior context', () => {
    const f = reviewedFixture();
    const before = JSON.stringify(f);
    const context = validateFrozenPrerequisites(f.child, f.parent, f.binding, f.rows);
    const messages = buildSubsetProgressiveHistory(f.target, [f.target], new Map(), context);
    expect(messages).toStrictEqual([
      { role: 'user', content: scenarios[0].promptTemplate },
      { role: 'assistant', content: f.rows[0].modelOutput },
    ]);
    expect(context.results.get(scenarios[0].id)).toStrictEqual({ modelOutput: f.rows[0].modelOutput, environmentError: false });
    expect(JSON.stringify(f)).toBe(before);
  });

  it('uses only the placeholder when a revised prerequisite failed or returned reasoning alone', () => {
    const f = reviewedFixture();
    const context = validateFrozenPrerequisites(f.child, f.parent, f.binding, f.rows);
    for (const selected of [{ modelOutput: 'failed partial', environmentError: true }, { modelOutput: ' ' }]) {
      const results = new Map([[scenarios[0].id, { ...selected, reasoningContent: 'PRIVATE_CHILD' }]]);
      expect(buildSubsetProgressiveHistory(f.target, [scenarios[0], f.target], results, context)).toStrictEqual([
        { role: 'user', content: scenarios[0].promptTemplate },
        { role: 'assistant', content: '本问未提交完整答案。' },
      ]);
    }
  });

  it('rejects unbound revised identities, missing authorization, and forged target hashes', () => {
    const f = reviewedFixture();
    const revision = f.binding.reviewedTargetRevisions!;
    for (const change of [{ authorization: '' }, { childExecutionIdentityHash: 'other' }, { parentJudgeIdentityHash: 'other' }]) {
      expect(() => validateFrozenPrerequisites(f.child, f.parent,
        { ...f.binding, reviewedTargetRevisions: { ...revision, ...change } }, f.rows)).toThrow('unbound reviewed revision');
    }
    expect(() => validateFrozenPrerequisites(f.child, f.parent, { ...f.binding,
      reviewedTargetRevisions: { ...revision, targets: [{ ...revision.targets[0], childScenarioHash: 'forged' }] } }, f.rows)).toThrow('reviewed target changed');
    expect(() => validateFrozenPrerequisites(f.child, f.parent,
      { ...f.binding, schemaVersion: 1 }, f.rows)).toThrow('frozen snapshot changed');
  });

  it('rejects added revision targets and still rejects changed original prerequisite answers', () => {
    const f = reviewedFixture();
    const revision = f.binding.reviewedTargetRevisions!;
    expect(() => validateFrozenPrerequisites(f.child, f.parent, { ...f.binding,
      reviewedTargetRevisions: { ...revision, targets: [...revision.targets, { ...revision.targets[0], scenarioId: 'unrelated' }] } }, f.rows)).toThrow('scope mismatch');
    expect(() => validateFrozenPrerequisites(f.child, f.parent, f.binding,
      [{ ...f.rows[0], modelOutput: 'replaced by correct answer' }])).toThrow('original prerequisite changed');
  });

  it('preserves original output even when current-paper interpretation would reject the old question hash', () => {
    const f = reviewedFixture();
    const parentManifest = JSON.parse(f.parent.manifest);
    const old = { ...scenarios[0], requirements: { ...scenarios[0].requirements, questionHash: 'original-paper-version' } };
    parentManifest.benchmarkPack = createBenchmarkPack([old, scenarios[1]]);
    f.parent.manifest = JSON.stringify(parentManifest);
    f.binding.parentPackHash = parentManifest.benchmarkPack.hash;
    f.binding.parentManifestHash = snapshotHash(parentManifest);
    f.binding.prerequisites[0].scenarioHash = snapshotHash(old);
    const context = validateFrozenPrerequisites(f.child, f.parent, f.binding, f.rows);
    expect(buildSubsetProgressiveHistory(f.target, [f.target], new Map(), context)[1].content).toBe(f.rows[0].modelOutput);
    expect(() => buildSubsetProgressiveHistory(f.target, [old, f.target], new Map(), context)).toThrow('Missing frozen prior part');
  });
});
