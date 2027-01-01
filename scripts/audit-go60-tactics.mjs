// Exact minimax from the model-facing diagrams, without using any stored value for search.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { place, point } from './audit-go60-state.mjs';

const check = (condition, message) => { if (!condition) throw Error(message); };
const best = table => Math.max(...Object.values(table));
const optimal = table => Object.keys(table).filter(m => table[m] === best(table)).sort();
const negate = table => Object.fromEntries(Object.entries(table).map(([k, v]) => [k, 0 - v]));

// All table values are Black's score. Targets count only listed original white
// stones. The margin objective counts both colors, including outside the arena.
export function solveGoArena({ board, arena, plies, targets }) {
  check(board.length === 9 && board.every(row => /^[BW.]{9}$/.test(row)), 'Invalid 9x9 diagram');
  check(Array.isArray(arena) && arena.length > 0 && arena.length <= 7 && new Set(arena).size === arena.length &&
    Number.isInteger(plies) && plies > 0 && plies <= 8, 'Invalid bounded arena or depth');
  const cells = board.join('').split('');
  const points = new Map(arena.map(m => [m, point(m)]));
  const original = cells.map(c => targets ? 0 : c === 'W' ? 1 : c === 'B' ? -1 : 0);
  if (targets) {
    check(targets.length > 0 && new Set(targets).size === targets.length, 'Invalid target list');
    for (const m of targets) {
      const i = point(m);
      check(cells[i] === 'W', 'Target is not an original white stone: ' + m);
      original[i] = 1;
    }
  }
  const root = { board: cells, history: new Set([cells.join('')]), original, score: 0, depth: 0 };
  let nodes = 0;
  function child(s, m) {
    const result = place(s.board, s.history, s.depth % 2 ? 'W' : 'B', points.get(m));
    if (result.illegal) return;
    nodes++;
    let { score, original } = s;
    if (result.captured.length) {
      original = original.slice();
      for (const i of result.captured) {
        score += original[i];
        original[i] = 0; // A new stone on this intersection earns no original-stone credit.
      }
    }
    return { board: result.next, history: new Set(s.history).add(result.position), original, score, depth: s.depth + 1 };
  }
  function value(s, alpha, beta) {
    if (s.depth === plies) return s.score;
    const black = s.depth % 2 === 0;
    let v = black ? -Infinity : Infinity;
    for (const m of arena) {
      const next = child(s, m);
      if (!next) continue;
      const x = value(next, alpha, beta);
      if (black) { v = Math.max(v, x); alpha = Math.max(alpha, v); }
      else { v = Math.min(v, x); beta = Math.min(beta, v); }
      if (alpha >= beta) break;
    }
    return Number.isFinite(v) ? v : s.score;
  }
  function table(prefix = []) {
    let s = root;
    check(prefix.length < plies, 'Prefix already at horizon');
    for (const m of prefix) {
      s = child(s, m);
      check(s, 'Illegal prefix move: ' + m);
    }
    const values = {};
    // Fresh bounds for every choice: each published score must be exact.
    for (const m of arena) {
      const next = child(s, m);
      if (next) values[m] = value(next, -Infinity, Infinity);
    }
    check(Object.keys(values).length, 'No legal choices after ' + prefix.join(' '));
    return values;
  }
  return { table, get nodes() { return nodes; } };
}

function payload(arm) {
  const lines = arm.prompt.split(/\r?\n/).filter(line => /^\{"(?:board|layout A)"/.test(line));
  check(lines.length === 1, 'Expected one arena payload');
  return JSON.parse(lines[0]);
}

function auditRepair(arm, summary) {
  const data = payload(arm);
  check(data.targets && arm.prompt.includes(`exactly ${data.plies} plies`), 'Invalid repair objective');
  const proposed = Object.entries(data.proposed_white_plan);
  check(proposed.length === 4, 'Expected four proposed replies');
  const game = solveGoArena(data);
  const flawed_attacks = [], refutations = {}, repairs = {}, losses = {};
  for (const [attack, reply] of proposed) {
    const white = negate(game.table([attack]));
    check(Object.hasOwn(white, reply), 'Illegal proposed reply ' + reply);
    const loss = best(white) - white[reply];
    losses[attack] = loss;
    if (loss === 0) continue;
    check(loss >= 2, 'Suboptimal reply below two-stone threshold: ' + attack);
    flawed_attacks.push(attack);
    repairs[attack] = optimal(white);
    refutations[attack] = optimal(game.table([attack, reply]));
  }
  check([1, 2].includes(flawed_attacks.length), 'Expected one or two flawed replies');
  summary.nodes += game.nodes;
  summary.repairArms++;
  summary.repairBranches += proposed.length;
  summary.flawedBranches += flawed_attacks.length;
  return { actual: { flawed_attacks: flawed_attacks.sort(), refutations, repairs }, losses };
}

function auditPolicy(arm, summary) {
  const data = payload(arm);
  const attacks = arm.prompt.match(/独立的黑方首手 ([^。]+)。/)?.[1].split(/,\s*/);
  check(data.targets && attacks?.length >= 3 && new Set(attacks).size === attacks.length, 'Invalid policy prompt');
  const game = solveGoArena(data);
  const actual = Object.fromEntries(attacks.map(m => [m, negate(game.table([m]))]));
  summary.nodes += game.nodes;
  summary.policyQuestions++;
  summary.policyBranches += attacks.length;
  summary.policyReplies += Object.values(actual).reduce((n, replies) => n + Object.keys(replies).length, 0);
  return { actual };
}

function auditGoal(arms, summary) {
  const [guarantee, opportunity] = arms;
  const data = payload(guarantee);
  check(!data.targets && isDeepStrictEqual(data, payload(opportunity)) &&
    guarantee.prompt.includes('Maximize the lowest guaranteed') && opportunity.prompt.includes('Minimize the largest opportunity'),
  'Unmatched goal pair');
  const layouts = ['layout A', 'layout B'].map(key => {
    const game = solveGoArena({ ...data, board: data[key] });
    const values = game.table();
    summary.nodes += game.nodes;
    return values;
  });
  const actual = { guarantee: {}, opportunity: {} };
  for (const m of data.arena) {
    if (!layouts.every(table => Object.hasOwn(table, m))) continue;
    actual.guarantee[m] = Math.min(...layouts.map(table => table[m]));
    actual.opportunity[m] = Math.min(...layouts.map(table => table[m] - best(table)));
    summary.goalValues += 2;
  }
  check(Object.keys(actual.guarantee).length, 'No common legal opening');
  summary.goalQuestions++;
  return { actual, layouts };
}

export function auditGo60Tactics(pack) {
  const summary = { packHash: pack.hash, repairArms: 0, repairBranches: 0, flawedBranches: 0,
    policyQuestions: 0, policyBranches: 0, policyReplies: 0, goalQuestions: 0, goalValues: 0, nodes: 0 };
  const rows = [], mismatches = [];
  function compare(id, arm, compute, expected) {
    try {
      const result = compute();
      rows.push({ id, arm, ...result });
      if (!isDeepStrictEqual(result.actual, expected)) mismatches.push({ id, arm, actual: result.actual, expected });
    } catch (error) {
      mismatches.push({ id, arm, error: error.message });
    }
  }
  for (const [axis, names] of Object.entries({ repair: ['plan_audit_1flawed', 'plan_audit_2flawed'],
    opposition: ['policy'], goal: ['guarantee', 'opportunity'] })) {
    const questions = pack.scenarios.filter(s => s.category === 'go60_' + axis);
    if (questions.length !== 10 || new Set(questions.map(s => s.id)).size !== 10) {
      mismatches.push({ axis, error: 'Expected ten unique questions' });
      continue;
    }
    for (const { id, expectedAnswer } of questions) {
      const arms = expectedAnswer?.arms;
      if (axis === 'opposition' && arms?.length === 1 && ['counter', 'reply'].includes(arms[0].name)) continue;
      if (expectedAnswer?.axis !== axis || !Array.isArray(arms) ||
        !isDeepStrictEqual(arms.map(a => a.name).sort(), [...names].sort())) {
        mismatches.push({ id, error: 'Unexpected arm set' });
        continue;
      }
      if (axis === 'repair') {
        for (const arm of arms) compare(id, arm.name, () => auditRepair(arm, summary), arm.expected);
      } else if (axis === 'opposition') {
        compare(id, 'policy', () => auditPolicy(arms[0], summary), arms[0].policyReplies);
      } else {
        const pair = names.map(name => arms.find(a => a.name === name));
        compare(id, 'goal', () => auditGoal(pair, summary), Object.fromEntries(pair.map(a => [a.name, a.values])));
      }
    }
  }
  if (summary.policyQuestions !== 8) mismatches.push({ error: 'Expected eight policy questions' });
  return { ok: mismatches.length === 0, ...summary, mismatches, rows };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = process.argv[2] ?? new URL('../data/pilots/dsr-go-v1/six60-pack.json', import.meta.url);
  const result = auditGo60Tactics(JSON.parse(readFileSync(path, 'utf8')));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}
