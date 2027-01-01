import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { auditGo60Tactics, solveGoArena } from './audit-go60-tactics.mjs';

const source = readFileSync(new URL('../data/pilots/dsr-go-v1/six60-pack.json', import.meta.url), 'utf8');
const corner = (...rows) => [...Array(9 - rows.length).fill('.........'), ...rows];

test('matches every frozen repair, policy and paired goal value', () => {
  const r = auditGo60Tactics(JSON.parse(source));
  assert.deepEqual(r.mismatches, []);
  assert.equal(r.ok, true);
  assert.deepEqual([r.repairArms, r.repairBranches, r.flawedBranches], [20, 80, 30]);
  assert.deepEqual([r.policyQuestions, r.policyBranches, r.policyReplies], [8, 30, 154]);
  assert.deepEqual([r.goalQuestions, r.goalValues], [10, 128]);
});

test('checks whole tables even when the best choice stays the same', () => {
  const pack = JSON.parse(source);
  const arms = axis => pack.scenarios.find(s => s.category === 'go60_' + axis).expectedAnswer.arms;
  arms('goal')[1].values.A3--;
  delete arms('opposition')[0].policyReplies.A4.B9;
  arms('repair')[0].expected.refutations.F1.push('J5');
  const r = auditGo60Tactics(pack);
  assert.equal(r.ok, false);
  assert.deepEqual(r.mismatches.map(m => m.arm).sort(), ['goal', 'plan_audit_1flawed', 'policy']);
  assert.equal(r.mismatches.find(m => m.arm === 'policy').actual.A4.B9, -2);
});

test('uses only the original target stones and ends when the arena is full', () => {
  const data = { board: corner('WB.......', 'WB.......'), arena: ['A3'], plies: 8 };
  assert.deepEqual(solveGoArena(data).table(), { A3: 2 });
  assert.deepEqual(solveGoArena({ ...data, targets: ['A1'] }).table(), { A3: 1 });
  assert.throws(() => solveGoArena({ ...data, targets: ['B1'] }), /not an original white stone/);
  assert.throws(() => solveGoArena({ ...data, plies: 9 }), /depth/);
});

test('blocks immediate ko and never awards the original white stone twice after intervening moves', () => {
  const game = solveGoArena({ board: corner('BW.......', 'W.W......'),
    arena: ['A1', 'B1', 'J9', 'J8', 'H8', 'H7'], targets: ['A1'], plies: 7 });
  assert.throws(() => game.table(['B1', 'A1']), /Illegal prefix/);
  assert.deepEqual(game.table(['B1', 'J9', 'J8', 'A1', 'H8', 'H7']), { B1: 1 });
});
