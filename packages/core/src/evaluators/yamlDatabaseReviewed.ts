import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {runtimeResource} from '../../../../scripts/runtime-resource.mjs';
import type {Scenario,ScenarioResult,CriterionResult,OutputMetadata} from '@zxbench/types';
import type {Evaluator} from './index.js';
import {observeYamlDatabaseConfig} from './yamlDatabaseObservation.js';
import {requireStructuredPython} from './structuredPythonRuntime.js';

export const YAML_REVIEWED_VERSION='yaml_database_reviewed_v2';
export const YAML_MEANING_ADMISSION_SHA256='79cbc96eb9ca2091cab3d88d6ecb75d58de583f163d2eff51a01f867968fe94c';
export const YAML_REVIEWED_TASK_SHA256='09d098e46664922b39465b31e942c2164b696bddbc6c9d16b923d69fdeb7ce70';
const children=['host','port','name','username','pool_size'];
const sha=(text:string|Buffer)=>createHash('sha256').update(text).digest('hex');
type MeaningField={field:string;meaningSatisfied:boolean|null;quote:string;reason:string;binding:string;quoteSpan:{startCodePoint:number;endCodePoint:number}};
type MeaningRow={answerSha256:string;fields:MeaningField[];requiredFiveMeaningSatisfied:boolean|null;includingContainerMeaningSatisfied:boolean|null};
type Admission={sourcePublicTaskSha256:string;canonicalReviewer:string;human:boolean;independentTrainingBase:boolean;formalGold:boolean;rows:MeaningRow[]};

export const yamlDatabaseReviewedBinding=()=>({mode:'finite_independent_comment_review_v1',sourceId:'IF-CN-004',
  taskSha256:YAML_REVIEWED_TASK_SHA256,semanticAdmissionSha256:YAML_MEANING_ADMISSION_SHA256});

function loadAdmission():Admission {
  const admissionPath = runtimeResource('data/evidence/qualification/yaml-database-meaning-admission.json');
  if (!existsSync(admissionPath)) throw Error('semantic_admission_not_installed');
  const bytes = readFileSync(admissionPath);
  if(sha(bytes)!==YAML_MEANING_ADMISSION_SHA256)throw Error('semantic_admission_bytes_mismatch');
  const data=JSON.parse(bytes.toString('utf8')) as Admission;
  if(data.sourcePublicTaskSha256!==YAML_REVIEWED_TASK_SHA256||data.canonicalReviewer!=='/root/yaml_comment_meaning_review'
    ||data.human!==false||data.independentTrainingBase!==false||data.formalGold!==false||data.rows.length!==8)
    throw Error('semantic_admission_scope_mismatch');
  return data;
}
function contract(s:Scenario):Admission {
  const r=(s.requirements as unknown as {yamlReviewed?:unknown})?.yamlReviewed;
  const expected=yamlDatabaseReviewedBinding();
  if(s.id!=='IF-CN-004-REVIEWED-v2'||s.dimension!=='instruction_following'
    ||s.grader!=='instruction_yaml_reviewed'||s.graderVersion!==YAML_REVIEWED_VERSION
    ||sha(s.promptTemplate)!==YAML_REVIEWED_TASK_SHA256||!r||typeof r!=='object'||Array.isArray(r)
    ||Object.keys(r).length!==Object.keys(expected).length
    ||Object.entries(expected).some(([key,value])=>!Object.hasOwn(r,key)||(r as Record<string,unknown>)[key]!==value))throw Error('yaml_reviewed_source_binding_mismatch');
  return loadAdmission();
}
const criterion=(id:string,status:CriterionResult['status'],evidence:string,source:CriterionResult['source']='rule'):CriterionResult=>
  ({id,description:id,status,critical:true,source:status==='unmeasured'?'unmeasured':source,evidence});
function unavailable(reason:string,retained:CriterionResult[]=[]):Partial<ScenarioResult> {
  return {totalScore:0,axisCoverage:0,axisScores:{},axisEvidence:{strict_full:'unmeasured'},environmentError:true,
    humanReviewRequired:true,criterionResults:[criterion('reviewed_grading_available','unmeasured',reason),...retained],
    evidence:['GRADING_UNAVAILABLE: '+reason],safetyLevel:'safe'};
}

function boundMeaning(admission:Admission,raw:string) {
    const answerSha256=sha(raw),row=admission.rows.find(r=>r.answerSha256===answerSha256);
    if(row){
      const points=Array.from(raw);
      if(row.fields.length!==6||new Set(row.fields.map(f=>f.field)).size!==6
        ||row.fields.some(f=>![...children,'database'].includes(f.field)
          ||points.slice(f.quoteSpan.startCodePoint,f.quoteSpan.endCodePoint).join('')!==f.quote))
        throw Error('semantic_quote_or_field_binding_mismatch');
    }
    const meaningCriteria=children.map(field=>{
      const meaning=row?.fields.find(f=>f.field===field);
      return criterion('meaning.'+field,meaning?.meaningSatisfied===true?'pass':meaning?.meaningSatisfied===false?'fail':'unmeasured',
        meaning?JSON.stringify({quote:meaning.quote,reason:meaning.reason,reviewer:admission.canonicalReviewer,
          admissionSha256:YAML_MEANING_ADMISSION_SHA256,binding:meaning.binding,
          quotePlacementAuthority:meaning.binding==='native_attached_field_comment_span'?'native_observation':'whole_answer_semantic_interpretation_only',
          representativeSpan:meaning.binding!=='native_attached_field_comment_span'}):'No frozen independent semantic review for this exact raw answer','verified');
    });
    return {answerSha256,row,meaningCriteria};
}

/** Explicit development successor. Unreviewed raw answers remain unmeasured;
 * no caller-supplied review, comment count or Judge opinion can supply a pass. */
export const yamlDatabaseReviewedEvaluator:Evaluator={
  name:'instruction_yaml_reviewed',version:YAML_REVIEWED_VERSION,scoringAuthority:'deterministic',
  preflight(s){try{contract(s);requireStructuredPython('yaml');return null;}catch(e){return String(e);}},
  async evaluate(s,raw,metadata):Promise<Partial<ScenarioResult>> {
    let admission:Admission;try{admission=contract(s);}catch(e){return unavailable(String(e));}
    let bound:ReturnType<typeof boundMeaning>;
    try{bound=boundMeaning(admission,raw);}catch(e){return unavailable(String(e));}
    const {answerSha256,row,meaningCriteria}=bound;
    const observation=observeYamlDatabaseConfig(raw);
    if(observation.kind==='unavailable')return unavailable(observation.reason??'yaml_observer_unavailable',meaningCriteria);
    const criteria:CriterionResult[]=[];
    for(const key of ['yaml_document','database_top_level_mapping','required_direct_fields','port_numeric','pool_size_numeric']) {
      const observed=observation.checks[key]??'unmeasured';
      const status=observation.partialObservation&&key!=='yaml_document'?'unmeasured':observed;
      criteria.push(criterion(key,status,JSON.stringify({observedSourceNodeStatus:observed,
        partialScope:observation.partialObservationScope??null})));
    }
    // Duplicate keys and unexpanded graph forms are not silently resolved using
    // an arbitrary last-value/dialect policy for this prospective task.
    criteria.push(criterion('mapping_semantics',observation.checks.unique_mapping_keys==='pass'&&!observation.partialObservation?'pass':'unmeasured',
      JSON.stringify({uniqueKeyObservation:observation.checks.unique_mapping_keys,graph:observation.checks.mapping_graph_review??null})));
    criteria.push(...meaningCriteria);
    criteria.push(criterion('container_interpretation_boundary',row&&row.requiredFiveMeaningSatisfied===row.includingContainerMeaningSatisfied?'pass':'unmeasured',
      'Five-child and including-container views must agree for the admitted fixed answer; no general container ambiguity is silently resolved.'));
    const generationStatus=metadata.truncated||metadata.incomplete||['length','error'].includes(metadata.finishReason??'')?'fail'
      :metadata.finishReason==='stop'?'pass':'unmeasured';
    criteria.push(criterion('generation_complete',generationStatus,'Requires observed stop and no truncation/incomplete flag.'));
    const failed=criteria.some(c=>c.status==='fail'),unknown=criteria.some(c=>c.status==='unmeasured');
    const verdict=failed?'fail':unknown?'unmeasured':'pass';
    return {totalScore:verdict==='pass'?100:0,axisCoverage:verdict==='unmeasured'?0:1,
      axisScores:verdict==='unmeasured'?{}:{strict_full:verdict==='pass'?100:0},
      axisEvidence:{strict_full:verdict==='unmeasured'?'unmeasured':'verified'},criterionResults:criteria,
      humanReviewRequired:unknown,environmentError:false,safetyLevel:'safe',
      evidence:[JSON.stringify({version:YAML_REVIEWED_VERSION,developmentOnly:true,formalGold:false,historicalPromptRecovered:false,
        taskSha256:YAML_REVIEWED_TASK_SHA256,answerSha256,semanticAdmissionSha256:YAML_MEANING_ADMISSION_SHA256,
        frozenSemanticRowFound:!!row,verdict,sourceNodeObservations:observation.checks,
        failedObservationIds:observation.failedObservationIds})]};
  },
};

export const YAML_STORED_REPLAY_VERSION='yaml_database_stored_replay_v1';
/** Replay an already stored answer. A failed preflight never launches grading;
 * independently frozen facts survive only after the source binding is checked. */
export async function replayReviewedYamlStoredAnswer(s:Scenario,raw:string,metadata:OutputMetadata):Promise<Partial<ScenarioResult>> {
  const reason=yamlDatabaseReviewedEvaluator.preflight!(s);
  let result:Partial<ScenarioResult>;
  if(reason===null)result=await yamlDatabaseReviewedEvaluator.evaluate(s,raw,metadata);
  else {
    let retained:CriterionResult[]=[];
    try{retained=boundMeaning(contract(s),raw).meaningCriteria;}catch{/* Invalid binding cannot retain another source's facts. */}
    result=unavailable('preflight: '+reason,retained);
  }
  return {...result,evidence:[...(result.evidence??[]),JSON.stringify({storedReplayVersion:YAML_STORED_REPLAY_VERSION,
    preflightStatus:reason===null?'available':'unavailable',evaluateCalled:reason===null,
    storedAnswerOnly:true,newCandidateRequests:0,answerSha256:sha(raw)})]};
}
