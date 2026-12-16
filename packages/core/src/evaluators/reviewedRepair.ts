import {lexer,type Tokens} from 'marked';
import type {JudgeInput} from '@zxbench/types';

export interface ReviewedRepairContract {
  version:'repair-execution-evidence-v1'; sourceId:string; fenceRequired:boolean;
  semanticDelivery:boolean; caseIds:string[]; language:string;
}
export function reviewedRepairBlocks(output:string):Tokens.Code[]{
  return lexer(output.replace(/\r\n?/g,'\n')).filter((token):token is Tokens.Code=>token.type==='code'&&/^ {0,3}(?:`{3,}|~{3,})/.test(token.raw));
}
export function repairFenceValid(output:string,language:string|undefined):boolean{
  const blocks=reviewedRepairBlocks(output);
  const aliases:Record<string,string[]>={javascript:['js','javascript'],typescript:['ts','typescript'],python:['py','python'],go:['go','golang'],c:['c'],cpp:['cpp','c++','cc'],bash:['bash','sh','shell'],java:['java']};
  if(blocks.length!==1||!(aliases[language??'']??[language??'']).includes(blocks[0].lang?.toLowerCase()??''))return false;
  const opening=/^ {0,3}(`{3,}|~{3,})/.exec(blocks[0].raw)![1];
  return new RegExp('\\n {0,3}'+opening[0]+'{'+opening.length+',}[ \\t]*\\n?$').test(blocks[0].raw);
}
/** Recomputed from saved execution observations, never from candidate claims or Judge guesses. */
export function verifiedRepairChecks(input:Pick<JudgeInput,'questionId'|'rawModelOutput'|'requirements'|'runtimeTests'>):Record<string,{passed:boolean;detail:string}>{
  const contract=(input.requirements as unknown as {reviewedRepair?:ReviewedRepairContract}|undefined)?.reviewedRepair;
  if(contract?.version!=='repair-execution-evidence-v1'||!contract.semanticDelivery)return {};
  if(contract.sourceId!==input.questionId)throw Error('REPAIR_SOURCE_BINDING_MISMATCH');
  const runtime=input.runtimeTests;
  if(!runtime)throw Error('REPAIR_EXECUTION_FACTS_MISSING');
  const result:Record<string,{passed:boolean;detail:string}>={
    patch_extraction:{passed:repairFenceValid(input.rawModelOutput??'',contract.language),detail:'Public contract requires one complete language-tagged code fence.'},
    compilation:{passed:runtime.compilePassed===true,detail:'Actual isolated compiler/syntax-check result.'},
  };
  for(const [i,id]of contract.caseIds.entries()){
    const observations=runtime.details.filter(d=>d.testId===id);
    if(observations.length!==1)throw Error('REPAIR_EXECUTION_CASE_MISSING_OR_DUPLICATED: '+id);
    result['behavior_'+(i+1)]={passed:observations[0].passed,detail:'Host-owned isolated test '+id+(observations[0].passed?' passed.':' failed.')};
  }
  return result;
}
