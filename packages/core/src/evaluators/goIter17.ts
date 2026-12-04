import type { Evaluator } from './index.js';

interface GoReference {
  boardId: string;
  values: Record<string, number>;
  lines: Record<string, string[][]>;
}

export const goIter17Evaluator: Evaluator = {
  name: 'go_iter17',
  version: '1.0.0',
  scoringAuthority: 'deterministic',
  async evaluate(scenario, output, metadata) {
    const gold = scenario.expectedAnswer as GoReference;
    const raw = output.trim();
    const ended = !metadata.incomplete && !metadata.truncated && !['length', 'error'].includes(metadata.finishReason ?? '');
    let row: { move?: string; values?: Record<string, unknown>; lines?: Record<string, unknown> } | undefined;
    if (ended) {
      const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i.exec(raw);
      try {
        const data = JSON.parse(fence?.[1] ?? raw);
        const results = data?.results;
        if (Array.isArray(results) && results.length === 1 && results[0]?.id === gold.boardId) row = results[0];
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    const options = Object.keys(gold.values);
    const best = !!row?.move && options.includes(row.move) && gold.values[row.move] === Math.max(...Object.values(gold.values));
    const correctValues = options.filter(move => row?.values?.[move] === gold.values[move]);
    const correctLines = options.filter(move => {
      const answer = row?.lines?.[move];
      return Array.isArray(answer) && gold.lines[move].some(line =>
        line.length === answer.length && line.every((coordinate, i) => coordinate === answer[i]));
    });
    const totalScore = Math.round(100 * (Number(best) + correctValues.length + correctLines.length) / (1 + 2 * options.length));
    return {
      totalScore, deterministicScore: totalScore,
      formatParseSuccess: row !== undefined, humanReviewRequired: false,
      axisScores: { go_best_move: best ? 100 : 0, go_branch_values: 100 * correctValues.length / options.length,
        go_optimal_lines: 100 * correctLines.length / options.length },
      axisEvidence: { go_best_move: 'rule', go_branch_values: 'rule', go_optimal_lines: 'rule' },
      evidence: [
        '最优落子 ' + (best ? '1 / 1' : '0 / 1'),
        '分支预测 ' + correctValues.length + ' / ' + options.length,
        '最优路线 ' + correctLines.length + ' / ' + options.length,
        ...options.filter(move => !correctValues.includes(move))
          .map(move => move + ' 分支应吃 ' + gold.values[move] + ' 子，答复为 ' +
            (Number.isInteger(row?.values?.[move]) ? row?.values?.[move] : '未提交有效数值')),
        ...options.filter(move => !correctLines.includes(move)).map(move => move + ' 未提供符合双方最优策略的路线'),
        ...(!ended ? ['模型答复未完整结束'] : !row ? ['未读到当前题的单题 JSON 答复'] : []),
      ],
    };
  },
};
