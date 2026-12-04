import type { OfficeDecision } from '@zxbench/types';

/** Report points on one frozen rubric, keeping measurement failures out of the average. */
export function scoreOfficeRubric(earned:number, possible:number, valid:boolean) {
  if (!Number.isFinite(earned) || !Number.isFinite(possible) || possible<=0 || earned<0 || earned>possible)
    throw Error('Invalid office rubric points');
  return {dimension:'office',graderVersion:'office_rubric_v2',earned,possible,
    totalScore:valid?100*earned/possible:null,state:valid?'measured':'invalid_measurement'};
}

export function scoreOfficeChecks(contract:{checks:Record<string,number>;blankPasses:number},
  observed:readonly {name:string;passed:boolean}[], gateFailed:boolean, valid:boolean,
  canonicalName:(name:string)=>string=name=>name) {
  const passed=new Map<string,number>();
  for(const item of observed){
    const name=canonicalName(item.name);
    if(item.passed)passed.set(name,(passed.get(name)??0)+1);
  }
  const expected=new Map<string,number>();
  for(const [rawName,count] of Object.entries(contract.checks)){
    const name=canonicalName(rawName);
    expected.set(name,(expected.get(name)??0)+count);
  }
  let points=0,possible=0;
  for(const [name,count] of expected){
    possible+=count;
    points+=Math.min(count,passed.get(name)??0);
  }
  return scoreOfficeRubric(gateFailed?0:Math.max(0,points-contract.blankPasses),possible-contract.blankPasses,valid);
}

/** A contract passes only if every required item passes. Coverage is diagnostic. */
export function scoreOfficeDelivery(items: readonly {requirementId: string; decision: OfficeDecision}[]) {
  const axisScores: Record<string, number> = {};
  let failed = false;
  const ids = new Set<string>();
  for (const item of items) {
    if (!item.requirementId || ids.has(item.requirementId)) throw Error('Duplicate or empty office requirement ID');
    ids.add(item.requirementId);
    if (item.decision === 'pass' || item.decision === 'fail') {
      axisScores[item.requirementId] = item.decision === 'pass' ? 100 : 0;
      if (item.decision === 'fail') failed = true;
    }
  }
  const measured = Object.keys(axisScores).length;
  const invalid = items.some(item => item.decision === 'invalid_measurement');
  const totalScore = invalid ? null : failed ? 0 : items.length > 0 && measured === items.length ? 100 : null;
  return { dimension: 'office', graderVersion: 'office_delivery_v1', totalScore, axisScores,
    axisCoverage: items.length ? measured / items.length : 0, measured, required: items.length,
    state: invalid ? 'invalid_measurement' : totalScore === null ? 'unmeasured' : 'measured' };
}
