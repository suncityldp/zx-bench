import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BenchmarkPack, OutputMetadata, Scenario } from '@zxbench/types';
import { goSix60Evaluator, type runGoSix60 } from './goSix60.js';
import { goSixDiagnosticEvaluator as diagnostic } from './goSixDiagnostic.js';

type Reference = Parameters<typeof runGoSix60>[1];
type Arm = Reference['arms'][number];
const pack = JSON.parse(readFileSync(new URL('../../../../data/pilots/dsr-go-v1/six60-pack.json', import.meta.url), 'utf8')) as BenchmarkPack;
const questions = pack.scenarios.filter(s => s.grader === 'go_six');
const metadata = { finishReason: 'stop', truncated: false, incomplete: false } as OutputMetadata;
const ref = (s: Scenario) => s.expectedAnswer as Reference;
const question = (suffix: string) => questions.find(s => s.id.endsWith(suffix))!;
const highest = (table: Arm['values']) => Object.keys(table).find(k =>
  table[k] === Math.max(...Object.values(table).filter((v): v is number => v !== null)))!;
function optimal(arm: Arm) {
  if (arm.expected && 'flawed_attacks' in arm.expected) {
    const { flawed_attacks, repairs, refutations } = arm.expected;
    const first = (map: Record<string, string[]>) => Object.fromEntries(flawed_attacks.map(k => [k, map[k][0]]));
    return { flawed_attacks, repairs: first(repairs), refutations: first(refutations) };
  }
  if (arm.expected) return arm.expected;
  if (arm.policyReplies) return { replies: Object.fromEntries(Object.entries(arm.policyReplies).map(([k,v]) => [k, highest(v)])) };
  return { move: highest(arm.values) };
}
function trace(s: Scenario) {
  return { protocol: 'go-six-60-v3', turns: ref(s).arms.map(a => ({
    name: a.name, finished: true, content: JSON.stringify(optimal(a)),
  })) };
}
const evaluate = (s: Scenario, t = trace(s), meta = metadata) => diagnostic.evaluate(s, JSON.stringify(t), meta);
const legacy = (s: Scenario, t = trace(s), meta = metadata) => goSix60Evaluator.evaluate(s, JSON.stringify(t), meta);
const repair = question('repair-v4-01'), state = question('state-v6-01'), goal = question('goal-01-r2');
const transfer = question('transfer-03-r7'), policy = question('opposition-01-r9');

describe('go_six diagnostic on the frozen six60 pack', () => {
  it('measures the shortcut of copying a mapped example without inspecting either target board', async () => {
    const mapped = questions.filter(q=>q.category==='go60_transfer' && q.id.endsWith('-r7'));
    expect(mapped).toHaveLength(8);
    for (const q of mapped) {
      const t=trace(q);
      for (const i of [1,2]) {
        const source=ref(q).arms[i].prompt.split('待决局面')[0];
        const move=source.match(/首选 (\w\d)/)![1];
        const lookup=JSON.parse(source.match(/对应关系为 (\{.*?\})/)![1]);
        t.turns[i].content=JSON.stringify({move:lookup[move]});
      }
      const metrics=(await evaluate(q,t)).axisScores!;
      expect(metrics).toMatchObject({go60_arm_equivalent:100,go60_transfer_joint:0,
        go60_transfer_pair_submitted:1,go60_copy_changed:1});
      expect(metrics.go60_arm_changed).toBeLessThan(100);
    }
  });
  it('keeps each reference optimum and all tied choices at full credit', async () => {
    expect(questions).toHaveLength(50);
    let arms = 0, mappings = 0, branches = 0;
    for (const s of questions) {
      const n = ref(s).arms.length, t = trace(s);
      arms += n;
      expect((await legacy(s)).totalScore, s.id).toBe(100);
      const r = await evaluate(s, t);
      expect(r, s.id).toMatchObject({ totalScore: 100, deterministicScore: 100, formatParseSuccess: true,
        axisScores: { go60_valid_arms: n, go60_expected_arms: n, go60_arm_mean: 100, go60_arm_minimum: 100 } });
      if (r.axisScores?.go60_copy_changed !== undefined) {
        mappings++;
        expect(r.axisScores.go60_copy_changed).toBe(0);
      }
      branches += r.axisScores?.go60_policy_total ?? 0;
      for (const [i,a] of ref(s).arms.entries()) {
        expect(r.axisScores?.['go60_arm_' + a.name]).toBe(100);
        if (a.values) for (const [move, value] of Object.entries(a.values)) {
          if (value !== a.values[highest(a.values)]) continue;
          t.turns[i].content = JSON.stringify({move: move.toLowerCase()});
          expect((await evaluate(s,t)).totalScore, s.id).toBe(100);
        }
        const answer = JSON.parse(t.turns[i].content);
        for (const [attack, table] of Object.entries(a.policyReplies ?? {})) {
          for (const [move,value] of Object.entries(table)) {
            if (value !== table[highest(table)]) continue;
            answer.replies[attack] = move;
            t.turns[i].content = JSON.stringify(answer);
            expect((await evaluate(s,t)).totalScore, s.id).toBe(100);
          }
        }
        if (a.expected && 'flawed_attacks' in a.expected) for (const field of ['repairs','refutations'] as const) {
          for (const [attack,choices] of Object.entries(a.expected[field])) for (const move of choices) {
            answer[field][attack] = move;
            t.turns[i].content = JSON.stringify(answer);
            expect((await evaluate(s,t)).totalScore, s.id).toBe(100);
          }
        }
      }
    }
    expect({ arms, mappings, branches }).toEqual({ arms: 100, mappings: 8, branches: 30 });
  });

  it('rejects a clean bill of health contradicted by submitted corrections', async () => {
    const t = trace(repair);
    for (const turn of t.turns) turn.content = JSON.stringify({ ...JSON.parse(turn.content), flawed_attacks: [] });
    expect(await legacy(repair,t)).toMatchObject({ totalScore: 40, formatParseSuccess: true });
    const r = await evaluate(repair,t);
    expect(r).toMatchObject({ totalScore: 0, formatParseSuccess: false, axisScores: { go60_valid_arms: 0 } });
    expect(r.axisScores?.go60_repair_tp).toBeUndefined();
  });

  it('scores only matching repair branches and counts false positives and omissions', async () => {
    const t = trace(repair);
    t.turns[0].content = '{"flawed_attacks":["f2"],"refutations":{"F2":"g4"},"repairs":{"f2":"g4"}}';
    expect(await evaluate(repair,t)).toMatchObject({ totalScore: 50, formatParseSuccess: true,
      axisScores: { go60_repair_tp: 2, go60_repair_fp: 1, go60_repair_fn: 1 } });
    for (const content of ['{}', '{"flawed_attacks":["F1"],"refutations":{"F1":"F2","F2":"G4"},"repairs":{"F1":"G4"}}',
      '{"flawed_attacks":["F1","f1"],"refutations":{"F1":"F2"},"repairs":{"F1":"G4"}}',
      '{"flawed_attacks":["J9"],"refutations":{"J9":"F2"},"repairs":{"J9":"G4"}}']) {
      t.turns[0].content = content;
      expect(await evaluate(repair,t)).toMatchObject({ totalScore: 50, formatParseSuccess: false,
        axisScores: { go60_repair_tp: 2, go60_repair_fp: 0, go60_repair_fn: 0, go60_valid_arms: 1 } });
    }
  });

  it('does not coerce integers or count bad state timelines as observations', async () => {
    const t = trace(state), a = JSON.parse(t.turns[0].content);
    for (const patch of [{base_margin:[a.base_margin]}, {base_margin:String(a.base_margin)},
      {margins:{...a.margins,I1:null}}, {margins:{...a.margins,I7:1}}, {skipped_counts:{...a.skipped_counts,I2:-1}},
      {skipped_counts:{I1:0}}, {survives_target:['I1','I1']}, {survives_target:['I9']}, {survives_target:['I2','I1','I4']}]) {
      t.turns[0].content = JSON.stringify({...a, ...patch});
      if ('base_margin' in patch) expect((await legacy(state,t)).totalScore).toBe(100);
      expect(await evaluate(state,t)).toMatchObject({ totalScore: 50, formatParseSuccess: false,
        axisScores: { go60_arm_cf_a: 0, go60_arm_cf_b: 100, go60_state_margin_hits: 6, go60_state_skip_hits: 6, go60_state_total: 6 } });
    }
    t.turns[0].content = JSON.stringify({...a, margins:{...a.margins, I1:999}});
    expect(await evaluate(state,t)).toMatchObject({ totalScore:97.5, formatParseSuccess:true,
      axisScores:{go60_state_margin_hits:11, go60_state_skip_hits:12, go60_state_total:12} });
  });

  it('normalizes one fenced JSON answer and rejects duplicate, extra, or ambiguous answers', async () => {
    const t = trace(goal);
    t.turns[0].content = '\x60\x60\x60json\n{"move":"c3"}\n\x60\x60\x60';
    expect(await evaluate(goal,t)).toMatchObject({ totalScore: 100, formatParseSuccess: true });
    for (const content of ['{"move":"C3","move":"B3"}','{"move":"B3","mo\\u0076e":"C3"}',
      '{"move":"C3"} {"move":"A3"}', '选 A3。{"move":"C3"}', '{"move":"C3","alt":"B7"}', '{"move":"I1"}']) {
      t.turns[0].content = content;
      expect(await evaluate(goal,t)).toMatchObject({ totalScore: 50, formatParseSuccess: false,
        axisScores: { go60_valid_arms: 1, go60_expected_arms: 2, go60_arm_opportunity: 100, go60_arm_guarantee: 0 } });
    }
  });

  it('preserves conditional transfer evidence even when the base move is wrong', async () => {
    const t = trace(transfer);
    t.turns[0].content = '{"move":"D9"}';
    expect((await legacy(transfer,t)).totalScore).toBe(0);
    expect(await evaluate(transfer,t)).toMatchObject({ totalScore: 66.67, formatParseSuccess: true,
      axisScores:{go60_arm_minimum:0, go60_arm_base:0, go60_arm_equivalent:100, go60_arm_changed:100, go60_copy_changed:0, go60_transfer_joint:1} });
    t.turns[2].content = '{"move":"F3"}';
    expect((await evaluate(transfer,t)).axisScores).toMatchObject({go60_copy_changed:1,go60_transfer_joint:0});
    t.turns[2].content = '{"move":"J9"}';
    expect((await evaluate(transfer,t)).axisScores?.go60_copy_changed).toBeUndefined();
    t.turns[2].content = '{}';
    expect((await evaluate(transfer,t)).axisScores?.go60_copy_changed).toBeUndefined();
    expect((await evaluate(transfer,t)).axisScores?.go60_transfer_joint).toBe(0);
    expect((await evaluate(transfer,t)).axisScores?.go60_transfer_pair_submitted).toBe(0);
  });

  it('scores multiple legal policy replies and rejects missing, extra or case-colliding keys', async () => {
    const t = trace(policy);
    t.turns[0].content = '{"replies":{"a4":"c6","c6":"D5","D5":"B9"}}';
    expect(await evaluate(policy,t)).toMatchObject({totalScore:66.67, formatParseSuccess:true,
      axisScores:{go60_policy_hits:2, go60_policy_total:3}});
    for (const replies of [{A4:'A8'}, {A4:'A8',C6:'A4',D5:'C6',A8:'C6'}, {A4:'A8',a4:'C6',C6:'A4',D5:'C6'}]) {
      t.turns[0].content = JSON.stringify({replies});
      expect(await evaluate(policy,t)).toMatchObject({totalScore:0, formatParseSuccess:false});
    }
  });

  it('separates incomplete or inconsistent traces from invalid model answers', async () => {
    const t = trace(goal), [a,b] = t.turns;
    const extra = {...t,turns:[a,b,a]};
    expect(await legacy(goal,extra)).toMatchObject({totalScore:100,formatParseSuccess:false});
    for (const turns of [extra.turns,[a],[b,a],[a,a],[a,{...b,finished:false}],[a,{...b,finished:'true'}]]) {
      const r = await diagnostic.evaluate(goal,JSON.stringify({...t,turns}),metadata);
      expect(r).toMatchObject({ totalScore:0,formatParseSuccess:false,axisScores:{go60_valid_arms:0} });
      expect(r.evidence?.[0]).toContain('GRADING_UNAVAILABLE');
    }
    for (const s of [state,repair]) {
      expect((await legacy(s,trace(s),{...metadata,truncated:true})).totalScore).toBe(100);
      for (const patch of [{truncated:true},{incomplete:true},{finishReason:'length' as const}]) {
        const r = await evaluate(s,trace(s),{...metadata,...patch});
        expect(r).toMatchObject({ totalScore:0,formatParseSuccess:false });
        expect(r.evidence?.[0]).toContain('GRADING_UNAVAILABLE');
      }
    }
  });
});
