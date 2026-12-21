import {describe, expect, it} from 'vitest';
import type {Scenario, ModelResponse} from '@zxbench/types';
import {evaluateWorldTrace} from './worldTrace.js';

const all = ['world_required_0','world_state_0','world_call_errors','world_final_message','world_final_any_0','world_completion'];
const point = (id:string, weight:number, facts=all) => ({id, weight, description:id, all:facts});
function assess(points:ReturnType<typeof point>[], changes:Record<string,unknown>={}, version='workflow-checkpoints-v2') {
  const scenario = {id:'diagnostic-control',requirements:{executionWorld:{
    initialState:{done:false},tools:[],scoreMode:'strict',requiredCalls:[{tool:'work'}],
    expectedState:[{path:'done',equals:true}],finalMessageMustContainAny:[['完成','已办妥']],
    checkpointRubric:{version,safetyCriteria:[],checkpoints:points},
  }}} as unknown as Scenario;
  const response = {finishReason:'stop',executionWorld:{initialState:{done:false},finalState:{done:true},
    events:[{tool:'work',args:{},ok:true}],turns:[],finalMessage:'已完成',turnErrors:[],elapsedMs:1,
    terminationReason:'completed',...changes}} as unknown as ModelResponse;
  return evaluateWorldTrace(scenario,response);
}

describe('V2 workflow diagnostic denominator', () => {
  const r2 = [point('evidence',10,['world_required_0']),point('decision',15,['world_required_0']),
    point('write',15,['world_state_0']),point('deliver',60)];
  it('includes deliver when there is no explicit complete checkpoint', () => {
    for (const finalMessage of ['已完成','已办妥']) {
      const result = assess(r2,{finalMessage});
      expect(result.totalScore).toBe(100);
      expect(result.axisScores).toEqual({task_result:100,business_progress:100,delivery_protocol:100,safety_compliance:100});
    }
  });
  it('preserves failed delivery and partial checkpoint credit', () => {
    for (const [changes, value] of [[{finalMessage:''},40],[{finalState:{done:false}},25],[{events:[],finalState:{done:false}},0]] as const) {
      const result = assess(r2,changes);
      expect(result.axisScores).toMatchObject({task_result:value,business_progress:value,delivery_protocol:0});
      expect(result.totalScore).toBe(value);
      expect(result.deterministicScore).toBe(value);
    }
  });
  it('uses the actual sum of non-completion weights, including the old 80-point case', () => {
    for (const available of [1,40,63,80]) {
      const points = [point('work',available,['world_required_0']),point('complete',100-available)];
      const result = assess(points,{finalMessage:''});
      expect(result.totalScore).toBe(available);
      expect(result.axisScores?.business_progress).toBe(100);
      expect(assess(points).axisScores?.business_progress).toBe(100);
    }
    const fraction = assess([point('work',17,['world_required_0']),point('state',43,['world_state_0']),point('complete',40)],{finalState:{done:false}});
    expect(fraction.axisScores?.business_progress).toBeCloseTo(100*17/60,10);
    expect(fraction.totalScore).toBe(17);
  });
  it('marks an absent diagnostic denominator unmeasured without changing the task score', () => {
    for (const finalMessage of ['','完成']) {
      const result = assess([point('complete',100)],{finalMessage});
      expect(result.axisScores).not.toHaveProperty('business_progress');
      expect(result.axisEvidence).toMatchObject({task_result:'verified',business_progress:'unmeasured'});
      expect(result.totalScore).toBe(finalMessage ? 100 : 0);
    }
  });
  it('retains V1 output and rejects invalid rubrics', () => {
    expect(assess(r2,{},'workflow-checkpoints-v1').axisScores).toEqual({task_result:100});
    expect(()=>assess([point('work',0),point('complete',100)])).toThrow('INVALID_CHECKPOINT_EVIDENCE');
    expect(()=>assess([point('work',35)])).toThrow('INVALID_CHECKPOINT_RUBRIC');
  });
});
