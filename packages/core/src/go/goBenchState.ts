import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { GoColor, GoPly, GoPosition, GoRules, GoStateAnswer } from '@zxbench/types';

// Tromp-Taylor extension derived from GoBench, MIT; see scripts/vendor/gobench/LICENSE.
export const GO_BENCH_RULES_VERSION = 'zx-gobench-rules-v1' as const;
export const GO_BENCH_RULES: Readonly<Omit<GoRules,'suicide'> & {suicide:true}> = Object.freeze({ ko: 'POSITIONAL', scoring: 'AREA',
  tax: 'NONE', suicide: true, hasButton: false, whiteHandicapBonus: '0', friendlyPassOk: true });
export type GoBenchPosition=Omit<GoPosition,'rulesetId'|'rules'|'komi'> & {rulesetId:'gobench-tromp-taylor-v1';rules:typeof GO_BENCH_RULES;komi:7};
export const goBenchPosition=():GoBenchPosition=>({boardSize:9,rulesetId:'gobench-tromp-taylor-v1',rules:{...GO_BENCH_RULES},komi:7,initialPlayer:'B',initialStones:[],moves:[]});
const COLUMNS = 'ABCDEFGHJ';
type Cell = '.' | GoColor;
export type GoIllegalReason = 'INVALID_COLOR' | 'WRONG_PLAYER' | 'INVALID_COORDINATE' | 'OCCUPIED'
  | 'SUICIDE' | 'SUPERKO' | 'GAME_ENDED';
export type GoMoveAnalysis = { legal: false; reason: GoIllegalReason }
  | { legal: true; captured: number; board: string[] };
export class GoDatasetError extends Error {
  readonly code: string;
  readonly ply?: number;
  constructor(code: string, message: string, ply?: number) {
    super(message); this.name = 'GoDatasetError'; this.code = code; this.ply = ply;
  }
}
export function coordinateIndex(move: string): number | null {
  if (!/^[A-HJ][1-9]$/.test(move)) return null;
  return COLUMNS.indexOf(move[0]) + 9 * (Number(move[1]) - 1);
}
export function indexCoordinate(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= 81) throw new RangeError('Invalid board index');
  return COLUMNS[index % 9] + (Math.floor(index / 9) + 1);
}
function neighbors(index: number): number[] {
  const x = index % 9, y = Math.floor(index / 9);
  return [...(x > 0 ? [index - 1] : []), ...(x < 8 ? [index + 1] : []),
    ...(y > 0 ? [index - 9] : []), ...(y < 8 ? [index + 9] : [])];
}
function chain(board: Cell[], start: number): { stones: Set<number>; liberties: Set<number> } {
  const color = board[start], stones = new Set([start]), liberties = new Set<number>(), pending = [start];
  while (pending.length) for (const n of neighbors(pending.pop()!)) {
    if (board[n] === '.') liberties.add(n);
    else if (board[n] === color && !stones.has(n)) { stones.add(n); pending.push(n); }
  }
  return { stones, liberties };
}
function rows(board: Cell[]): string[] {
  return Array.from({ length: 9 }, (_, i) => board.slice((8 - i) * 9, (9 - i) * 9).join(''));
}
const opposite = (color: GoColor): GoColor => color === 'B' ? 'W' : 'B';
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([key,item]) => [key,canonical(item)]));
  return value;
}

/** Small fixed-board rules adapter; all returned state is detached from internals. */
export class GoBenchState {
  private board: Cell[] = Array<Cell>(81).fill('.');
  private history: string[];
  private seen: Set<string>;
  private moves: GoPly[] = [];
  private captures = { byBlack: 0, byWhite: 0 };
  private consecutivePasses = 0;
  private player: GoColor;
  private readonly initial: GoBenchPosition;

  constructor(position: GoBenchPosition) {
    if (position.boardSize !== 9 || position.komi !== 7 || position.rulesetId !== 'gobench-tromp-taylor-v1'
      || !isDeepStrictEqual(position.rules, GO_BENCH_RULES)) throw new GoDatasetError('RULE_PROFILE', 'Unsupported Go rules');
    if (!['B', 'W'].includes(position.initialPlayer)) throw new GoDatasetError('INITIAL_PLAYER', 'Invalid initial player');
    this.initial = structuredClone({ ...position, moves: [] });
    this.player = position.initialPlayer;
    for (const [color, move] of position.initialStones) {
      const index = coordinateIndex(move);
      if (!['B', 'W'].includes(color) || index === null) throw new GoDatasetError('INITIAL_STONE', 'Invalid setup stone');
      if (this.board[index] !== '.') throw new GoDatasetError('SETUP_CONFLICT', `Setup collision at ${move}`);
      this.board[index] = color;
    }
    for (let i = 0; i < 81; i++) if (this.board[i] !== '.' && chain(this.board, i).liberties.size === 0) {
      throw new GoDatasetError('SETUP_NO_LIBERTIES', `Setup group has no liberties at ${indexCoordinate(i)}`);
    }
    this.history = [this.board.join('')]; this.seen = new Set(this.history);
    for (const [ply, [color, move]] of position.moves.entries()) {
      const result = this.play(move, color);
      if (!result.legal) throw new GoDatasetError(result.reason, `Invalid history ply ${ply + 1}: ${color} ${move}`, ply + 1);
    }
  }
  get toMove(): GoColor { return this.player; }
  get ended(): boolean { return this.consecutivePasses >= 2; }
  analyze(move: string, color: GoColor = this.player): GoMoveAnalysis {
    if (!['B', 'W'].includes(color)) return { legal: false, reason: 'INVALID_COLOR' };
    if (color !== this.player) return { legal: false, reason: 'WRONG_PLAYER' };
    if (this.ended) return { legal: false, reason: 'GAME_ENDED' };
    if (move === 'pass') return { legal: true, captured: 0, board: rows(this.board) };
    const index = coordinateIndex(move);
    if (index === null) return { legal: false, reason: 'INVALID_COORDINATE' };
    if (this.board[index] !== '.') return { legal: false, reason: 'OCCUPIED' };
    const next = [...this.board]; next[index] = color;
    let captured = 0;
    for (const n of neighbors(index)) if (next[n] === opposite(color)) {
      const group = chain(next, n);
      if (!group.liberties.size) { captured += group.stones.size; for (const stone of group.stones) next[stone] = '.'; }
    }
    const ownGroup=chain(next,index);
    if (!ownGroup.liberties.size) for(const stone of ownGroup.stones) next[stone]='.';
    if (this.seen.has(next.join(''))) return { legal: false, reason: 'SUPERKO' };
    return { legal: true, captured, board: rows(next) };
  }
  play(move: string, color: GoColor = this.player): GoMoveAnalysis {
    const result = this.analyze(move, color);
    if (!result.legal) return result;
    if (move !== 'pass') this.board = [...result.board].reverse().join('').split('') as Cell[];
    this.captures[color === 'B' ? 'byBlack' : 'byWhite'] += result.captured;
    this.consecutivePasses = move === 'pass' ? this.consecutivePasses + 1 : 0;
    this.moves.push([color, move]); this.player = opposite(color);
    const key = this.board.join(''); this.history.push(key); this.seen.add(key);
    return result;
  }
  snapshot() {
    return { rulesVersion: GO_BENCH_RULES_VERSION, position: { ...structuredClone(this.initial), moves: structuredClone(this.moves) },
      board: rows(this.board), toMove: this.player, captures: { ...this.captures },
      consecutivePasses: this.consecutivePasses, ended: this.ended, history: [...this.history] };
  }
  hash(): string {
    const snapshot = this.snapshot();
    // Rule identity is canonical; caller JSON member order cannot change a state identity.
    snapshot.position.rules = { ...GO_BENCH_RULES };
    snapshot.position.initialStones.sort((a,b) => coordinateIndex(a[1])! - coordinateIndex(b[1])!);
    return createHash('sha256').update(JSON.stringify(canonical(snapshot))).digest('hex');
  }
  answer(probes: string[]): GoStateAnswer {
    return { board: rows(this.board), captures: { ...this.captures }, toMove: this.player,
      legality: probes.map(move => ({ move, legal: this.analyze(move).legal })) };
  }
}
