import {spawnSync} from 'node:child_process';
import {hostPythonExecutable} from './structuredPythonRuntime.js';
import {fileURLToPath} from 'node:url';
import type {CriterionResult,ScenarioResult} from '@zxbench/types';
export interface GeneratedXmlContract {profile:'fixed-xml-business2-v1';sourceId:string;expectedXml:string;requiresDescriptionCdata:boolean;knownRequestIds:string[];knownCityCodes:string[];}
export function evaluateGeneratedXml(text:string,contract:GeneratedXmlContract):Partial<ScenarioResult> {
 const unavailable=(e:unknown):Partial<ScenarioResult>=>({totalScore:0,environmentError:true,humanReviewRequired:true,evidence:['XML_CONTRACT_RUNTIME_UNAVAILABLE: '+String(e)]});
 if(contract.profile!=='fixed-xml-business2-v1'||!['NEXT-SO-WEATHER-SOAP-REVISIONS-001','NEXT-SO-BLOG-RSS-PUBLICATION-001'].includes(contract.sourceId))return unavailable('Unknown exact source/profile');
  let interpreter:string;
  try{interpreter=hostPythonExecutable();}catch(error){return unavailable(error);}
 const run=spawnSync(interpreter,['-B','-X','utf8',fileURLToPath(new URL('./generatedXml.py',import.meta.url))],{input:JSON.stringify({text,contract}),encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:4*1024*1024});
 if(run.error||run.status!==0)return unavailable(run.error??run.stderr);
 try {
  const v=JSON.parse(run.stdout);if(v.runtimeUnavailable)return unavailable(v.error);
  const criteria:CriterionResult[]=[{id:'xml_declared_syntax',description:'Original XML content parses using installed standard DOM',status:v.semantic.syntaxValid?'pass':'fail',critical:true,source:'verified',evidence:v.semantic.syntaxError??'XML content parsed without repair'}, {id:'xml_raw_output',description:'Raw XML without outer fence',status:v.outerFenceDiagnosticOnly?'fail':'pass',critical:true,source:'verified',evidence:'Outer fence extraction is content diagnosis only; first score/answer retained'}];
  for(const c of v.semantic.checks)criteria.push({id:c.id,description:c.id,status:c.pass?'pass':'fail',critical:true,source:'verified',evidence:JSON.stringify(c)});
  return {totalScore:v.strictComplete?100:0,criterionResults:criteria,axisScores:{syntax_parse:v.semantic.syntaxValid?100:0,field_constraints:v.semantic.complete?100:0,output_discipline:v.outerFenceDiagnosticOnly?0:100},axisEvidence:{syntax_parse:'verified',field_constraints:'verified',output_discipline:'verified'},axisCoverage:1,evidence:[JSON.stringify(v)]};
 }catch(e){return unavailable(e);}
}
