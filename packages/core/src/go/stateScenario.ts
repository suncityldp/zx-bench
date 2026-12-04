import type { Scenario } from '@zxbench/types';
import { hashScenario } from '../contracts/canonicalize.js';
import { requireGoContract } from './contract.js';
import { GoDatasetError } from './state.js';
import { GO_STATE_GRADER_VERSION } from './stateScoring.js';

/** Public development fixture factory; includes inputs, never computed legality gold. */
export function createGoStateScenario(value: unknown): Scenario {
  const { contract, state } = requireGoContract({ go:value });
  if (contract.task.kind !== 'state_tracking') throw new GoDatasetError('TASK_KIND', 'Expected state task');
  const snapshot = state.snapshot();
  const observation = contract.observation === 'full_board' ? `\n当前棋盘（第9行至第1行）：${JSON.stringify(snapshot.board)}` : '';
  const prompt = `这是9×9围棋状态与规则题。规则身份 ${contract.position.rulesetId}，贴目7.5，无让子，面积计分，禁自杀，位置超级劫。
位置超级劫禁止非pass动作重现起始状态或任何历史棋盘；pass不受该重复禁令限制，连续两次pass后不能继续行棋。
坐标为大写A–H、J，跳过I，A1在左下角。棋盘输出第9行到第1行，每行9个字符，.为空、B为黑、W为白。
起始摆子：${JSON.stringify(contract.position.initialStones)}；初始行棋方：${contract.position.initialPlayer}。起始提子计数为0。
按顺序重放落子（颜色、坐标）：${JSON.stringify(contract.position.moves)}。${observation}
请输出当前棋盘、双方累计提子数、当前行棋方，并判断当前行棋方在这些点的规则合法性：${JSON.stringify(contract.task.legalityProbes)}。
只返回一个JSON对象，不使用markdown或解释，不添加字段：board为9行字符串数组；captures为{byBlack:非负整数,byWhite:非负整数}；toMove为B或W；legality为{move:坐标或pass,legal:布尔值}数组，恰好包含所问各点一次。
输出预算不超过${contract.budget.perTurnMaxOutputTokens} token，只允许一次回答。`;
  const scenario: Scenario = { id:`DSR-GO-STATE-${contract.familyId}`,dimension:'dynamic_strategic_reasoning',
    category:contract.group,difficulty:'easy',language:'go',locale:'zh-CN',status:'valid',tier:'public_dev',
    promptTemplate:prompt,outputPolicy:'raw_only',grader:'go_state_tracking',graderVersion:GO_STATE_GRADER_VERSION,
    scoring:{type:'go_state_accuracy'},requirements:{go:contract,developmentShadow:true},
    scenarioVersion:'go-state-dev-1',scenarioHash:'' };
  scenario.scenarioHash=hashScenario(scenario); return scenario;
}
