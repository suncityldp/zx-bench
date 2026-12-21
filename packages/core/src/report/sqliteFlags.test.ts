import {describe,expect,it} from 'vitest';
import {inspectMeasurement,measurementFlag,type MeasurementRow} from './measurement.js';
import {classifyEngineeringFailure} from '../scoring.js';

describe('SQLite and ORM evidence parity',()=>{
  for (const key of ['environmentError','humanReviewRequired']) {
    it('preserves '+key+' before scoring',()=>{
      for (const value of [true,false]) {
        const row={scenarioId:'example',totalScore:90,[key]:value};
        const raw={...row,[key]:Number(value)} as MeasurementRow;
        expect(inspectMeasurement(raw)).toEqual(inspectMeasurement(row));
        expect(classifyEngineeringFailure(raw as any)).toBe(classifyEngineeringFailure(row));
        if(value) expect(inspectMeasurement(raw).measured).toBe(false);
      }
    });
  }
  it('does not coerce arbitrary strings',()=>expect(measurementFlag('0')).toBe(false));
});
