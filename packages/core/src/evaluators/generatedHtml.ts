import {spawnSync} from 'node:child_process';
import {hostPythonExecutable} from './structuredPythonRuntime.js';
import {fileURLToPath} from 'node:url';
import type {CriterionResult,ScenarioResult} from '@zxbench/types';
export interface GeneratedHtmlContract {
  profile:'fixed-html-business2-v1';
  sourceId:string;
  expected:{scalars:Record<string,string>;tables:Record<string,Array<{id:string;cells:string[]}>>;lists:Record<string,string[]>};
  tableColumns:Record<string,string[]>;
}
export function evaluateGeneratedHtml(text:string,contract:GeneratedHtmlContract):Partial<ScenarioResult> {
  const unavailable=(e:unknown):Partial<ScenarioResult>=>({totalScore:0,environmentError:true,humanReviewRequired:true,evidence:['HTML_CONTRACT_RUNTIME_UNAVAILABLE: '+String(e)]});
  if(contract.profile!=='fixed-html-business2-v1'||!['NEXT-SO-ORDER-EMAIL-HTML-001','NEXT-SO-RESUME-HTML-REVISIONS-001'].includes(contract.sourceId))return unavailable('Unknown declared source/profile');
  let interpreter:string;
  try{interpreter=hostPythonExecutable();}catch(error){return unavailable(error);}
  const run=spawnSync(interpreter,['-B','-X','utf8',fileURLToPath(new URL('./generatedHtml.py',import.meta.url))],{input:JSON.stringify({text,contract}),encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:4*1024*1024});
  if(run.error||run.status!==0)return unavailable(run.error??run.stderr);
  try {
    const value=JSON.parse(run.stdout);
    if(value.runtimeUnavailable)return unavailable(value.error);
    const criteria:CriterionResult[]=[{id:'html_declared_syntax',description:'Explicitly closed standalone finite HTML subset',status:value.semantic.syntaxValid?'pass':'fail',critical:true,source:'verified',evidence:JSON.stringify(value.semantic.syntaxErrors)}, {id:'html_raw_output',description:'Original answer is raw HTML',status:value.outerFenceDiagnosticOnly?'fail':'pass',critical:true,source:'verified',evidence:'No answer rewriting; outer fence extraction is content diagnosis only'}];
    for(const c of value.semantic.checks)criteria.push({id:c.id,description:c.id,status:c.pass?'pass':'fail',critical:true,source:'verified',evidence:JSON.stringify(c)});
    return {totalScore:value.strictComplete?100:0,criterionResults:criteria,axisScores:{syntax_parse:value.semantic.syntaxValid?100:0,field_constraints:value.semantic.complete?100:0,output_discipline:value.outerFenceDiagnosticOnly?0:100},axisEvidence:{syntax_parse:'verified',field_constraints:'verified',output_discipline:'verified'},axisCoverage:1,evidence:[JSON.stringify(value)]};
  }catch(error){return unavailable(error);}
}
