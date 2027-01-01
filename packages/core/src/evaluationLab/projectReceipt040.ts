// Only immutable grading metadata is consumed. No project input is opened here.
type Project = {id:string; scenarioHash:string; requirements?: unknown};
type JsonRecord = Record<string,unknown>;
const object = (v:unknown):v is JsonRecord => !!v && typeof v==='object' && !Array.isArray(v);
const finite = (v:unknown):v is number => typeof v==='number' && Number.isFinite(v);
const routeFor = (id:string) => id==='NEXT-PR-AGENT-001' ? 'durability'
   : id==='NEXT-PR-AGENT-027'||id==='NEXT-PR-AGENT-054' ? 'go' : undefined;

export function requiresProjectReview(q:Project, boundRoute:string|undefined):boolean {
  return !!routeFor(q.id) && (!!boundRoute || (object(q.requirements) && !!q.requirements.offlineRevision));
}

// Final score, axes, counts, and evidence must all describe the same adjudication.
// "boundRoute" must come from reviewRoute(q), which validates the frozen release hash.
export function bindProjectReceipt(q:Project, boundRoute:string|undefined, preliminary:unknown, receipt:unknown,
    normalState='normal_scored'):JsonRecord {
  const unresolved = (reason:string) => ({state:'unresolved',score:null,exactScore:null,full:null,
    groupScores:{}, reviewError:reason, preliminaryGrade:preliminary, reviewReceipt:receipt??null});
  const revision=object(q.requirements)?q.requirements.offlineRevision:undefined;
  if (!object(revision)||!boundRoute||boundRoute!==routeFor(q.id)||revision.route!==boundRoute)
    return unresolved('REVIEW_040_UNBOUND_SCENARIO');
  if (!object(receipt)||receipt.id!==q.id||receipt.scenarioHash!==q.scenarioHash)
    return unresolved('REVIEW_040_MISSING_OR_MISMATCHED');
  const {score,full,checks,performance,eligible,assessment}=receipt;
  if (!finite(score)||score<0||score>100||typeof full!=='boolean'||full!==(score>=99.99))
    return unresolved('REVIEW_040_INVALID_SCORE');
  if (assessment!==undefined && (!object(assessment)||assessment.score!==score||assessment.full!==full))
    return unresolved('REVIEW_040_ASSESSMENT_CONFLICT');
  const blocked=receipt.reason==='保护文件变更' || receipt.build===false;
  let passed=0;
  let perf=0;
  if (blocked) {
    if (score!==0||eligible===true||performance!=null||
        (checks!==undefined && (!Array.isArray(checks)||checks.length!==0)))
      return unresolved('REVIEW_040_BUILD_STATUS_CONFLICT');
  } else {
    if (!Array.isArray(checks)||checks.length!==6||!checks.every(v=>typeof v==='boolean'))
      return unresolved('REVIEW_040_INCOMPLETE_CHECKS');
    if (boundRoute==='durability') {
      const r=receipt.recovery;
      if (!object(r)||!['clean','abrupt','extraneous'].every(k=>typeof r[k]==='boolean')||
          (checks[3] && Object.values(r).some(v=>v!==true)))
        return unresolved('REVIEW_040_RECOVERY_CONFLICT');
    }
    passed=checks.filter(Boolean).length;
    if (eligible!==(passed===6)) return unresolved('REVIEW_040_ELIGIBILITY_CONFLICT');
    if (eligible) {
      if (!finite(performance)) return unresolved('REVIEW_040_MISSING_PERFORMANCE');
      perf=Math.max(0,Math.min(40,performance));
    }
    // Python round(total, 2) is authoritative even at ties.
    if (Math.abs(passed*10+perf-score)>0.00500000001) return unresolved('REVIEW_040_TOTAL_CONFLICT');
  }
  return {state:normalState,score,exactScore:score,full,correctnessPoints:passed*10,
    performancePoints:perf,passedTests:passed,totalTests:6,checks:checks??[],
    groupScores:{correctness:Number((passed/6*100).toFixed(2)),performance:Number((perf/40*100).toFixed(2))},
    scoreSource:'verified040.json',reviewReceipt:receipt,preliminaryGrade:preliminary};
}
