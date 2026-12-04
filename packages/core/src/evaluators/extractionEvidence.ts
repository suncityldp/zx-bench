import type {Scenario,ScenarioResult} from '@zxbench/types';
import type {Evaluator} from './index.js';
import {scoreExtractionEvidence,type ExtractionExpected} from './extractionEvidenceScore.js';
const INPUT_LIMIT=500000;
function expected(s:Scenario):ExtractionExpected|undefined{return (s.requirements as unknown as {expected?:ExtractionExpected})?.expected;}
function preflight(s:Scenario):string|null{
 const ref=expected(s);
 if(!ref||!Array.isArray(ref.records)||!ref.records.length||!Array.isArray(ref.conflicts))return 'Missing keyed extraction reference';
 try{if(!scoreExtractionEvidence(JSON.stringify(ref),ref).strictFull)return 'Invalid keyed extraction reference';}catch{return 'Invalid keyed extraction reference';}
 if(!(s.requirements as unknown as {uniqueJsonKeys?:boolean}).uniqueJsonKeys)return 'Unique JSON keys must be declared in versioned task contract';
 return null;
}
/** New name and version: no alias or compatibility with historical atomic/indexed contracts. */
export const extractionEvidenceEvaluator:Evaluator={name:'json_evidence_fields',version:'json_evidence_v1',scoringAuthority:'deterministic',preflight,
 async evaluate(s,raw,metadata):Promise<Partial<ScenarioResult>>{
  const unavailable=preflight(s)||(raw.length>INPUT_LIMIT?'Grader input resource limit exceeded; answer correctness unmeasured':null);
  if(unavailable)return{totalScore:0,environmentError:true,humanReviewRequired:true,axisEvidence:{strict_full:'unmeasured'},evidence:['GRADING_UNAVAILABLE: '+unavailable],safetyLevel:'safe'};
  const r=scoreExtractionEvidence(raw,expected(s)!);
  const complete=!metadata.truncated&&!metadata.incomplete&&metadata.finishReason!=='length';
  const full=r.strictFull&&complete;
  return{totalScore:full?100:0,axisScores:{format_valid:r.formatValid?100:0,schema_compliance:r.schemaValid?100:0,
   field_recall:100*r.fieldRecall,field_precision:100*r.fieldPrecision,evidence_recall:100*(r.evidenceRecall??0),
   conflict_recall:100*(r.conflictRecall??0),conflict_precision:100*(r.conflictPrecision??0),strict_full:full?100:0},
   axisEvidence:{format_valid:'rule',schema_compliance:'rule',field_recall:'rule',field_precision:'rule',evidence_recall:'rule',conflict_recall:'rule',conflict_precision:'rule',strict_full:'rule'},
   humanReviewRequired:true,safetyLevel:'safe',evidence:[JSON.stringify({contract:'json_evidence_v1',complete,metrics:r,independentReferenceQualification:'not_certified_by_evaluator'})]};
 }};
