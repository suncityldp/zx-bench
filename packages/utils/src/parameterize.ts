import type { Scenario, ParameterizedScenario, ParameterVariable } from '@zxbench/types';
import { createSeededRng } from './stats.js';

/** 中文常见人名 */
const CN_NAMES = ['张伟', '李娜', '王芳', '刘洋', '陈静', '杨磊', '赵敏', '黄强', '周涛', '吴婷'];
/** 公司名 */
const CN_COMPANIES = ['星辰科技', '云帆信息', '锐思数据', '博远软件', '恒通网络', '智汇系统', '明道技术'];

const escapeRegExp = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 生成参数化变量 */
export function generateParameterVariable(
  type: ParameterVariable['type'],
  name: string,
  seed?: string,
  excludeValues: readonly string[] = [],
): ParameterVariable {
  const pool = type === 'person_name' ? CN_NAMES
    : type === 'company_name' ? CN_COMPANIES
    : type === 'date' ? ['2026-03-15', '2026-06-21', '2026-09-10', '2026-12-05', '2027-01-18', '2027-04-22', '2027-07-30', '2027-10-14']
    : type === 'city_name' ? ['北京', '上海', '广州', '深圳', '杭州', '成都', '武汉', '南京']
    : type === 'color' ? ['红色', '蓝色', '绿色', '黄色', '紫色']
    : ['样本甲', '样本乙', '样本丙', '样本丁'];

  const rng = seed !== undefined ? createSeededRng(JSON.stringify([seed, type, name])) : Math.random;
  const seededInt = (min: number, max?: number) =>
    max === undefined ? Math.floor(rng() * min) : Math.floor(rng() * (max - min + 1)) + min;

  let value: string | number;

  if (type === 'number') {
    let candidate = seededInt(100, 999999);
    let guard = 0;
    while (excludeValues.includes(String(candidate)) && guard++ < 16) {
      candidate = seededInt(100, 999999);
    }
    value = candidate;
  } else if (type === 'id') {
    let candidate = `ID-${seededInt(10000, 999999)}`;
    let guard = 0;
    while (excludeValues.includes(candidate) && guard++ < 16) {
      candidate = `ID-${seededInt(10000, 999999)}`;
    }
    value = candidate;
  } else {
    const excludeSet = new Set(excludeValues);
    const available = pool.filter((item) => !excludeSet.has(item));
    const pickPool = available.length > 0 ? available : pool;
    const idx = seededInt(Math.max(pickPool.length, 1));
    value = pickPool[idx] || pickPool[0] || 'unknown';
  }

  return { name, type, generator: `builtin_${type}`, value };
}

/** 实例化参数化题目 */
export function instantiateScenario(scenario: Scenario, seed?: string): ParameterizedScenario {
  const variables: Record<string, ParameterVariable> = {};
  const usedByType = new Map<string, string[]>();
  let instantiatedPrompt = scenario.promptTemplate;

  // 解析 {{variable:type}} 模式
  const varPattern = /\{\{(\w+):(\w+)\}\}/g;
  let match: RegExpExecArray | null;

  while ((match = varPattern.exec(scenario.promptTemplate)) !== null) {
    const [fullMatch, varName, varType] = match;
    if (!variables[varName]) {
      const varSeed = seed !== undefined ? JSON.stringify([seed, varName]) : undefined;
      const used = usedByType.get(varType) ?? [];
      const generated = generateParameterVariable(varType as ParameterVariable['type'], varName, varSeed, used);
      variables[varName] = generated;
      used.push(String(generated.value));
      usedByType.set(varType, used);
    }
    const replacement = String(variables[varName].value);
    instantiatedPrompt = instantiatedPrompt.replace(fullMatch, () => replacement);
  }

  for (const [varName, variable] of Object.entries(variables)) {
    const escapedName = escapeRegExp(varName);
    const replacement = String(variable.value);
    instantiatedPrompt = instantiatedPrompt.replace(new RegExp(`\\{\\{\\s*${escapedName}\\s*\\}\\}`, 'g'), () => replacement);
  }

  // 也处理已有的 promptVariables
  if (scenario.promptVariables) {
    for (const [key, val] of Object.entries(scenario.promptVariables)) {
      const escapedKey = escapeRegExp(key);
      const replacement = String(val);
      instantiatedPrompt = instantiatedPrompt.replace(new RegExp(`\\{\\{${escapedKey}\\}\\}`, 'g'), () => replacement);
    }
  }

  return {
    template: scenario,
    variables,
    instantiatedPrompt,
    instantiationSeed: seed ?? '',
  };
}
