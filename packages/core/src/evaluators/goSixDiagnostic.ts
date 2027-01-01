import type { Evaluator } from './index.js';
import { parseUniqueJson } from '../parsers/uniqueJson.js';
import { goSix60Evaluator, type runGoSix60 } from './goSix60.js';

type Reference = Parameters<typeof runGoSix60>[1];
type Arm = Reference['arms'][number];
type Dict = Record<string, unknown>;
type Counters = Record<string, number>;
type Submission = { answer: Dict; counts?: Counters };
const protocol = 'go-six-60-v3';

function record(value: unknown): value is Dict {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function fields(value: unknown, keys: string[]): value is Dict {
  return record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function json(text: string): Dict | undefined {
  try {
    const value = parseUniqueJson(text);
    return record(value) ? value : undefined;
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof Error && error.message === 'Duplicate JSON key')) return;
    throw error;
  }
}

function coordinate(value: unknown): string {
  return typeof value === 'string' && /^[A-HJ][1-9]$/i.test(value.trim()) ? value.trim().toUpperCase() : '';
}
function moves(value: unknown, keys: string[]): Record<string,string> | undefined {
  if (!record(value)) return;
  const normalized: Record<string,string> = {};
  for (const [key, raw] of Object.entries(value)) {
    const attack = coordinate(key), move = coordinate(raw);
    if (!attack || !move || Object.hasOwn(normalized, attack)) return;
    normalized[attack] = move;
  }
  return fields(normalized, keys) ? normalized : undefined;
}

function repair(arm: Arm, a: Dict): Submission | undefined {
  const expected = arm.expected;
  if (!expected || !('flawed_attacks' in expected) || !fields(a,['flawed_attacks','refutations','repairs'])
    || !Array.isArray(a.flawed_attacks) || a.flawed_attacks.length < 1 || a.flawed_attacks.length > 2) return;
  const plan = arm.prompt.match(/"proposed_white_plan"\s*:\s*(\{[^{}]*\})/)?.[1];
  const proposed = plan && json(plan);
  const attacks = a.flawed_attacks.map(coordinate);
  if (!proposed || attacks.some(k => !Object.hasOwn(proposed,k)) || new Set(attacks).size !== attacks.length) return;
  const refutations = moves(a.refutations,attacks), repairs = moves(a.repairs,attacks);
  if (!refutations || !repairs) return;
  const tp = attacks.filter(k => expected.flawed_attacks.includes(k)).length;
  return { answer: { flawed_attacks: attacks, refutations, repairs }, counts: {
    go60_repair_tp: tp, go60_repair_fp: attacks.length - tp, go60_repair_fn: expected.flawed_attacks.length - tp,
  } };
}

function state(arm: Arm, a: Dict): Submission | undefined {
  const expected = arm.expected;
  if (!expected || !('base_margin' in expected) || !fields(a,['base_margin','survives_target','margins','skipped_counts'])) return;
  const keys = Object.keys(expected.margins);
  const { base_margin, margins, skipped_counts, survives_target } = a;
  if (!Number.isSafeInteger(base_margin) || !Array.isArray(survives_target)
    || survives_target.some((k,i) => !keys.includes(k) || (i > 0 && survives_target[i-1] >= k))
    || !fields(margins,keys) || !fields(skipped_counts,keys)
    || !keys.every(k => Number.isSafeInteger(margins[k]) && Number.isSafeInteger(skipped_counts[k]) && Number(skipped_counts[k]) >= 0)) return;
  return { answer: a, counts: {
    go60_state_total: keys.length,
    go60_state_target_hits: keys.filter(k => survives_target.includes(k) === expected.survives_target.includes(k)).length,
    go60_state_margin_hits: keys.filter(k => margins[k] === expected.margins[k]).length,
    go60_state_skip_hits: keys.filter(k => skipped_counts[k] === expected.skipped_counts[k]).length,
  } };
}

function submission(axis: Reference['axis'], arm: Arm, content: string): Submission | undefined {
  const text = content.trim();
  const a = json(text.match(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i)?.[1] ?? text);
  if (!a) return;
  if (axis === 'repair') return repair(arm,a);
  if (axis === 'state') return state(arm,a);
  if (arm.policyReplies) {
    const keys = Object.keys(arm.policyReplies);
    const replies = fields(a,['replies']) && moves(a.replies,keys);
    if (!replies) return;
    const hits = Object.entries(arm.policyReplies).filter(([k,table]) =>
      table[replies[k]] === Math.max(...Object.values(table).filter((n): n is number => n !== null))).length;
    return { answer: { replies }, counts: { go60_policy_hits: hits, go60_policy_total: keys.length } };
  }
  const move = fields(a,['move']) && coordinate(a.move);
  if (!move) return;
  if (axis === 'transfer' && arm.name === 'changed' && typeof arm.values[move] === 'number') {
    // Only explicit correspondences support a copy test. Equal coordinates alone do not.
    const preferred = arm.prompt.match(/首选\s*([A-HJ][1-9])。/)?.[1];
    const mapping = arm.prompt.match(/对应关系为\s*(\{[^{}]*\})/)?.[1];
    const copied = preferred && mapping && coordinate(json(mapping)?.[preferred]);
    if (copied) return { answer: {move}, counts: { go60_copy_changed: Number(move === copied) } };
  }
  return { answer: {move} };
}

export const goSixDiagnosticEvaluator: Evaluator = {
  name: 'go_six', version: '7.0.0', scoringAuthority: 'deterministic',
  async evaluate(scenario, text, meta) {
    const { axis, arms } = scenario.expectedAnswer as Reference;
    const axisScores: Counters = { go60_valid_arms: 0, go60_expected_arms: arms.length };
    const unavailable = (why: string) => ({
      totalScore: 0, deterministicScore: 0, formatParseSuccess: false, humanReviewRequired: false,
      axisScores, evidence: ['GRADING_UNAVAILABLE: ' + why],
    });
    if (meta.incomplete || meta.truncated || meta.reasoningLimitExceeded || meta.retryChainExhausted
      || (meta.finishReason != null && meta.finishReason !== 'stop')) return unavailable('生成未完整结束');
    const trace = json(text);
    if (!fields(trace,['protocol','turns']) || trace.protocol !== protocol || !Array.isArray(trace.turns)
      || !arms.length || trace.turns.length !== arms.length) return unavailable('协议或子答数量不符');
    const turns: string[] = [];
    for (const [i,t] of trace.turns.entries()) {
      if (!fields(t,['name','finished','content']) || t.name !== arms[i].name || t.finished !== true
        || typeof t.content !== 'string') return unavailable('子答记录不完整或顺序不符 ' + arms[i].name);
      turns.push(t.content);
    }

    const evidence: string[] = [], scores: number[] = [];
    const targetMoves = new Set<string>();
    for (const [i,arm] of arms.entries()) {
      const parsed = submission(axis,arm,turns[i]);
      let score = 0;
      if (parsed) {
        if (axis === 'transfer' && arm.name !== 'base' && typeof arm.values[String(parsed.answer.move)] === 'number') {
          targetMoves.add(arm.name);
        }
        // Reuse the frozen per-arm rubric only after validating the full trace and normalizing a single answer.
        const single = { name: arm.name, finished: true, content: JSON.stringify(parsed.answer) };
        const graded = await goSix60Evaluator.evaluate({ ...scenario, expectedAnswer: { axis, arms: [arm] } },
          JSON.stringify({ protocol, turns: [single] }), meta);
        if (!graded.formatParseSuccess || !Number.isFinite(graded.totalScore)) return unavailable('子答评分异常 ' + arm.name);
        score = graded.totalScore!;
        axisScores.go60_valid_arms++;
        for (const [key,n] of Object.entries(parsed.counts ?? {})) axisScores[key] = (axisScores[key] ?? 0) + n;
      }
      axisScores['go60_arm_' + arm.name] = score;
      scores.push(score);
      evidence.push(arm.name + (parsed ? ' ' + score.toFixed(2) + ' / 100' : ' 未通过答卷格式校验，计 0 分'));
    }
    const totalScore = Number((scores.reduce((sum,n) => sum+n,0) / arms.length).toFixed(2));
    axisScores.go60_arm_mean = axisScores['go60_' + axis] = totalScore;
    axisScores.go60_arm_minimum = Math.min(...scores);
    if (axis === 'transfer') {
      axisScores.go60_transfer_joint = Number(axisScores.go60_arm_equivalent === 100 && axisScores.go60_arm_changed === 100);
      axisScores.go60_transfer_pair_submitted = Number(targetMoves.has('equivalent') && targetMoves.has('changed'));
    }
    return { totalScore, deterministicScore: totalScore, axisScores, evidence, humanReviewRequired: false,
      formatParseSuccess: axisScores.go60_valid_arms === arms.length };
  },
};
