import type {JudgeInput} from '@zxbench/types';
import {parseFileBlocks} from './patchParser.js';

export interface ReviewedProjectContract {
  version:'project-execution-semantic-v1';
  sourceId:string;
  caseIds:string[];
}

/** Bind the narrow semantic checklist to saved host observations, not answer claims. */
export function verifiedProjectChecks(input:Pick<JudgeInput,'questionId'|'requirements'|'rawModelOutput'|'outputMetadata'>):Record<string,{passed:boolean;detail:string;source:'rule'|'verified'}>{
  const contract=(input.requirements as unknown as {reviewedProject?:ReviewedProjectContract})?.reviewedProject;
  if(contract?.version!=='project-execution-semantic-v1')return {};
  if(contract.sourceId!==input.questionId)throw Error('PROJECT_SOURCE_BINDING_MISMATCH');
  const facts=input.outputMetadata.projectExecution;
  if(facts?.version!=='project-test-observations-v1'||facts.scenarioId!==input.questionId)throw Error('PROJECT_EXECUTION_FACTS_MISSING');
  const checks:Record<string,{passed:boolean;detail:string;source:'rule'|'verified'}>={
    project_file_delivery:{passed:Object.keys(parseFileBlocks(input.rawModelOutput??'',{commonMarkFences:true})).length>0,detail:'The public multi-file submission contains at least one delivered file.',source:'rule'},
  };
  for(const[idIndex,id]of contract.caseIds.entries()){
    const observations=facts.tests.filter(row=>row.id===id);
    if(observations.length!==1)throw Error('PROJECT_EXECUTION_CASE_MISSING_OR_DUPLICATED: '+id);
    const observation=observations[0];
    checks['project_behavior_'+(idIndex+1)]={passed:observation.observed&&observation.passed,source:'verified',detail:observation.observed
      ?`Host-owned project test ${id} ${observation.passed?'passed':'failed'}.`
      :`No execution observation for ${id} after a decisive compilation failure; no behavioral credit earned.`};
  }
  return checks;
}
