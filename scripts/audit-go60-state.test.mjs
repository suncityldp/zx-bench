import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { auditGo60State } from './audit-go60-state.mjs';

const source = readFileSync(new URL('../data/pilots/dsr-go-v1/six60-pack.json', import.meta.url), 'utf8');
const firstArm = pack => pack.scenarios.find(s => s.category === 'go60_state').expectedAnswer.arms[0];

test('replays the 20 state arms and compares all four answer fields per arm', () => {
  const result = auditGo60State(JSON.parse(source));
  assert.deepEqual(result.mismatches, []);
  assert.equal(result.ok, true);
  assert.equal(result.arms, 20);
  assert.equal(result.timelines, 140);
  assert.equal(result.checks, 80);
  assert.deepEqual(result.skipReasons, { occupied: 447, suicide: 94, superko: 1 });
  assert.equal(result.sameColorReoccupied, 14);
  const ko = result.rows.find(row => row.id === 'GO60-holdout-state-v6-06' && row.arm === 'cf_a' && row.timeline === 'I4');
  assert.deepEqual(ko.skipped.filter(s => s.reason === 'superko'), [{ ply: 46, reason: 'superko' }]);
  assert.equal(ko.capturedAt, 28);
  assert.equal(ko.sameColorReoccupied, true);
  assert.equal(ko.survives, false);
});

test('finds independent reference errors without using the reference during replay', () => {
  const pack = JSON.parse(source);
  const { expected } = firstArm(pack);
  expected.base_margin++;
  expected.survives_target.pop();
  expected.margins.I2++;
  expected.skipped_counts.I3++;
  const r = auditGo60State(pack);
  assert.equal(r.ok, false);
  assert.equal(r.timelines, 140);
  assert.deepEqual(r.mismatches.map(m => m.field), ['base_margin', 'survives_target', 'margins', 'skipped_counts']);
  assert.equal(r.mismatches[0].actual, 4);
  assert.equal(r.mismatches[0].expected, 5);
});

test('rejects invalid interventions, wrong original stones, duplicate arms and missing coverage', () => {
  const pack = JSON.parse(source);
  const states = pack.scenarios.filter(s => s.category === 'go60_state');
  const a = firstArm(pack);
  a.prompt = a.prompt.replace('"new_coord": "H6"', '"new_coord": "E5"');
  const b = states[0].expectedAnswer.arms[1];
  b.prompt = b.prompt.replace('"placed_at_ply": 13', '"placed_at_ply": 12');
  states[1].expectedAnswer.arms[1].name = 'cf_a';
  states[2].category = 'missing';
  const result = auditGo60State(pack);
  assert.equal(result.ok, false);
  assert.equal(result.mismatches.length, 4);
  assert.ok(result.mismatches.some(m => m.timeline === 'I1' && m.error.includes('occupied')));
  assert.ok(result.mismatches.some(m => m.error?.includes('Target does not match')));
  assert.ok(result.mismatches.some(m => m.error?.includes('cf_a and cf_b')));
  assert.ok(result.mismatches.some(m => m.error?.includes('ten unique')));
});
