import { describe, expect, it } from 'vitest';
import { retryMeasurementView } from './retryMeasurement';
describe('retry measurement, any dimension',()=>{
  it('separates an unavailable score from an actual zero',()=>{
    expect(retryMeasurementView({totalScore:0,measurement:{measured:false}})).toEqual({kind:'unmeasured',score:null});
    expect(retryMeasurementView({totalScore:0,measurement:{measured:true}})).toEqual({kind:'scored',score:0});
  });
});
