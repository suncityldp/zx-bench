import { describe, expect, it } from 'vitest';
import { summarizeCalibrationPilot as summarize, type PilotUnit } from './calibrationPilot.js';

const first: PilotUnit = {
  sourceId:'s', configId:'c', baseFamilyId:'A', familyId:'f', attempt:1,
  generationIds:['response'], httpCallIds:['request'], toolCallIds:['tool'],
  measured:true, completeSuccess:false, toolCalls:1,
};

describe('calibration pilot evidence accounting', () => {
  it('counts first attempts and physical calls, including out-of-order regrading', () => {
    const result = summarize([first], [{...first,attempt:2,completeSuccess:true},first]);
    expect(result).toMatchObject({complete:true, familyBalancedSuccess:0, repeatAttempts:1,
      uniqueGenerations:1, actualHttpCalls:1, toolCalls:1, recordedToolCallCountSum:2});
  });

  it.each(['generationIds','httpCallIds'] as const)('does not sum ambiguous legacy evidence sharing %s', field => {
    const legacy = {...first,attempt:2,toolCallIds:undefined,generationIds:['g'],httpCallIds:['h'],[field]:first[field]};
    for (const pair of [[first,legacy],[legacy,first]]) {
      expect(summarize([first],pair)).toMatchObject({toolCalls:null,
        toolCallAccounting:'unknown_overlapping_legacy_evidence',recordedToolCallCountSum:2});
    }
  });

  it('keeps disjoint legacy evidence, unknown counts, and zero-call regrades distinct', () => {
    const repeat = {...first, attempt:2,toolCallIds:undefined,generationIds:first.httpCallIds,httpCallIds:first.generationIds};
    expect(summarize([first],[first,repeat]).toolCalls).toBe(2);
    expect(summarize([first],[first,{...first,attempt:2,toolCalls:0,toolCallIds:undefined}]).toolCalls).toBe(1);
    expect(summarize([first],[first,{...repeat,toolCalls:null}])).toMatchObject({toolCalls:null,toolCallAccounting:'unknown_count'});
  });

  it('rejects claim reuse across units, duplicate attempts and duplicate denominators', () => {
    const other = {...first,sourceId:'other'};
    expect(()=>summarize([first,other],[first,other])).toThrow('PILOT_EVIDENCE_UNIT_CONFLICT');
    expect(()=>summarize([first],[first,first])).toThrow('PILOT_OBSERVATION_INVALID');
    expect(()=>summarize([first,first],[])).toThrow('PILOT_EXPECTED_IDENTITIES');
    expect(()=>summarize([first],[other])).toThrow('PILOT_OBSERVATION_INVALID');
  });

  it('weights families equally and never reports a complete rate for missing units', () => {
    const rows = [first,...['s1','s2'].map(id => ({...first,sourceId:id,familyId:'other',
      generationIds:[id],httpCallIds:[id],toolCallIds:[id],completeSuccess:true}))];
    expect(summarize(rows,rows).familyBalancedSuccess).toBe(0.5);
    expect(summarize(rows,[first])).toMatchObject({missingUnits:2,complete:false,familyBalancedSuccess:null});
  });
});
