import type { Scenario } from '@zxbench/types';
import { requireGoContract } from './contract.js';
import { GoDatasetError } from './state.js';
import { GO_DECISION_GRADER_VERSION } from './decisionScoring.js';
import { hashScenario } from '../contracts/canonicalize.js';

export function createGoDecisionScenario(value:unknown):Scenario {
  const {contract,state}=requireGoContract({go:value});
  if(contract.task.kind!=='move_selection')throw new GoDatasetError('TASK_KIND','Expected single move task');
  const board=contract.observation==='full_board'?`\n当前棋盘第9行到第1行：${JSON.stringify(state.snapshot().board)}。`:'';
  const prompt=`这是9×9围棋单步决策实验。请为当前行棋方${state.toMove}选择一手最优的合法着法。
规则身份${contract.position.rulesetId}：面积计分，贴目7.5，禁自杀，位置超级劫。非pass动作不能重现任何历史棋盘；pass不受重复禁令限制，两次连续pass结束。
坐标大写A–H、J，跳过I，A1在左下角。起始摆子${JSON.stringify(contract.position.initialStones)}，初始行棋方${contract.position.initialPlayer}。
完整真实落子历史：${JSON.stringify(contract.position.moves)}。${board}
本题${contract.task.allowPass?'允许':'禁止'}pass。
只输出一个含 move 字段的JSON对象，move 的值为你选择的大写坐标字符串（若任务允许也可为pass）；允许可选confidence（0到1）和rationale（最多4096 UTF-8字节），二者不进入动作主分。不使用markdown，不添加其他字段或颜色。
输出预算${contract.budget.perTurnMaxOutputTokens} token，只允许一次回答。`;
  const scenario:Scenario={id:`DSR-GO-MOVE-${contract.familyId}`,dimension:'dynamic_strategic_reasoning',category:contract.group,
    difficulty:'medium',language:'go',locale:'zh-CN',status:'valid',tier:'public_dev',promptTemplate:prompt,
    outputPolicy:'raw_only',grader:'go_move_selection',graderVersion:GO_DECISION_GRADER_VERSION,
    scoring:{type:'go_move_loss'},requirements:{go:contract,developmentShadow:true},scenarioVersion:'go-move-dev-1',scenarioHash:''};
  scenario.scenarioHash=hashScenario(scenario);return scenario;
}
