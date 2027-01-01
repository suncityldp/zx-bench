// Independent replay of the frozen 9x9 counterfactual prompts. No model, engine or DB.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const interventionKeys = ['I1', 'I2', 'I3', 'I4', 'I5', 'I6'];
const neighbors = Array.from({ length: 81 }, (_, i) => [
  i % 9 > 0 ? i - 1 : -1, i % 9 < 8 ? i + 1 : -1, i - 9, i + 9,
].filter(j => j >= 0 && j < 81));

export function point(coord) {
  if (typeof coord !== 'string' || !/^[A-HJ][1-9]$/.test(coord)) throw Error('Invalid coordinate ' + coord);
  return 'ABCDEFGHJ'.indexOf(coord[0]) + 9 * (9 - Number(coord[1]));
}

// An empty result means the connected chain has a liberty.
function capturedChain(board, start) {
  const chain = new Set([start]);
  for (const i of chain) {
    for (const j of neighbors[i]) {
      if (board[j] === '.') return [];
      if (board[j] === board[start]) chain.add(j);
    }
  }
  return [...chain];
}

export function place(board, history, color, at) {
  if (board[at] !== '.') return { illegal: 'occupied' };
  const next = board.slice();
  next[at] = color;
  const captured = [];
  for (const i of neighbors[at]) {
    if (next[i] === '.' || next[i] === color) continue;
    for (const j of capturedChain(next, i)) {
      captured.push(j);
      next[j] = '.';
    }
  }
  if (capturedChain(next, at).length) return { illegal: 'suicide' };
  const position = next.join('');
  if (history.has(position)) return { illegal: 'superko' };
  return { next, captured, position };
}

function replay(moves, target, intervention) {
  let board = Array(81).fill('.');
  const history = new Set([board.join('')]);
  const skipped = [];
  let margin = 0;
  let capturedAt = null;
  for (const { ply, color, at } of moves) {
    const change = ply === intervention?.ply;
    if (change && intervention.action === 'omit_move') continue;
    const result = place(board, history, color, change ? point(intervention.new_coord) : at);
    if (result.illegal) {
      if (!intervention || ply <= intervention.ply) throw Error(`Illegal ply ${ply} (${result.illegal})`);
      // The next move keeps its original color, regardless of this skip.
      skipped.push({ ply, reason: result.illegal });
      continue;
    }
    history.add(result.position);
    board = result.next;
    margin += result.captured.length * (color === 'B' ? 1 : -1);
    if (ply > target.ply && result.captured.includes(target.at)) capturedAt ??= ply;
  }
  return { margin, skipped, capturedAt, survives: capturedAt === null,
    sameColorReoccupied: capturedAt !== null && board[target.at] === target.color };
}

function parseData(prompt) {
  const lines = prompt.split(/\r?\n/).filter(line => line.startsWith('{"board_size"'));
  if (lines.length !== 1) throw Error('Expected one state payload');
  const data = JSON.parse(lines[0]);
  if (data.board_size !== 9 || data.base_moves.length !== data.total_plies ||
    !isDeepStrictEqual(Object.keys(data.interventions).sort(), interventionKeys)) throw Error('Invalid state payload');
  const moves = data.base_moves.map((line, i) => {
    const match = /^(\d+)\. ([BW]) ([A-HJ][1-9])$/.exec(line);
    if (!match || Number(match[1]) !== i + 1 || match[2] !== (i % 2 ? 'W' : 'B')) throw Error('Invalid move ' + line);
    return { ply: i + 1, color: match[2], at: point(match[3]) };
  });
  const t = data.target_stone;
  const target = { ply: t.placed_at_ply, color: t.color, at: point(t.coord) };
  if (!isDeepStrictEqual(moves[target.ply - 1], target)) throw Error('Target does not match its placement');
  for (const [key, v] of Object.entries(data.interventions)) {
    if (!Number.isInteger(v.ply) || v.ply <= target.ply || v.ply > moves.length ||
      !['omit_move', 'replace_move'].includes(v.action)) throw Error('Invalid intervention ' + key);
  }
  return { moves, target, interventions: data.interventions };
}

export function auditGo60State(pack) {
  const rows = [], mismatches = [];
  const skipReasons = { occupied: 0, suicide: 0, superko: 0 };
  let arms = 0, checks = 0, sameColorReoccupied = 0;
  const states = pack.scenarios.filter(s => s.category === 'go60_state');
  if (states.length !== 10 || new Set(states.map(s => s.id)).size !== 10) {
    mismatches.push({ error: 'Expected ten unique state questions' });
  }
  for (const { id, expectedAnswer } of states) {
    if (expectedAnswer?.axis !== 'state' || !Array.isArray(expectedAnswer.arms) ||
      !isDeepStrictEqual(expectedAnswer.arms.map(a => a.name).sort(), ['cf_a', 'cf_b'])) {
      mismatches.push({ id, error: 'Expected cf_a and cf_b' });
      continue;
    }
    for (const { name: arm, prompt, expected } of expectedAnswer.arms) {
      arms++;
      let timeline = 'base';
      try {
        const { moves, target, interventions } = parseData(prompt);
        const fields = { base_margin: null, survives_target: [], margins: {}, skipped_counts: {} };
        for (timeline of ['base', ...interventionKeys]) {
          const r = replay(moves, target, interventions[timeline]);
          rows.push({ id, arm, timeline, ...r });
          if (timeline === 'base') {
            fields.base_margin = r.margin;
            continue;
          }
          if (r.survives) fields.survives_target.push(timeline);
          fields.margins[timeline] = r.margin;
          fields.skipped_counts[timeline] = r.skipped.length;
          for (const skip of r.skipped) skipReasons[skip.reason]++;
          if (r.sameColorReoccupied) sameColorReoccupied++;
        }
        for (const [field, actual] of Object.entries(fields)) {
          checks++;
          if (!isDeepStrictEqual(actual, expected?.[field])) {
            mismatches.push({ id, arm, field, actual, expected: expected?.[field] });
          }
        }
      } catch (error) {
        mismatches.push({ id, arm, timeline, error: error.message });
      }
    }
  }
  return { ok: mismatches.length === 0, packHash: pack.hash, arms, timelines: rows.length, checks,
    skipReasons, sameColorReoccupied, mismatches, rows };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = process.argv[2] ?? new URL('../data/pilots/dsr-go-v1/six60-pack.json', import.meta.url);
  const result = auditGo60State(JSON.parse(readFileSync(path, 'utf8')));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}
