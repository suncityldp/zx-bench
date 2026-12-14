import {createHash} from 'node:crypto';
import {projectReportGroups, redactPrivateHoldoutPayload} from '@zxbench/core';

const digest=(value:string)=>createHash('sha256').update(value,'utf8').digest('hex');
const number=(value:unknown):number|null=>typeof value==='number'&&Number.isFinite(value)?value:null;
const count=(value:unknown):number|null=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;
const hash=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)?value:null;
const counts=(value:any,keys:string[])=>Object.fromEntries(keys.map(key=>[key,count(value?.[key])]));

/** Public aggregate export. Never serialize arbitrary nested report/config/manifest objects. */
export function createReportExport(report:any) {
  const historicalTotal=number(report.averageScore);
  if(historicalTotal===null||historicalTotal<0||historicalTotal>100)throw Error('EXPORT_SCORE_INVALID');
  // Recompute the projection from primitive allowlisted members, never trust an embedded object.
  const dimensions=(report.displayGroups?.groups??[]).flatMap((g:any)=>(g.members??[])
    .filter((m:any)=>m.averageScore!==null).map((m:any)=>({dimension:m.dimension,
      averageScore:number(m.averageScore),expected:count(m.expected),measured:count(m.measured)})));
  if(!report.displayGroups||dimensions.some((d:any)=>d.averageScore===null))throw Error('EXPORT_PROJECTION_REQUIRED');
  const projection=projectReportGroups(dimensions,historicalTotal);
  const measurement=report.measurement;
  const assessmentVersion=report.completeAssessment?.version;
  const assessment=(assessmentVersion==='complete-fixed-denominator-v3'||assessmentVersion==='complete-fixed-denominator-v2')?{
    version:assessmentVersion,scoreBasis:'fixed-denominator-accounting',
    sourceMeasurement:counts(report.completeAssessment.sourceMeasurement,['expected','measured','unmeasured']),
    ...(assessmentVersion==='complete-fixed-denominator-v3'?{
      measuredScore:number(report.completeAssessment.measuredScore),
      penalizedScore:number(report.completeAssessment.penalizedScore),
      effectiveCoverage:number(report.completeAssessment.effectiveCoverage),
      coverageStatus:typeof report.completeAssessment.coverageStatus==='string'?report.completeAssessment.coverageStatus:null,
    }:{}),
  }:null;
  if(assessment&&(report.completeAssessment.averageScore!==historicalTotal||
    Object.values(assessment.sourceMeasurement).some(v=>v===null)||
    assessment.sourceMeasurement.expected!==assessment.sourceMeasurement.measured!+assessment.sourceMeasurement.unmeasured!))throw Error('EXPORT_ASSESSMENT_INVALID');
  const payload={
    schema:assessment?'zxbench-public-aggregate-report-v2':'zxbench-public-aggregate-report-v1',
    ...(assessment?{assessment}:{}),
    provenance:{runIdentitySha256:digest(String(report.runId)),
      comparisonDeclarationSha256:hash(report.comparisonContract?.fingerprint),
      adoptionReceiptSha256:report.adoption?digest(JSON.stringify(report.adoption)):null,
      adoptionPresent:!!report.adoption},
    historicalTotal,displayGroups:projection,
    measurement:{...counts(measurement,['expected','completed','missing','measured']),
      scoringComplete:typeof measurement?.scoringComplete==='boolean'?measurement.scoringComplete:null,
      byState:counts(measurement?.byState,['complete','task_failed','invalid_submission','environment_error','scoring_unmeasured','missing']),
      byKind:counts(measurement?.byKind,['infrastructure','scoring_unmeasured','invalid_submission','protocol','timeout','tool_execution','task','none'])},
    usage:{...counts(report.tokenStats,['totalInputTokens','totalOutputTokens','totalTokens']),
      sourceCounts:counts(report.tokenStats?.tokenSourceCounts,['provider','estimated','unknown']),
      monetaryCost:null,costComplete:false},
    qualification:{comparisonDeclarationComplete:report.comparisonContract?.verified===true,
      runtimeConditionsVerified:false,formalComparisonQualified:false,independentGoldVerified:false,
      rankingEligible:false,officialUploadVerified:false},
    privacy:{profile:'aggregate-allowlist-v1',rawPromptsIncluded:false,rawAnswersIncluded:false,
      rawConfigurationIncluded:false,privateReferencesIncluded:false,privateHoldoutRedacted:true},
    ...(report.contaminationReport?{contaminationReport:redactPrivateHoldoutPayload(report.contaminationReport,new Set<string>(),[])}:{}),
  };
  const safePayload=redactPrivateHoldoutPayload(payload,new Set<string>(),report?.privateCanaryTokens??[]);
  // Hash exact UTF-8 payload bytes, avoiding cross-language JSON number canonicalization differences.
  const payloadJson=JSON.stringify(safePayload);
  return {schema:'zxbench-offline-envelope-v1',payloadJson,
    integrity:{algorithm:'sha256',payloadSha256:digest(payloadJson),authenticityVerified:false},
    verification:'python scripts/verify-report-export.py <downloaded-file.json>'};
}
