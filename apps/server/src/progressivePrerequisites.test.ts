import { candidateQuestionPrompt } from '../../../packages/core/src/execution/budget.js';
import { describe, expect, it } from 'vitest';
import { createBenchmarkPack, snapshotHash } from '@zxbench/core';
import { buildEvidenceExam } from '../../../packages/core/src/evaluationLab/evidenceExam/index.js';
import type { Scenario } from '@zxbench/types';
import { buildSubsetProgressiveHistory, validateFrozenPrerequisites } from './progressivePrerequisites.js';
import type { FrozenPrerequisiteBinding } from './progressivePrerequisites.js';

const parts = buildEvidenceExam().parts.filter(part => part.groupId === 'DX3-01');
const scenarios = parts.map(part => ({
  id: part.id, category: 'ultra_progressive_exam', dimension: part.dimension,
  promptTemplate: part.question.messages[0].content,
  requirements: { groupId: part.groupId, partNumber: part.number, questionHash: part.question.questionHash },
})) as Scenario[];

function fixture() {
  const parentManifest = { benchmarkPack: createBenchmarkPack(scenarios), executionIdentityHash: 'candidate', judgeIdentityHash: 'judge' };
  const childManifest = { ...parentManifest, benchmarkPack: createBenchmarkPack([scenarios[1]]) };
  const parent = { id: 'parent', parentRunId: null, modelConfigId: 'model', status: 'completed',
    config: '{"parallelism":1}', manifest: JSON.stringify(parentManifest) };
  const child = { ...parent, id: 'child', parentRunId: 'parent', status: 'paused', manifest: JSON.stringify(childManifest) };
  const rows = [{ id: 'original-result', evalRunId: parent.id, scenarioId: scenarios[0].id,
    modelOutput: 'draft\n{"item":"result","answer":{"value":1}}', environmentError: false, totalScore: 0 }];
  const binding: FrozenPrerequisiteBinding = { schemaVersion: 1, runId: child.id, parentRunId: parent.id,
    childPackHash: childManifest.benchmarkPack.hash, parentPackHash: parentManifest.benchmarkPack.hash,
    childManifestHash: snapshotHash(childManifest), parentManifestHash: snapshotHash(parentManifest),
    childConfigHash: snapshotHash(JSON.parse(child.config)), parentConfigHash: snapshotHash(JSON.parse(parent.config)),
    prerequisites: [{ scenarioId: scenarios[0].id, scenarioHash: snapshotHash(scenarios[0]), resultId: rows[0].id, resultHash: snapshotHash(rows[0]) }] };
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

describe('independent subset read-only progressive prerequisites', () => {
  it('uses the frozen question and original wrong answer without adding scored rows or feedback', () => {
    const f = fixture();
    const before = JSON.stringify(f);
    const context = validateFrozenPrerequisites(f.child, f.parent, f.binding, f.rows);
    expect(buildSubsetProgressiveHistory(scenarios[1], [scenarios[1]], new Map(), context)).toEqual([
      { role: 'user', content: candidateQuestionPrompt(scenarios[0]) },
      { role: 'assistant', content: '{"item":"result","answer":{"value":1}}' },
    ]);
    expect(JSON.stringify(f)).toBe(before);
    expect(context.results.get(scenarios[0].id)).not.toHaveProperty('totalScore');
    expect(JSON.parse(f.child.manifest).benchmarkPack.scenarios).toHaveLength(1);
  });

  it('prefers the new child answer for a selected prior part', () => {
    const f = fixture();
    const context = validateFrozenPrerequisites(f.child, f.parent, f.binding, f.rows);
    const history = buildSubsetProgressiveHistory(scenarios[1], scenarios, new Map([[scenarios[0].id,
      { modelOutput: '{"item":"result","answer":{"value":9}}' }]]), context);
    expect(history[1].content).toContain('"value":9');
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
    expect(messages[0].content).toBe(scenarios[0].promptTemplate);
    expect(messages[1].content).toBe(f.rows[0].modelOutput);
    expect(context.results.get(scenarios[0].id)).not.toHaveProperty('totalScore');
    expect(JSON.stringify(f)).toBe(before);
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
