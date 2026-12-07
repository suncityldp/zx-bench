import type { ModelChatMessage, ModelResponse } from '@zxbench/types';
import type { CallModelOptions } from '../model/caller.js';
import { combineGenerationResponses } from '../model/generationDiagnostics.js';
import type { Evaluator } from './index.js';
import { runGoQuestion } from './goRequest.js';

type Values = Record<string, number>;
type MoveEstimate = {
  band: 'full' | 'partial' | 'material' | 'uncertain';
  loss: Record<'96' | '256' | '512', number>;
};
type ConditionalPolicy = Record<string, { present: Values; absent: Values }>;
export interface DecisionStage {
  prompt: string;
  lossUnit?: 'areaPoints';
  openMoves?: Record<string, MoveEstimate>;
  openBranches?: Record<string, Record<string, MoveEstimate>>;
  stateSets?: Record<string, string[]>;
  tables?: Record<string, Values>;
  policies?: ConditionalPolicy;
  observations?: Values;
}
export interface DecisionReference {
  stages: DecisionStage[];
  sharedHistory: boolean;
}
export interface DecisionTurn {
  content: string;
  finished: boolean;
}

const protocol = 'go-six-decisions-v1';

export async function runDecisionProfile(
  request: CallModelOptions, reference: DecisionReference, limit: number,
): Promise<ModelResponse> {
  return runGoQuestion(request, limit, async ask => {
    const responses: ModelResponse[] = [];
    const turns: DecisionTurn[] = [];
    let messages: ModelChatMessage[] = [];
    for (const stage of reference.stages) {
      if (!reference.sharedHistory) messages = [];
      messages.push({ role: 'user', content: stage.prompt });
      const response = await ask([...messages]);
      responses.push(response);
      const finished = response.finishReason === 'stop';
      turns.push({ content: response.content, finished });
      if (!finished) break;
      messages.push({ role: 'assistant', content: response.content });
    }
    return { ...combineGenerationResponses(responses), content: JSON.stringify({ protocol, turns }) };
  });
}

function answerObject(text: string): Record<string, unknown> | undefined {
  const objects = [...text.matchAll(/\{[^{}]*\}/g)].flatMap(([value]) => {
    try { return [JSON.parse(value) as Record<string, unknown>]; }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; return []; }
  });
  if (objects.length !== 1) return;
  return objects[0];
}

function choices(text: string, required: string[], allowPass = false): Record<string, string> | undefined {
  const object = answerObject(text);
  if (!object) return;
  const answer: Record<string, string> = {};
  const valid = allowPass ? /^(?:[A-HJ][1-9]|pass)$/i : /^[A-HJ][1-9]$/i;
  for (const name of required) {
    const value = object[name];
    if (typeof value !== 'string' || !valid.test(value.trim())) return;
    answer[name] = value.trim().toUpperCase();
  }
  return answer;
}

const best = (values: Values) => Math.max(...Object.values(values));
function stageLosses(stage: DecisionStage, text: string) {
  if (stage.policies) {
    const answer = choices(text, ['inspect', 'present', 'absent']);
    if (!answer) return;
    const policy = stage.policies[answer.inspect];
    const utility = policy && Math.min(policy.present[answer.present], policy.absent[answer.absent]);
    return { policy: Number.isFinite(utility) ? best(stage.observations!) - utility : null };
  }
  const tables = stage.tables!;
  const answer = choices(text, Object.keys(tables));
  if (!answer) return;
  return Object.fromEntries(Object.entries(tables).map(([k, values]) => [
    k, Object.hasOwn(values, answer[k]) ? best(values) - values[answer[k]] : null,
  ]));
}

export const goDecisionProfileEvaluator: Evaluator = {
  name: 'go_six', version: '3.0.0', scoringAuthority: 'deterministic',
  async evaluate(scenario, text, meta) {
    const ref = scenario.expectedAnswer as DecisionReference;
    let trace: {protocol?: string; turns?: DecisionTurn[]} | null;
    try { trace = JSON.parse(text); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; trace = null; }
    const turns = trace?.protocol === protocol && Array.isArray(trace.turns) ? trace.turns : [];
    const metrics: Record<string, number> = {};
    const evidence: string[] = [];
    const points: number[] = [];
    for (const [i, stage] of ref.stages.entries()) {
      const turn = turns[i];
      if (turn?.finished !== true || typeof turn.content !== 'string') continue;
      if (stage.stateSets) {
        const answer = answerObject(turn.content);
        if (!answer) continue;
        const fieldScores: number[] = [];
        const entries = Object.entries(stage.stateSets);
        for (const [key, gold] of entries) {
          const value = answer[key];
          if (!Array.isArray(value) || !value.every(c => typeof c === 'string' && /^[A-HJ][1-9]$/i.test(c.trim()))) break;
          const actual = new Set(value.map(c => c.trim().toUpperCase()));
          const missed = gold.filter(c => !actual.has(c)).length;
          const extra = actual.size - (gold.length - missed);
          const denominator = actual.size + gold.length;
          const prefix = `go_stage_${i}_${key}`;
          metrics[prefix + '_missed'] = missed;
          metrics[prefix + '_extra'] = extra;
          metrics[prefix + '_loss'] = missed + extra;
          metrics[prefix + '_hit'] = Number(!missed && !extra);
          evidence.push(`条件 ${i + 1} · ${key} · 漏报 ${missed} 个，误报 ${extra} 个`);
          fieldScores.push(denominator ? 100 * 2 * (gold.length - missed) / denominator : 100);
        }
        if (fieldScores.length !== entries.length) continue;
        const score = fieldScores.reduce((a,b) => a+b,0) / fieldScores.length;
        metrics[`go_stage_${i}_score`] = score;
        points.push(score);
        continue;
      }
      if (stage.openMoves || stage.openBranches) {
        const branches = stage.openBranches ?? {move: stage.openMoves!};
        const answer = choices(turn.content, Object.keys(branches), true);
        if (!answer) continue;
        const branchScores: number[] = [];
        for (const [key, table] of Object.entries(branches)) {
          const move = answer[key] === 'PASS' ? 'pass' : answer[key];
          const reference = table[move];
          const prefix = `go_stage_${i}_${key}`;
          if (reference) {
            metrics[prefix + '_loss'] = reference.loss['256'];
            metrics[prefix + '_hit'] = Number(reference.band === 'full');
            evidence.push(`条件 ${i + 1} · ${key === 'move' ? '' : key + ' 后 '}${move} · KataGo 96 / 256 / 512 访问目损 ${reference.loss['96']} / ${reference.loss['256']} / ${reference.loss['512']}`);
          } else {
            metrics[prefix + '_outside'] = 1;
            evidence.push(`条件 ${i + 1} · ${move} 违反棋规`);
          }
          if (reference?.band === 'uncertain') {
            metrics[`go_stage_${i}_uncertain`] = 1;
            evidence.push('GRADING_UNAVAILABLE: KataGo 三档搜索对这手棋的目损分档不一致');
            continue;
          }
          branchScores.push(reference?.band === 'full' ? 100 : reference?.band === 'partial' ? 50 : 0);
        }
        if (branchScores.length !== Object.keys(branches).length) continue;
        const score = branchScores.reduce((a,b) => a+b,0) / branchScores.length;
        metrics[`go_stage_${i}_score`] = score;
        points.push(score);
        continue;
      }
      const losses = stageLosses(stage, turn.content);
      if (!losses) continue;
      const decisions = Object.entries(losses);
      const score = 100 * decisions.filter(([, loss]) => loss === 0).length / decisions.length;
      points.push(score);
      metrics[`go_stage_${i}_score`] = score;
      for (const [key, loss] of decisions) {
        const prefix = `go_stage_${i}_${key}`;
        if (loss === null) metrics[prefix + '_outside'] = 1;
        else metrics[prefix + '_loss'] = loss;
        evidence.push(`条件 ${i + 1} · ${key} · ${loss === null ? '不在合法选项中' : '损失 ' + loss + (stage.lossUnit === 'areaPoints' ? ' 目' : ' 子')}`);
      }
    }
    const complete = !meta.truncated && !meta.incomplete && turns.length === ref.stages.length &&
      points.length === ref.stages.length && points.length > 0;
    if (!complete && !evidence.some(line => line.startsWith('GRADING_UNAVAILABLE:'))) evidence.push('GRADING_UNAVAILABLE: 缺少完整有效的决策');
    const score = complete ? points.reduce((sum, v) => sum + v, 0) / points.length : 0;
    return { totalScore: score, deterministicScore: score, formatParseSuccess: complete,
      axisScores: { ...metrics, go_decisions_complete: Number(complete) }, humanReviewRequired: false, evidence };
  },
};
