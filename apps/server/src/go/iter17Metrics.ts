import { readFileSync } from 'node:fs';

export interface BoardReference {
  id: string;
  hash: string;
  depth: number;
  values: Record<string, number>;
  lines: Record<string, string[][]>;
  leaves: Record<string, number>;
}

interface Result {
  scenarioId: string;
  scenarioHash?: string;
  modelOutput: string;
  formatParseSuccess: boolean;
  environmentError?: boolean;
  measurement?: { measured?: boolean };
}

interface Submission {
  id: string;
  move?: unknown;
  values?: Record<string, unknown>;
  lines?: Record<string, unknown>;
}

function counts(depth: number) {
  return { depth, scheduled: 0, measured: 0, parsed: 0, full: 0, best: 0, branches: 0, exact: 0,
    optimalReply: 0, optimalLine: 0, legal: 0, comparable: 0, agreement: 0, estimates: 0, absoluteError: 0,
    picks: 0, loss: 0, ranked: 0, coherent: 0 };
}

export function summarizeGo(boards: BoardReference[], results: Result[]) {
  const rows = new Map(results.map(row => [row.scenarioId, row]));
  const groups = [counts(3), counts(5)];
  for (const board of boards) {
    const g = groups.find(group => group.depth === board.depth)!;
    g.scheduled++;
    const result = rows.get('GO-ITER17-' + board.id);
    if (!result || result.scenarioHash !== board.hash || result.environmentError || result.measurement?.measured === false) continue;
    g.measured++;
    if (!result.formatParseSuccess) continue;
    const raw = result.modelOutput.trim();
    const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i.exec(raw);
    const submitted = JSON.parse(fence?.[1] ?? raw).results as Submission[];
    if (submitted.length !== 1 || submitted[0].id !== board.id) throw Error('围棋答卷与已保存的解析结果不符：' + board.id);
    const answer = submitted[0];
    const moves = Object.keys(board.values);
    const pick = typeof answer.move === 'string' && moves.includes(answer.move) ? answer.move : null;
    const max = Math.max(...Object.values(board.values));
    const best = pick !== null && board.values[pick] === max;
    g.parsed++;
    g.best += Number(best);
    if (pick !== null) {
      g.picks++;
      g.loss += max - board.values[pick];
    }
    let full = best;
    for (const move of moves) {
      g.branches++;
      const estimate = answer.values?.[move];
      const line = answer.lines?.[move];
      const exact = estimate === board.values[move];
      const numeric = typeof estimate === 'number' && Number.isSafeInteger(estimate);
      if (numeric) {
        g.estimates++;
        g.absoluteError += Math.abs(estimate - board.values[move]);
      }
      const options = board.lines[move];
      const hasLine = Array.isArray(line);
      const optimal = hasLine && options.some(route => route.length === line.length && route.every((v,i) => v === line[i]));
      g.optimalReply += Number(hasLine && options.some(route => route[0] === line[0]));
      g.optimalLine += Number(optimal);
      g.exact += Number(exact);
      full = full && exact && optimal;
      if (!hasLine || line.length !== board.depth - 1 || !line.every(v => typeof v === 'string' && /^[A-HJ][1-9]$/.test(v))) continue;
      const outcome = board.leaves[[move,...line].join(' ')];
      if (outcome === undefined) continue;
      g.legal++;
      if (numeric) {
        g.comparable++;
        g.agreement += Number(estimate === outcome);
      }
    }
    g.full += Number(full);
    if (pick !== null && moves.every(move => Number.isSafeInteger(answer.values?.[move]))) {
      g.ranked++;
      g.coherent += Number(answer.values![pick] === Math.max(...moves.map(move => Number(answer.values![move]))));
    }
  }
  return groups;
}

const referenceFile = new URL('../../../../data/pilots/dsr-go-v1/iter17-v1/diagnostic-reference.json', import.meta.url);
export function goRunProfile(packHash: string | undefined, rows: Result[]) {
  const ref = JSON.parse(readFileSync(referenceFile, 'utf8')) as {packHash: string; boards: BoardReference[]};
  return ref.packHash === packHash ? summarizeGo(ref.boards, rows) : null;
}
