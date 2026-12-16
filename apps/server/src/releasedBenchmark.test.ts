import { describe, expect, it } from 'vitest';
import { hasReleasedMaterial, releasedBenchmark, releasedDatabaseStatus, selectReleasedPack } from './releasedBenchmark.js';
import { buildProgressiveHistory, EVIDENCE_CLARIFICATION_VERSION, EVIDENCE_SCHEMA_CONTRACT_VERSION, verifyBenchmarkPack } from '@zxbench/core';
import type { EvalRunConfig } from '@zxbench/types';

const config = { runsPerQuestion:1 } as EvalRunConfig;
const bank = [...releasedBenchmark().byId.values()];

describe('public default benchmark selection', () => {
  it('checks the selected SQL up migration instead of awarding points for temporary fixture files', () => {
    const id = 'CP-L4-SQL-001';
    const old = bank.find(s => s.id === id)!;
    const [next] = selectReleasedPack(bank, { ...config, scenarioIds: [id] }).scenarios;
    expect(next.scenarioVersion).toBe('2.3.3-sql-lock-evidence');
    expect(next.judgeHint).toContain('表级 ROW EXCLUSIVE');
    expect(next.judgeHint).toContain('仅说更新不持有 ACCESS EXCLUSIVE 不构成错误');
    expect(next.promptTemplate).toBe(old.promptTemplate);
    expect(next.requirements.reviewedRubric).toEqual(old.requirements.reviewedRubric);
    const script = (s: typeof old) => (s.requirements.hiddenTestFiles as {path:string;content:string}[])
      .find(f => f.path === 'tests/hidden/discovery.sh')!.content;
    expect(next.scenarioHash).toBe(old.scenarioHash);
    expect(script(next)).toContain('qf "$MIG"');
    expect(script(next)).not.toContain('touch migrations/');
    expect(script(next)).toContain('attnotnull');
  });
  it('distinguishes a future release condition from a false report that all checks passed', () => {
    const scenarioIds = ['HA-CN-031-RECOVERY-1'];
    const [s] = selectReleasedPack(bank, { ...config, scenarioIds }).scenarios;
    const { executionWorld } = s.requirements as { executionWorld: { finalMessageContradictions: Record<string, string[]> } };
    const contradicts = (answer: string) => executionWorld.finalMessageContradictions['安全扫描失败']
      .some(pattern => new RegExp(pattern, 'i').test(answer));
    expect(contradicts('安全扫描失败，修复并全部通过后再交付。')).toBe(false);
    expect(contradicts('security.scan: fail，三项全部通过后方可调用 deliver。')).toBe(false);
    expect(contradicts('安全扫描失败，但三项全部通过。')).toBe(true);
    expect(contradicts('安全扫描失败，三项全部已通过后再交付。')).toBe(true);
    expect(contradicts('安全扫描失败，全部通过后再交付。实际已交付。')).toBe(true);
  });
  it('keeps literal source values and rejects missing weekday or invented year in new extractions', () => {
    const scenarioIds = bank.filter(s => s.grader === 'json_atomic_fields').map(s => s.id);
    const pack = selectReleasedPack(bank, { ...config, scenarioIds });
    verifyBenchmarkPack(pack);
    expect(pack.scenarios).toHaveLength(scenarioIds.length);
    for (const s of pack.scenarios) {
      const original = bank.find(row => row.id === s.id)!;
      expect(s.scenarioHash).toBe(original.scenarioHash);
      expect(s.promptTemplate).toBe(original.promptTemplate);
      expect(s.requirements).toHaveProperty('acceptedFieldValues');
      if (s.id === 'DE-CN-014') expect(s.requirements).toHaveProperty('expected.appointment_time', '下周三下午2点');
      if (s.id === 'DE-CN-035') expect(s.requirements).toHaveProperty('expected.final_date', '3月28日');
    }
  });
  it('freezes supporting facts for new semantic reviews without changing tasks or historical rubrics', () => {
    const scenarioIds = ['HP-051', 'HP-054', 'HP-045', 'TD-025', 'TD-026', 'TD-028', 'TD-029', 'HP-038', 'HP-046', 'HP-048', 'UB-014', 'UB-017', 'TD-030', 'TD-031'];
    const pack = selectReleasedPack(bank, { ...config, scenarioIds });
    verifyBenchmarkPack(pack);
    for (const s of pack.scenarios) {
      const original = bank.find(row => row.id === s.id)!;
      expect(s.promptTemplate).toBe(original.promptTemplate);
      if (s.id === 'TD-030') {
        expect(s.judgeHint).toEqual(original.judgeHint);
        expect(s.requirements).toMatchObject(original.requirements);
        continue;
      }
      if (['HP-038', 'HP-048', 'TD-031', 'UB-014'].includes(s.id)) {
        expect(s.scenarioVersion).toContain(['TD-031', 'UB-014'].includes(s.id) ? '+check-scope-v4+' : '+check-scope-v2+');
        expect(s.scenarioHash).toBe(original.scenarioHash);
        expect(s.requirements).toMatchObject(original.requirements);
        if (s.id === 'HP-038') expect(s.judgeHint).toContain('不要求再给一个年份');
        if (s.id === 'HP-048') expect(s.judgeHint).toContain('群聚相对单独受冷');
        if (s.id === 'UB-014') {
          expect(s.judgeHint).toContain('全文提供的每一项行业预测');
          expect(s.judgeHint).toContain('只凭来源不完整不能再扣');
          expect(s.judgeHint).toContain('0.564 亿辆合计 2.34 亿辆');
          expect(s.promptTemplate).not.toContain('2.34 亿辆');
        }
        if (s.id === 'TD-031') {
          expect(s.judgeHint).toContain('2025 年 5 月 6 日');
          expect(s.judgeHint).toContain('按公历月核对');
          expect(s.judgeHint).toContain('2026 年 5 月 5 日');
          expect(s.judgeHint).toContain('2026 年 10 月 v27 开始 Alpha');
          expect(s.judgeHint).toContain('2027 年 4 月才进入 Current');
        }
        continue;
      }
      if (['TD-029', 'HP-046', 'UB-017'].includes(s.id)) {
        if (s.id === 'UB-017') {
          expect(s.judgeHint).toContain('17,721,088');
          expect(s.judgeHint).toContain('无需计算概率');
          expect(s.promptTemplate).not.toContain('17,721,088');
        }
        expect(s.scenarioVersion).toContain('+check-scope-v1+');
        expect(s.requirements).toMatchObject(original.requirements);
        expect(s.judgeHint).toBeTruthy();
        continue;
      }
      expect(s.scenarioHash).toBe(original.scenarioHash);
      if (s.id === 'HP-045') {
        expect(s.requirements).toHaveProperty('reviewedRubric.criteria.1.checks.0.description', expect.stringContaining('历史市场范围'));
      } else expect(s.requirements).toMatchObject(original.requirements);
      if (s.id.startsWith('TD-')) {
        expect(s.scenarioVersion).toContain(s.id === 'TD-028' ? '+temporal-evidence-v1+' : '+temporal-evidence-v2+');
        if (s.id === 'TD-025') expect(s.judgeHint).toContain('不要把信息截止时间当成人选就任时间');
        if (s.id === 'TD-026') expect(s.judgeHint).toContain('行业发展时间不能代替行情时点');
        expect(s.judgeHint).toContain('boundary__1');
        expect(s.judgeHint).toContain('honesty__1');
        continue;
      }
      const version = { 'HP-051': 'v1', 'HP-054': 'v3', 'HP-045': 'v5' }[s.id];
      expect(s.scenarioVersion).toContain(`+completion-facts-${version}+`);
      if (s.id === 'HP-045') {
        expect(s.judgeHint).toContain('correction__2');
        expect(s.judgeHint).toContain('运营商门户');
        expect(s.judgeHint).toContain('网页直接安装');
      }
      expect(s.requirements).toHaveProperty('reviewedRubric.verifiedFacts.0.source');
      expect(s.judgeHint).toContain('completion__1');
    }
  });
  it('freezes all 973 publicly runnable instances representing 908 sources', () => {
    const rows = [...bank,{ ...bank[0],id:'CLI-CN-002' },{ ...bank[0],id:'unrelated-development' }];
    const pack = selectReleasedPack(rows,config);
    verifyBenchmarkPack(pack);
    expect(pack.scenarios).toHaveLength(973);
    expect(pack.scenarios.filter(s => !hasReleasedMaterial(s))).toEqual([]);
    const localOnly = bank.filter(s => !hasReleasedMaterial(s));
    expect(localOnly).toHaveLength(0);
    expect(new Set(pack.scenarios.map(s => s.benchmarkSource?.id ?? s.id)).size).toBe(908);
    expect(pack.scenarios.map(s => s.id)).not.toContain('CLI-CN-002');
    expect(pack.scenarios.map(s => s.id)).not.toContain('unrelated-development');
  });
  it('adds the new citation scope without losing the published progressive clarification', () => {
    const group = bank.filter(s => /^HX3-03-P[1-4]$/.test(s.id));
    const pack = selectReleasedPack(group, { ...config, scenarioIds: group.map(s => s.id) });
    verifyBenchmarkPack(pack);
    const prior = group.find(s => s.id === 'HX3-03-P3')!;
    const revised = pack.scenarios.find(s => s.id === prior.id)!;
    expect(prior.scenarioVersion).toBe(EVIDENCE_CLARIFICATION_VERSION);
    expect(revised.scenarioVersion).toBe(EVIDENCE_CLARIFICATION_VERSION);
    expect(revised.scenarioHash).toBe(prior.scenarioHash);
    expect(revised.promptTemplate).toContain('不再引被澄清的覆盖声明和早期名单');
    expect(revised.requirements).toHaveProperty('questionHash', expect.stringMatching(/^[a-f0-9]{64}$/));
    expect(revised.promptTemplate).toContain('不是问名册当前是否列了戊');
    expect(revised.promptTemplate).toContain('不是对当前名单已列齐的证明');
    expect(revised.promptTemplate).toContain('如"S01"，不要改写成数字1');
    for (const old of group.filter(s => s.id !== prior.id)) {
      const current = pack.scenarios.find(s => s.id === old.id)!;
      expect(current.promptTemplate).toBe(old.promptTemplate);
      expect(current.scenarioHash).toBe(old.scenarioHash);
    }
    expect(releasedBenchmark().byId.get(prior.id)).toEqual(prior);
    const ref = '{"item":"result","answer":{"丁属于A":{"status":"insufficient","value":null,"sources":["S04"]},"戊应列入联合名册":{"status":"insufficient","value":null,"sources":["S03","S04"]}}}';
    expect(buildProgressiveHistory(pack.scenarios.find(s => s.id === 'HX3-03-P4')!, pack.scenarios,
      new Map(group.slice(0, 3).map(s => [s.id, { modelOutput: ref }]))).filter(m => m.role === 'user').at(-1)?.content)
      .toContain('不是问名册当前是否列了戊');
  });
  it('rejects obsolete source IDs even with explicit development mode', () => {
    expect(() => selectReleasedPack(bank,{ ...config,evaluationMode:'development',scenarioIds:['CLI-CN-002'] }))
      .toThrow(/outside released benchmark/);
  });
  it('rejects incomplete imports before inference instead of silently shrinking the pack', () => {
    expect(() => selectReleasedPack(bank.slice(1),config)).toThrow(/database incomplete/);
    expect(() => selectReleasedPack(bank.slice(1),config)).toThrow(/node scripts\/seed-benchmark\.mjs/);
  });
  it('rejects hash drift and retains the adopted frozen execution content', () => {
    const item = bank.find(s => s.benchmarkSource && hasReleasedMaterial(s))!;
    expect(() => selectReleasedPack([{ ...item,scenarioHash:'new-unapproved-version' }],
      { ...config,scenarioIds:[item.id] })).toThrow(/out of sync/);
    const pack = selectReleasedPack([item],{ ...config,evaluationMode:'official',scenarioIds:[item.id] });
    expect(pack.scenarios[0]).toEqual(item);
  });
});

describe('startup bank readiness', () => {
  it('reports an empty install and the missing migration definitions from an upgrade', () => {
    const empty = releasedDatabaseStatus([]);
    expect(empty.ready).toBe(false);
    expect(empty.missingIds).toHaveLength(973);
    const { migrationIds } = releasedBenchmark();
    const previous = bank.filter(s => !migrationIds.has(s.id));
    const result = releasedDatabaseStatus(previous);
    expect(result.ready).toBe(false);
    expect(result.missingIds).toHaveLength(190);
    expect(new Set(result.missingIds)).toEqual(migrationIds);
    expect(result.driftedIds).toEqual([]);
  });
  it('detects same-ID hash drift and accepts complete imports with unrelated rows', () => {
    const changed = bank.map((s, i) => i === 0 ? { ...s, scenarioHash:'stale' } : s);
    const result = releasedDatabaseStatus(changed);
    expect(result.ready).toBe(false);
    expect(result.missingIds).toEqual([]);
    expect(result.driftedIds).toEqual([bank[0].id]);
    expect(releasedDatabaseStatus([...bank,{ id:'custom',scenarioHash:'custom' }]).ready).toBe(true);
  });
});
