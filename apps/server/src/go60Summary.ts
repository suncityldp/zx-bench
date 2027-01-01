import { inspectMeasurement } from '@zxbench/core';
import type { Scenario } from '@zxbench/types';
import { go60Axes } from './goIter17Pack.js';

type Row = Parameters<typeof inspectMeasurement>[0] & { axisScores: string; formatParseSuccess: boolean };
type Scores = Record<string, number>;
const mean = (numbers: number[]) => numbers.length ? numbers.reduce((a,b) => a+b, 0) / numbers.length : null;

/** Per-branch chance of an optimal reply, conditional on a uniform draw over legal replies. */
export function policyChances(question: Scenario): number[] {
  const arm = (question.expectedAnswer as {arms?: {policyReplies?: Record<string,Record<string,number|null>>}[]}).arms?.[0];
  return Object.values(arm?.policyReplies ?? {}).map(table => {
    const legal = Object.values(table).filter((v): v is number => v !== null);
    if (!legal.length) throw Error('缺少合法应手 ' + question.id);
    return legal.filter(v => v === Math.max(...legal)).length / legal.length;
  });
}

/** Expects the same latest-per-question rows as the complete assessment. No aggregation across runs. */
export function go60Summary(scenarios: Scenario[], rows: Row[]) {
  const byId = new Map(rows.map(r => [r.scenarioId,r]));
  return go60Axes.map(([id,title]) => {
    const questions = scenarios.filter(s => s.category === 'go60_' + id);
    const observed = questions.flatMap(question => {
      const row = byId.get(question.id);
      return row ? [{ question, row }] : [];
    });
    const measured = observed.flatMap(({question,row}) => inspectMeasurement(row).measured
      ? [{question, row, scores:JSON.parse(row.axisScores) as Scores}] : []);
    const completed = measured.length;
    const values = (key: string) => measured.map(m => m.scores[key]).filter(Number.isFinite);
    const sum = (key: string) => values(key).reduce((a,b) => a+b, 0);
    const metrics: {label:string; value:string}[] = [];
    const add = (label:string, value:string) => metrics.push({label,value});
    const rate = (label:string, key:string, denominator?:string) => {
      const n = denominator ? sum(denominator) : values(key).length;
      if (n) add(label, sum(key) + ' / ' + n);
    };
    const arm = (label:string, key:string) => {
      const scores = values(key);
      if (scores.length) add(label, mean(scores)!.toFixed(2) + (scores.length < completed ? '（' + scores.length + ' 题）' : ''));
    };
    rate('有效子答','go60_valid_arms','go60_expected_arms');
    if (id === 'goal') {
      arm('保底收益','go60_arm_guarantee');
      arm('机会损失','go60_arm_opportunity');
      const both = measured.filter(m => Number.isFinite(m.scores.go60_arm_minimum));
      if (both.length) add('两种目标均最优',both.filter(m => m.scores.go60_arm_minimum === 100).length + ' / ' + both.length);
    } else if (id === 'transfer') {
      arm('基础局面','go60_arm_base');
      arm('等价局面','go60_arm_equivalent');
      arm('条件变化','go60_arm_changed');
      rate('两变式均选在候选内','go60_transfer_pair_submitted');
      rate('有效配对均最优','go60_transfer_joint','go60_transfer_pair_submitted');
      rate('变式仍选范例映射点','go60_copy_changed');
    } else if (id === 'opposition') {
      rate('多分支最佳应手','go60_policy_hits','go60_policy_total');
      const chances = measured.filter(m => m.scores.go60_policy_total > 0).flatMap(m => policyChances(m.question));
      if (chances.length) add('同分支随机命中率',(100 * mean(chances)!).toFixed(1) + '%');
    } else if (id === 'repair' && values('go60_repair_tp').length) {
      add('检出 / 误报 / 漏报',['tp','fp','fn'].map(k => sum('go60_repair_'+k)).join(' / '));
    } else if (id === 'state') {
      rate('提子差正确','go60_state_margin_hits','go60_state_total');
      rate('原棋子存活判对','go60_state_target_hits','go60_state_total');
      rate('跳过手数正确','go60_state_skip_hits','go60_state_total');
    } else if (id === 'planning') {
      arm('自由选点','go_selection');
      arm('预判反击','go_prediction');
      arm('原定续着','go_planning');
      arm('实际应对','go_followup');
    }
    const minima = values('go60_arm_minimum');
    return {id,title,count:questions.length,completed,unmeasured:observed.length-completed,
      formatFailures:measured.filter(m => !m.row.formatParseSuccess).length,
      average:mean(measured.map(m => m.row.totalScore)),
      minimumAverage:minima.length === completed ? mean(minima) : null, metrics};
  });
}
