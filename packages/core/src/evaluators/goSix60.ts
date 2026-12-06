import type { ModelResponse } from '@zxbench/types';
import { combineGenerationResponses } from '../model/generationDiagnostics.js';
import type { CallModelOptions } from '../model/caller.js';
import type { Evaluator } from './index.js';
import { goFrontierEvaluator, type FrontierReference } from './goFrontier.js';
import { runGoQuestion } from './goRequest.js';

type RepairAnswer = { flawed_attacks: string[]; refutations: Record<string, string[]>; repairs: Record<string, string[]> };
type StateAnswer = { base_margin: number; survives_target: string[]; margins: Record<string, number>; skipped_counts: Record<string, number> };
type Arm = FrontierReference & { name: string; prompt: string; expected?: RepairAnswer | StateAnswer };
type Reference = { axis: 'goal' | 'transfer' | 'opposition' | 'repair' | 'state'; arms: Arm[] };
type Turn = { name: string; content: string; finished: boolean };

const protocol = 'go-six-60-v3';

export async function runGoSix60(request: CallModelOptions, reference: Reference, timeoutMs: number): Promise<ModelResponse> {
  return runGoQuestion(request, timeoutMs, async ask => {
    const responses: ModelResponse[] = [];
    const turns: Turn[] = [];
    for (const arm of reference.arms) {
      const response = await ask([{ role: 'user', content: arm.prompt }]);
      responses.push(response);
      turns.push({ name: arm.name, content: response.content, finished: response.finishReason === 'stop' });
    }
    return { ...combineGenerationResponses(responses), content: JSON.stringify({ protocol, turns }) };
  });
}

function parse(text: string): Record<string, unknown> | undefined {
  const cleaned = text.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/gi, '').trim();
  for (const value of [cleaned, cleaned.match(/\{[\s\S]*\}/)?.[0]]) {
    if (!value) continue;
    try {
      const object = JSON.parse(value);
      if (object && typeof object === 'object' && !Array.isArray(object)) return object;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return undefined;
}

const coord = (value: unknown) => typeof value === 'string' ? value.trim().toUpperCase() : '';
const sortedSet = (value: unknown) => Array.isArray(value) ? [...new Set(value.map(coord))].sort() : [];
const sameSet = (left: unknown, right: string[]) => JSON.stringify(sortedSet(left)) === JSON.stringify(sortedSet(right));
const field = (value: unknown, name: string): unknown =>
  value && typeof value === 'object' ? (value as Record<string, unknown>)[name] : undefined;
const coordinateField = (value: unknown, name: string) => coord(field(value, name) ?? field(value, name.toLowerCase()));

function scoreRepair(answer: Record<string, unknown>, expected: RepairAnswer): number {
  const exact = sameSet(answer.flawed_attacks, expected.flawed_attacks);
  let refutations = 0, repairs = 0;
  for (const attack of expected.flawed_attacks) {
    refutations += Number(expected.refutations[attack].includes(coordinateField(answer.refutations, attack)));
    repairs += Number(expected.repairs[attack].includes(coordinateField(answer.repairs, attack)));
  }
  const score = Number(exact) * 40 + (refutations + repairs) * 30 / (expected.flawed_attacks.length || 1);
  return exact ? score : Math.min(40, score);
}

function scoreState(answer: Record<string, unknown>, expected: StateAnswer): number {
  let margins = 0, skips = 0;
  for (const key of Object.keys(expected.margins)) {
    margins += Number(Number(field(answer.margins, key)) === expected.margins[key]);
    skips += Number(Number(field(answer.skipped_counts, key)) === expected.skipped_counts[key]);
  }
  return Number(Number(answer.base_margin) === expected.base_margin) * 10
    + Number(sameSet(answer.survives_target, expected.survives_target)) * 30 + (margins + skips) * 5;
}

export const goSix60Evaluator: Evaluator = {
  name: 'go_six', version: '4.0.0', scoringAuthority: 'deterministic',
  async evaluate(scenario, text, metadata) {
    const reference = scenario.expectedAnswer as Reference;
    const trace = parse(text);
    const turns = trace?.protocol === protocol && Array.isArray(trace.turns) ? trace.turns as Turn[] : [];
    const scores = await Promise.all(reference.arms.map(async (arm, index) => {
      const turn = turns[index];
      if (turn?.name !== arm.name || !turn.finished || typeof turn.content !== 'string') return { valid: false, score: 0 };
      if (reference.axis === 'repair' || reference.axis === 'state') {
        const answer = parse(turn.content);
        return { valid: !!answer, score: answer ? reference.axis === 'repair'
          ? scoreRepair(answer, arm.expected as RepairAnswer)
          : scoreState(answer, arm.expected as StateAnswer) : 0 };
      }
      const result = await goFrontierEvaluator.evaluate({ ...scenario, expectedAnswer: { ...arm, axis: reference.axis } },
        turn.content, metadata);
      return { valid: result.formatParseSuccess === true, score: result.totalScore ?? 0 };
    }));
    const complete = scores.every(result => result.valid) && turns.length === reference.arms.length;
    const totalScore = Number(Math.min(...scores.map(result => result.score)).toFixed(2));
    return { totalScore, deterministicScore: totalScore, formatParseSuccess: complete, humanReviewRequired: false,
      axisScores: { ['go60_' + reference.axis]: totalScore },
      evidence: scores.map((result, index) => reference.arms[index].name + ' ' + result.score.toFixed(2) + ' / 100') };
  },
};
