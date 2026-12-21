import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { OutputMetadata, Scenario } from '@zxbench/types';
import { getJudgeWeights } from '../scoring.js';
import { instructionChecklistEvaluator } from './instructionChecklist.js';

const bank = JSON.parse(readFileSync(new URL('./instructionChecklistV6.fixture.json', import.meta.url), 'utf8')) as Scenario[];
const byId = (id: string) => bank.find(s => s.id === 'IF-CN-' + id)!;
const grade = (id: string, markdown: string) => instructionChecklistEvaluator.evaluate(byId(id), markdown, {} as OutputMetadata);
const criterion = async (id: string, output: string, key: string) =>
  (await grade(id, output)).criterionResults?.find(c => c.id === key)?.status;
const fence = String.fromCharCode(96).repeat(3);

describe('reviewed instruction contracts', () => {
  it('checks every feature list and keeps the final numbered list terminal', async () => {
    const output = ['# 更新说明', ...['记录', '校验', '归档'].map(title => '## ' + title + '\n\n- 甲\n- 乙\n- 丙'),
      '## 新旧版本对比\n\n| 旧版 | 新版 |\n| --- | --- |', '## 升级步骤\n\n1. 准备\n\n2. 校验\n3. 应用\n4. 测试'].join('\n\n');
    expect(await criterion('002', output, 'c3')).toBe('pass');
    expect(await criterion('002', output, 'c5')).toBe('pass');
    expect(await criterion('002', output.replace('- 丙', '3. 丙'), 'c3')).toBe('fail');
    expect(await criterion('002', output + '\n\n感谢使用。', 'c5')).toBe('fail');
    expect(await criterion('002', output + '\n\n' + fence + '\n摘要\n' + fence, 'c5')).toBe('fail');
  });

  it('accepts additional valid JSON examples and rejects malformed JSON or a short parameter table', async () => {
    const row = '| 状态 | 整数 | 是 | 当前状态 |';
    const output = ['# 接口文档', '## 接口描述\n\n读取状态。',
      fence + 'json\n{"id":1}\n' + fence,
      '| 字段名 | 类型 | 必填 | 说明 |\n| --- | --- | --- | --- |\n' + Array(5).fill(row).join('\n'),
      fence + 'bash\ncurl https://example.invalid/status\n' + fence,
      fence + 'json\n{"status":200}\n' + fence].join('\n\n');
    expect((await grade('007', output)).totalScore).toBe(100);
    expect(await criterion('007', output.replace('{"id":1}', '{"id":}'), 'json')).toBe('fail');
    expect(await criterion('007', output.replace(row + '\n', ''), 'table')).toBe('fail');
    expect(await criterion('007', output.replace('curl ', 'echo '), 'curl')).toBe('fail');
  });

  it('accepts ordinary Markdown spacing and counts ordered and unordered items in their own section', async () => {
    const output = ['周报日期：2026年11月27日', '## 本周完成\n\n- 甲\n- 乙\n- 丙\n- 丁',
      '**下周计划：**\n\n1. 一\n2. 二\n3. 三', '风险项\n\n- 风险甲\n- 风险乙'].join('\r\n\r\n');
    expect((await grade('021', output)).totalScore).toBe(100);
    expect(await criterion('021', output.replace('\n- 丁', ''), 'section-1')).toBe('fail');
    expect(await criterion('021', output.replace('风险乙', '甲'.repeat(31)), 'section-3')).toBe('fail');
  });

  it('requires ten non-punctuation characters every sentence and real adjacent links', async () => {
    const output = '敏而好学，不耻下问以学。\n学而不惑，贵在疑而好问。\n问以决疑，笃行而后致知。\n知行并进，贵在学以践行。\n行远自迩，终能学有所成。';
    expect((await grade('028', output)).totalScore).toBe(100);
    expect(await criterion('028', output.replace('敏而', '聪敏而'), 'chain')).toBe('fail');
    expect(await criterion('028', output.replace('问以决疑', '思以决疑'), 'chain')).toBe('fail');
  });

  it('excludes the title from the three paragraphs and attaches a list to the second paragraph', async () => {
    const output = ['# 新产品亮相', '我们很高兴介绍本次创新。', '下面是创新功能。',
      '- 甲\n- 乙\n- 丙', '感谢大家。'].join('\n\n');
    expect(await criterion('030', output, 'body')).toBe('pass');
    expect(await criterion('030', output + '\n\n欢迎了解。', 'body')).toBe('fail');
    expect(await criterion('030', output.replace('- 丙\n', ''), 'body')).toBe('fail');
    expect(await criterion('030', output.replace('新产品亮相', '产品发布'), 'title')).toBe('fail');
  });

  it('uses deterministic grading only where the published checklist opts in', () => {
    for (const id of ['002', '007', '021', '028', '030']) {
      const s = byId(id);
      expect(getJudgeWeights(s.dimension, s.grader, s.scoring)).toEqual({ deterministic: 1, judge: 0 });
    }
    const old = byId('039');
    expect(getJudgeWeights(old.dimension, old.grader, old.scoring)).toEqual({ deterministic: .5, judge: .5 });
  });
});
